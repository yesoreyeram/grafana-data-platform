// Package registry stores connector drafts and immutable published versions,
// scoped by organization. It never stores credentials: connector definitions
// only reference secret names.
package registry

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

// Lifecycle states (design §15.4).
const (
	StatusDraft      = "draft"
	StatusValidated  = "validated"
	StatusPublished  = "published"
	StatusDeprecated = "deprecated"
	StatusArchived   = "archived"
)

// Errors returned by the registry.
var (
	ErrNotFound = errors.New("not found")
	ErrConflict = errors.New("conflict")
	ErrInvalid  = errors.New("invalid")
)

// Version is an immutable published revision.
type Version struct {
	Version     string          `json:"version"`
	Checksum    string          `json:"checksum"`
	PublishedAt time.Time       `json:"publishedAt"`
	PublishedBy string          `json:"publishedBy,omitempty"`
	Deprecated  bool            `json:"deprecated,omitempty"`
	Definition  *spec.Connector `json:"definition"`
}

// Record is a connector and its lifecycle.
type Record struct {
	ID            string          `json:"id"`
	Name          string          `json:"name"`
	Description   string          `json:"description,omitempty"`
	Tags          []string        `json:"tags,omitempty"`
	Status        string          `json:"status"`
	Draft         *spec.Connector `json:"draft"`
	DraftRevision int64           `json:"draftRevision"`
	Versions      []Version       `json:"versions,omitempty"`
	CreatedAt     time.Time       `json:"createdAt"`
	CreatedBy     string          `json:"createdBy,omitempty"`
	UpdatedAt     time.Time       `json:"updatedAt"`
	UpdatedBy     string          `json:"updatedBy,omitempty"`
}

// LatestVersion returns the newest published version, if any.
func (r *Record) LatestVersion() *Version {
	if len(r.Versions) == 0 {
		return nil
	}
	return &r.Versions[len(r.Versions)-1]
}

// Event is an audit record. It contains metadata only, never payloads.
type Event struct {
	Time      time.Time `json:"time"`
	Action    string    `json:"action"`
	Connector string    `json:"connector"`
	Version   string    `json:"version,omitempty"`
	Actor     string    `json:"actor,omitempty"`
}

const maxEvents = 200

type orgState struct {
	Connectors map[string]*Record `json:"connectors"`
	Events     []Event            `json:"events"`
}

// Store is a registry backed by memory and, optionally, a directory of
// JSON files (one per organization) written atomically.
type Store struct {
	mu   sync.RWMutex
	dir  string
	orgs map[int64]*orgState
	now  func() time.Time
}

// New creates a store. When dir is empty the store is memory-only.
func New(dir string) (*Store, error) {
	s := &Store{dir: dir, orgs: map[int64]*orgState{}, now: time.Now}
	if dir != "" {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return nil, fmt.Errorf("create registry directory: %w", err)
		}
	}
	return s, nil
}

func (s *Store) org(orgID int64) (*orgState, error) {
	if st, ok := s.orgs[orgID]; ok {
		return st, nil
	}
	st := &orgState{Connectors: map[string]*Record{}}
	if s.dir != "" {
		b, err := os.ReadFile(s.file(orgID))
		switch {
		case err == nil:
			if err := json.Unmarshal(b, st); err != nil {
				return nil, fmt.Errorf("read registry: %w", err)
			}
			if st.Connectors == nil {
				st.Connectors = map[string]*Record{}
			}
		case !errors.Is(err, os.ErrNotExist):
			return nil, fmt.Errorf("read registry: %w", err)
		}
	}
	s.orgs[orgID] = st
	return st, nil
}

func (s *Store) file(orgID int64) string {
	return filepath.Join(s.dir, "org-"+strconv.FormatInt(orgID, 10)+".json")
}

func (s *Store) persist(orgID int64, st *orgState) error {
	if s.dir == "" {
		return nil
	}
	b, err := json.Marshal(st)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(s.dir, ".registry-*")
	if err != nil {
		return err
	}
	if _, err := tmp.Write(b); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmp.Name())
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmp.Name())
		return err
	}
	return os.Rename(tmp.Name(), s.file(orgID))
}

func (s *Store) record(st *orgState, action, id, version, actor string) {
	st.Events = append(st.Events, Event{Time: s.now().UTC(), Action: action, Connector: id, Version: version, Actor: actor})
	if len(st.Events) > maxEvents {
		st.Events = st.Events[len(st.Events)-maxEvents:]
	}
}

func clone(r *Record) *Record {
	b, _ := json.Marshal(r)
	var out Record
	_ = json.Unmarshal(b, &out)
	return &out
}

// List returns all connectors of an organization ordered by last update.
func (s *Store) List(orgID int64) ([]*Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, err := s.org(orgID)
	if err != nil {
		return nil, err
	}
	out := make([]*Record, 0, len(st.Connectors))
	for _, r := range st.Connectors {
		out = append(out, clone(r))
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].UpdatedAt.Equal(out[j].UpdatedAt) {
			return out[i].UpdatedAt.After(out[j].UpdatedAt)
		}
		return out[i].ID < out[j].ID
	})
	return out, nil
}

// Events returns recent audit events, newest first.
func (s *Store) Events(orgID int64, limit int) ([]Event, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, err := s.org(orgID)
	if err != nil {
		return nil, err
	}
	out := make([]Event, 0, len(st.Events))
	for i := len(st.Events) - 1; i >= 0 && len(out) < limit; i-- {
		out = append(out, st.Events[i])
	}
	return out, nil
}

// Get returns one connector.
func (s *Store) Get(orgID int64, id string) (*Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, err := s.org(orgID)
	if err != nil {
		return nil, err
	}
	r, ok := st.Connectors[id]
	if !ok {
		return nil, fmt.Errorf("connector %q: %w", id, ErrNotFound)
	}
	return clone(r), nil
}

func draftStatus(c *spec.Connector, current string) string {
	if current == StatusPublished || current == StatusDeprecated {
		return current
	}
	if spec.Validate(c).HasErrors() {
		return StatusDraft
	}
	return StatusValidated
}

// Create stores a new connector draft. The definition is normalized; it
// may be invalid (drafts are editable), but its id must be well formed.
func (s *Store) Create(orgID int64, c *spec.Connector, actor, action string) (*Record, error) {
	c = spec.Clone(c)
	spec.Normalize(c)
	if err := checkID(c.Metadata.ID); err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	st, err := s.org(orgID)
	if err != nil {
		return nil, err
	}
	if _, exists := st.Connectors[c.Metadata.ID]; exists {
		return nil, fmt.Errorf("connector %q already exists: %w", c.Metadata.ID, ErrConflict)
	}
	now := s.now().UTC()
	r := &Record{
		ID: c.Metadata.ID, Name: c.Metadata.Name, Description: c.Metadata.Description, Tags: c.Metadata.Tags,
		Draft: c, DraftRevision: 1, CreatedAt: now, CreatedBy: actor, UpdatedAt: now, UpdatedBy: actor,
	}
	r.Status = draftStatus(c, "")
	st.Connectors[r.ID] = r
	if action == "" {
		action = "connector.created"
	}
	s.record(st, action, r.ID, "", actor)
	if err := s.persist(orgID, st); err != nil {
		delete(st.Connectors, r.ID)
		return nil, err
	}
	return clone(r), nil
}

func checkID(id string) error {
	probe := &spec.Connector{Metadata: spec.Metadata{ID: id}}
	for _, d := range spec.Validate(probe) {
		if d.Path == "metadata.id" {
			return fmt.Errorf("metadata.id %s: %w", d.Message, ErrInvalid)
		}
	}
	return nil
}

// UpdateDraft replaces the draft if expectedRevision matches (optimistic
// concurrency). The connector id cannot change.
func (s *Store) UpdateDraft(orgID int64, id string, c *spec.Connector, expectedRevision int64, actor string) (*Record, error) {
	c = spec.Clone(c)
	spec.Normalize(c)
	if c.Metadata.ID != id {
		return nil, fmt.Errorf("metadata.id cannot be changed: %w", ErrInvalid)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	st, err := s.org(orgID)
	if err != nil {
		return nil, err
	}
	r, ok := st.Connectors[id]
	if !ok {
		return nil, fmt.Errorf("connector %q: %w", id, ErrNotFound)
	}
	if r.Status == StatusArchived {
		return nil, fmt.Errorf("connector %q is archived: %w", id, ErrConflict)
	}
	if expectedRevision != r.DraftRevision {
		return nil, fmt.Errorf("the draft was modified by someone else (revision %d, expected %d): %w", r.DraftRevision, expectedRevision, ErrConflict)
	}
	prev := clone(r)
	r.Draft = c
	r.DraftRevision++
	r.Name, r.Description, r.Tags = c.Metadata.Name, c.Metadata.Description, c.Metadata.Tags
	r.UpdatedAt, r.UpdatedBy = s.now().UTC(), actor
	r.Status = draftStatus(c, r.Status)
	s.record(st, "draft.updated", id, "", actor)
	if err := s.persist(orgID, st); err != nil {
		st.Connectors[id] = prev
		return nil, err
	}
	return clone(r), nil
}

// Publish validates the draft and stores it as an immutable version.
// Publishing the same version with identical content is idempotent.
func (s *Store) Publish(orgID int64, id, version, actor string) (*Record, *Version, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, err := s.org(orgID)
	if err != nil {
		return nil, nil, err
	}
	r, ok := st.Connectors[id]
	if !ok {
		return nil, nil, fmt.Errorf("connector %q: %w", id, ErrNotFound)
	}
	if r.Status == StatusArchived {
		return nil, nil, fmt.Errorf("connector %q is archived: %w", id, ErrConflict)
	}
	def := spec.Clone(r.Draft)
	def.Metadata.Version = version
	spec.Normalize(def)
	if diags := spec.Validate(def); diags.HasErrors() {
		return nil, nil, fmt.Errorf("%w: %w", diags.Err(), ErrInvalid)
	}
	sum, err := spec.Checksum(def)
	if err != nil {
		return nil, nil, err
	}
	for i := range r.Versions {
		v := &r.Versions[i]
		if v.Version == version {
			if v.Checksum == sum {
				return clone(r), v, nil
			}
			return nil, nil, fmt.Errorf("version %s is already published with different content; published versions are immutable: %w", version, ErrConflict)
		}
	}
	if latest := r.LatestVersion(); latest != nil && CompareVersions(version, latest.Version) <= 0 {
		return nil, nil, fmt.Errorf("version %s must be greater than the latest published version %s: %w", version, latest.Version, ErrConflict)
	}
	now := s.now().UTC()
	r.Versions = append(r.Versions, Version{Version: version, Checksum: sum, PublishedAt: now, PublishedBy: actor, Definition: def})
	r.Draft.Metadata.Version = version
	r.Status = StatusPublished
	r.UpdatedAt, r.UpdatedBy = now, actor
	s.record(st, "connector.published", id, version, actor)
	if err := s.persist(orgID, st); err != nil {
		return nil, nil, err
	}
	out := clone(r)
	return out, out.LatestVersion(), nil
}

// GetVersion returns a published version.
func (s *Store) GetVersion(orgID int64, id, version string) (*Version, error) {
	r, err := s.Get(orgID, id)
	if err != nil {
		return nil, err
	}
	if version == "latest" || version == "" {
		if v := r.LatestVersion(); v != nil {
			return v, nil
		}
		return nil, fmt.Errorf("connector %q has no published versions: %w", id, ErrNotFound)
	}
	for i := range r.Versions {
		if r.Versions[i].Version == version {
			return &r.Versions[i], nil
		}
	}
	return nil, fmt.Errorf("version %s of %q: %w", version, id, ErrNotFound)
}

// SetLifecycle deprecates, archives or restores a connector. Published
// versions stay available to existing data sources.
func (s *Store) SetLifecycle(orgID int64, id, action, actor string) (*Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, err := s.org(orgID)
	if err != nil {
		return nil, err
	}
	r, ok := st.Connectors[id]
	if !ok {
		return nil, fmt.Errorf("connector %q: %w", id, ErrNotFound)
	}
	switch action {
	case "deprecate":
		if len(r.Versions) == 0 {
			return nil, fmt.Errorf("only published connectors can be deprecated: %w", ErrConflict)
		}
		r.Status = StatusDeprecated
		for i := range r.Versions {
			r.Versions[i].Deprecated = true
		}
	case "archive":
		r.Status = StatusArchived
	case "restore":
		r.Status = ""
		for i := range r.Versions {
			r.Versions[i].Deprecated = false
		}
		if len(r.Versions) > 0 {
			r.Status = StatusPublished
		} else {
			r.Status = draftStatus(r.Draft, "")
		}
	default:
		return nil, fmt.Errorf("unknown lifecycle action %q: %w", action, ErrInvalid)
	}
	r.UpdatedAt, r.UpdatedBy = s.now().UTC(), actor
	s.record(st, "connector."+action+"d", id, "", actor)
	if err := s.persist(orgID, st); err != nil {
		return nil, err
	}
	return clone(r), nil
}

// Delete removes an unpublished connector. Connectors with published
// versions may be in use by data sources and must be archived instead.
func (s *Store) Delete(orgID int64, id, actor string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, err := s.org(orgID)
	if err != nil {
		return err
	}
	r, ok := st.Connectors[id]
	if !ok {
		return fmt.Errorf("connector %q: %w", id, ErrNotFound)
	}
	if len(r.Versions) > 0 {
		return fmt.Errorf("connector %q has published versions that data sources may depend on; archive it instead: %w", id, ErrConflict)
	}
	delete(st.Connectors, id)
	s.record(st, "connector.deleted", id, "", actor)
	return s.persist(orgID, st)
}

// CompareVersions compares semantic versions numerically (pre-release
// suffixes sort before the release).
func CompareVersions(a, b string) int {
	pa, pre1, _ := strings.Cut(a, "-")
	pb, pre2, _ := strings.Cut(b, "-")
	x, y := strings.Split(pa, "."), strings.Split(pb, ".")
	for i := 0; i < 3; i++ {
		var xi, yi int
		if i < len(x) {
			xi, _ = strconv.Atoi(x[i])
		}
		if i < len(y) {
			yi, _ = strconv.Atoi(y[i])
		}
		if xi != yi {
			if xi < yi {
				return -1
			}
			return 1
		}
	}
	switch {
	case pre1 == pre2:
		return 0
	case pre1 == "":
		return 1
	case pre2 == "":
		return -1
	case pre1 < pre2:
		return -1
	}
	return 1
}

// NextVersion suggests the next minor version.
func NextVersion(r *Record) string {
	latest := r.LatestVersion()
	if latest == nil {
		return "1.0.0"
	}
	core, _, _ := strings.Cut(latest.Version, "-")
	p := strings.Split(core, ".")
	if len(p) != 3 {
		return "1.0.0"
	}
	minor, _ := strconv.Atoi(p[1])
	return fmt.Sprintf("%s.%d.0", p[0], minor+1)
}
