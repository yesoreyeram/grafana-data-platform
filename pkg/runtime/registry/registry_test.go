package registry

import (
	"errors"
	"io/fs"
	"testing"

	"github.com/yesoreyeram/grafana-data-platform/examples"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

func example(t *testing.T) *spec.Connector {
	b, err := fs.ReadFile(examples.FS, "order-management/connector.yaml")
	if err != nil {
		t.Fatal(err)
	}
	c, err := spec.Parse(b)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestLifecycle(t *testing.T) {
	dir := t.TempDir()
	s, _ := New(dir)
	rec, err := s.Create(1, example(t), "alice", "")
	if err != nil {
		t.Fatal(err)
	}
	if rec.Status != StatusValidated || rec.DraftRevision != 1 {
		t.Fatalf("unexpected record %+v", rec)
	}
	if _, err := s.Create(1, example(t), "alice", ""); !errors.Is(err, ErrConflict) {
		t.Fatalf("duplicate create: %v", err)
	}
	// Organizations are isolated.
	if _, err := s.Get(2, rec.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cross-org read: %v", err)
	}

	_, v, err := s.Publish(1, rec.ID, "1.0.0", "alice")
	if err != nil || v.Checksum == "" {
		t.Fatalf("publish: %v", err)
	}
	// Idempotent republish of identical content.
	if _, _, err := s.Publish(1, rec.ID, "1.0.0", "alice"); err != nil {
		t.Fatalf("idempotent publish: %v", err)
	}

	// Optimistic concurrency.
	draft := example(t)
	draft.Capabilities[0].Name = "Orders"
	if _, err := s.UpdateDraft(1, rec.ID, draft, 99, "bob"); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale update: %v", err)
	}
	cur, _ := s.Get(1, rec.ID)
	if _, err := s.UpdateDraft(1, rec.ID, draft, cur.DraftRevision, "bob"); err != nil {
		t.Fatal(err)
	}
	// Published versions are immutable.
	if _, _, err := s.Publish(1, rec.ID, "1.0.0", "bob"); !errors.Is(err, ErrConflict) {
		t.Fatalf("immutable version: %v", err)
	}
	if _, _, err := s.Publish(1, rec.ID, "0.9.0", "bob"); !errors.Is(err, ErrConflict) {
		t.Fatalf("version must increase: %v", err)
	}
	if _, _, err := s.Publish(1, rec.ID, "1.1.0", "bob"); err != nil {
		t.Fatal(err)
	}
	v1, _ := s.GetVersion(1, rec.ID, "1.0.0")
	if v1.Definition.Capabilities[0].Name != "List orders" {
		t.Fatal("published version changed after a draft update")
	}
	if err := s.Delete(1, rec.ID, "bob"); !errors.Is(err, ErrConflict) {
		t.Fatalf("delete published: %v", err)
	}

	// Persistence survives a restart.
	s2, _ := New(dir)
	got, err := s2.Get(1, rec.ID)
	if err != nil || len(got.Versions) != 2 {
		t.Fatalf("reload: %v %+v", err, got)
	}
	events, _ := s2.Events(1, 10)
	if len(events) < 4 || events[0].Action != "connector.published" {
		t.Fatalf("events: %+v", events)
	}
}

func TestInvalidDraftCannotBePublished(t *testing.T) {
	s, _ := New("")
	c := example(t)
	c.Capabilities[0].Execution.Method = "POST"
	rec, err := s.Create(1, c, "alice", "")
	if err != nil {
		t.Fatal(err)
	}
	if rec.Status != StatusDraft {
		t.Fatalf("invalid drafts stay in draft: %s", rec.Status)
	}
	if _, _, err := s.Publish(1, rec.ID, "1.0.0", "alice"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected invalid: %v", err)
	}
	if err := s.Delete(1, rec.ID, "alice"); err != nil {
		t.Fatal(err)
	}
}

func TestCompareVersions(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{{"1.0.0", "1.0.0", 0}, {"1.10.0", "1.9.0", 1}, {"1.0.0-beta", "1.0.0", -1}, {"2.0.0", "10.0.0", -1}}
	for _, tc := range cases {
		if got := CompareVersions(tc.a, tc.b); got != tc.want {
			t.Errorf("%s vs %s = %d", tc.a, tc.b, got)
		}
	}
}
