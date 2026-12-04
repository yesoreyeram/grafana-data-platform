package execution

import (
	"context"
	"math/rand/v2"
	"net/http"
	"strconv"
	"sync"
	"time"
)

const (
	defaultRetryBase = 200 * time.Millisecond
	maxRetryDelay    = 5 * time.Second
	// maxRetryAfter is the longest Retry-After the runtime waits for.
	maxRetryAfter = 30 * time.Second
	maxLimiters   = 10000
)

// retryable reports whether a failed attempt may be repeated. Only
// transient failures are retried: connection errors and HTTP 429, 502, 503
// and 504. Network policy denials, timeouts and client errors are final.
func retryable(xe *Error) bool {
	switch xe.Category {
	case CategoryTransport:
		return xe.Status == 0
	case CategoryRateLimit:
		return xe.Status == http.StatusTooManyRequests
	case CategoryUpstream:
		switch xe.Status {
		case http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
			return true
		}
	}
	return false
}

// retryDelay returns the wait before retry number attempt (0-based):
// exponential backoff with jitter, or the server's Retry-After.
func (e *Executor) retryDelay(attempt int, retryAfter string) (time.Duration, bool) {
	if retryAfter != "" {
		d, ok := parseRetryAfter(retryAfter, e.now())
		if !ok || d > maxRetryAfter {
			return 0, false
		}
		return d, true
	}
	d := min(e.retryBase<<attempt, maxRetryDelay)
	// Equal jitter: between half and the full delay.
	return d/2 + rand.N(d/2+1), true //nolint:gosec // jitter does not need a secure source
}

func parseRetryAfter(v string, now time.Time) (time.Duration, bool) {
	if secs, err := strconv.Atoi(v); err == nil {
		if secs < 0 {
			return 0, false
		}
		return time.Duration(secs) * time.Second, true
	}
	if t, err := http.ParseTime(v); err == nil {
		return max(t.Sub(now), 0), true
	}
	return 0, false
}

// sleep waits for d unless the context ends first.
func sleep(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return ctx.Err()
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

// fitsDeadline reports whether waiting d still leaves the context alive.
func fitsDeadline(ctx context.Context, d time.Duration, now time.Time) bool {
	dl, ok := ctx.Deadline()
	return !ok || now.Add(d).Before(dl)
}

// bucket is a token bucket. Reservations may drive tokens negative; the
// caller then waits for the returned delay.
type bucket struct {
	mu     sync.Mutex
	rate   float64
	burst  float64
	tokens float64
	last   time.Time
}

func newBucket(rate float64, burst int, now time.Time) *bucket {
	return &bucket{rate: rate, burst: float64(burst), tokens: float64(burst), last: now}
}

func (b *bucket) reserve(now time.Time) time.Duration {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.tokens = min(b.burst, b.tokens+now.Sub(b.last).Seconds()*b.rate)
	b.last = now
	b.tokens--
	if b.tokens >= 0 {
		return 0
	}
	return time.Duration(-b.tokens / b.rate * float64(time.Second))
}

func (b *bucket) cancel() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.tokens = min(b.burst, b.tokens+1)
}

// limiters holds one bucket per connection and upstream host.
type limiters struct {
	mu      sync.Mutex
	buckets map[string]*bucket
}

func (l *limiters) get(key string, rate float64, burst int, now time.Time) *bucket {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.buckets == nil || len(l.buckets) >= maxLimiters {
		l.buckets = map[string]*bucket{}
	}
	b, ok := l.buckets[key]
	if !ok || b.rate != rate || b.burst != float64(burst) {
		b = newBucket(rate, burst, now)
		l.buckets[key] = b
	}
	return b
}

// waitForRate applies the connection's client-side rate limit. It fails
// with a rate_limit error instead of waiting past the deadline.
func (r *run) waitForRate(ctx context.Context) error {
	rate, burst := r.rateLimit()
	if rate <= 0 {
		return nil
	}
	b := r.e.limiters.get(r.conn.ID+"|"+r.c.Metadata.ID+"|"+hostKey(r.base), rate, burst, r.e.now())
	d := b.reserve(r.e.now())
	if d == 0 {
		return nil
	}
	if !fitsDeadline(ctx, d, r.e.now()) {
		b.cancel()
		r.e.metrics.LimitExceeded("rate")
		return newError(CategoryRateLimit, "the connection's rate limit (%g requests per second) does not allow another request before the deadline", rate)
	}
	r.res.Stats.Throttled += d
	return sleep(ctx, d)
}

func (r *run) rateLimit() (float64, int) {
	var rate float64
	burst := 1
	if rl := r.c.Connection.RateLimit; rl != nil {
		rate, burst = rl.RequestsPerSecond, max(rl.Burst, 1)
	}
	if o := r.conn.Limits.RequestsPerSecond; o > 0 && (rate == 0 || o < rate) {
		rate = o
	}
	return rate, burst
}
