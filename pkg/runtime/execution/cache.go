package execution

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

const (
	maxCacheEntries = 512
	// maxCachedRows keeps large results out of the cache.
	maxCachedRows = 50000
)

// resultCache holds recent results per connection. Keys include a hash of
// the connection's secrets, so a credential change never serves results
// fetched with other credentials.
type resultCache struct {
	mu      sync.Mutex
	entries map[string]cacheEntry
}

type cacheEntry struct {
	res     *Result
	stored  time.Time
	expires time.Time
}

func (c *resultCache) get(key string, now time.Time) (*Result, time.Duration, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[key]
	if !ok {
		return nil, 0, false
	}
	if !now.Before(e.expires) {
		delete(c.entries, key)
		return nil, 0, false
	}
	return cloneResult(e.res), now.Sub(e.stored), true
}

func (c *resultCache) put(key string, res *Result, now time.Time, ttl time.Duration) {
	if res.Rows() > maxCachedRows {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = map[string]cacheEntry{}
	}
	if len(c.entries) >= maxCacheEntries {
		// Evict the entry that expires first.
		var oldest string
		for k, e := range c.entries {
			if oldest == "" || e.expires.Before(c.entries[oldest].expires) {
				oldest = k
			}
		}
		delete(c.entries, oldest)
	}
	c.entries[key] = cacheEntry{res: cloneResult(res), stored: now, expires: now.Add(ttl)}
}

func cloneResult(r *Result) *Result {
	out := *r
	out.Columns = make([]Column, len(r.Columns))
	for i, col := range r.Columns {
		col.Values = slices.Clone(col.Values)
		out.Columns[i] = col
	}
	out.Notices = slices.Clone(r.Notices)
	out.Stats.Phases = slices.Clone(r.Stats.Phases)
	return &out
}

// cacheKey returns the cache key and TTL for a prepared run. Only
// connections with an ID (data sources) are cached; previews never are.
func (r *run) cacheKey() (string, time.Duration) {
	if r.conn.ID == "" || r.conn.DisableCache || r.cp.Policy == nil || r.cp.Policy.CacheTTL == "" {
		return "", 0
	}
	ttl, err := time.ParseDuration(r.cp.Policy.CacheTTL)
	if err != nil || ttl <= 0 {
		return "", 0
	}
	h := sha256.New()
	write := func(v any) {
		b, _ := json.Marshal(v) // maps marshal with sorted keys
		h.Write(b)
		h.Write([]byte{0})
	}
	secretNames := make([]string, 0, len(r.conn.Secrets))
	for k := range r.conn.Secrets {
		secretNames = append(secretNames, k)
	}
	slices.Sort(secretNames)
	for _, k := range secretNames {
		write(k + "=" + r.conn.Secrets[k])
	}
	write(r.conn.ID)
	write(r.c.Metadata.ID + "@" + r.c.Metadata.Version)
	write(r.cp.ID)
	write(r.params)
	write(r.config)
	write(r.conn.Limits)
	if r.usesTimeRange() {
		write([]int64{r.inv.TimeRange.From.UnixMilli(), r.inv.TimeRange.To.UnixMilli()})
	}
	return hex.EncodeToString(h.Sum(nil)), ttl
}

// usesTimeRange reports whether any binding of the capability reads the
// dashboard time range. Results that do not depend on it can be shared
// across refreshes of relative time ranges.
func (r *run) usesTimeRange() bool {
	ex := r.cp.Execution
	for _, m := range []map[string]spec.Binding{ex.PathParameters, ex.QueryParameters, ex.Headers} {
		for _, b := range m {
			if strings.HasPrefix(b.From, "context.") {
				return true
			}
		}
	}
	return false
}
