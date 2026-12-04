package app

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/openapi"
	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/policy"
)

// EnvDiscoveryAllowedURLs lists URL prefixes from which OpenAPI documents may
// be imported ([plugin.<id>] discovery_allowed_urls). Empty disables URL
// import.
const EnvDiscoveryAllowedURLs = "GF_PLUGIN_DISCOVERY_ALLOWED_URLS"

const (
	fetchTimeout      = 15 * time.Second
	maxFetchRedirects = 3
)

// URLAllowlist holds operator-approved URL prefixes such as
// https://api.example.com/openapi/ or https://specs.example.com/orders.yaml.
type URLAllowlist []*url.URL

// ParseURLAllowlist parses a comma- or space-separated list of absolute
// http(s) URL prefixes. Invalid entries are returned as an error, and the
// valid ones are kept.
func ParseURLAllowlist(raw string) (URLAllowlist, error) {
	var out URLAllowlist
	var bad []string
	for _, f := range strings.FieldsFunc(raw, func(r rune) bool { return r == ',' || r == ' ' || r == '\n' }) {
		u, err := url.Parse(f)
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
			bad = append(bad, f)
			continue
		}
		u.Host = strings.ToLower(u.Host)
		if u.Path == "" {
			u.Path = "/"
		}
		out = append(out, u)
	}
	if len(bad) > 0 {
		return out, fmt.Errorf("ignoring invalid discovery URL prefixes: %s", strings.Join(bad, ", "))
	}
	return out, nil
}

// URLAllowlistFromEnv reads the allowlist from the environment.
func URLAllowlistFromEnv() (URLAllowlist, error) {
	return ParseURLAllowlist(os.Getenv(EnvDiscoveryAllowedURLs))
}

// Allows reports whether u is covered by a prefix. A prefix ending in "/"
// covers everything below it; any other prefix matches exactly.
func (l URLAllowlist) Allows(u *url.URL) bool {
	if u.User != nil || u.Fragment != "" {
		return false
	}
	path := u.EscapedPath()
	if path == "" {
		path = "/"
	}
	if strings.Contains(path, "/../") || strings.HasSuffix(path, "/..") || strings.Contains(strings.ToLower(path), "%2e%2e") {
		return false
	}
	for _, p := range l {
		if p.Scheme != u.Scheme || p.Host != strings.ToLower(u.Host) {
			continue
		}
		pp := p.EscapedPath()
		if path == pp || (strings.HasSuffix(pp, "/") && strings.HasPrefix(path, pp)) {
			return true
		}
	}
	return false
}

// Strings returns the prefixes for display.
func (l URLAllowlist) Strings() []string {
	out := make([]string, len(l))
	for i, u := range l {
		out[i] = u.String()
	}
	return out
}

var errNotAllowed = errors.New("the URL is not in the operator's list of approved discovery URLs")

// specFetcher downloads OpenAPI documents. It sends no credentials, obeys the
// network policy at dial time and follows redirects only to approved URLs.
type specFetcher struct {
	allow  URLAllowlist
	client *http.Client
}

func newSpecFetcher(n policy.Network, allow URLAllowlist, transport http.RoundTripper) *specFetcher {
	if transport == nil {
		transport = &http.Transport{
			Proxy:                 nil,
			DialContext:           n.DialContext,
			TLSHandshakeTimeout:   10 * time.Second,
			ResponseHeaderTimeout: fetchTimeout,
			MaxIdleConns:          4,
			IdleConnTimeout:       30 * time.Second,
		}
	}
	f := &specFetcher{allow: allow}
	f.client = &http.Client{
		Transport: checkURLTransport{n: n, next: transport},
		Timeout:   fetchTimeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) > maxFetchRedirects {
				return fmt.Errorf("%w: too many redirects", policy.ErrDenied)
			}
			if err := n.CheckURL(req.URL); err != nil {
				return err
			}
			if !allow.Allows(req.URL) {
				return fmt.Errorf("%w: redirect to %s: %w", policy.ErrDenied, req.URL.Redacted(), errNotAllowed)
			}
			return nil
		},
	}
	return f
}

// checkURLTransport applies the URL-level policy (scheme, credentials,
// literal IPs) before dialing.
type checkURLTransport struct {
	n    policy.Network
	next http.RoundTripper
}

func (t checkURLTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if err := t.n.CheckURL(req.URL); err != nil {
		return nil, err
	}
	return t.next.RoundTrip(req)
}

// fetch returns the document at raw. Errors are safe to show to the user.
func (f *specFetcher) fetch(ctx context.Context, raw string) ([]byte, error) {
	if len(f.allow) == 0 {
		return nil, badRequest("importing from a URL is not enabled; an administrator can approve URLs with discovery_allowed_urls")
	}
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return nil, badRequest("enter an absolute URL")
	}
	if !f.allow.Allows(u) {
		return nil, badRequest("%v", errNotAllowed)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, badRequest("enter an absolute URL")
	}
	req.Header.Set("Accept", "application/json, application/yaml, application/x-yaml, text/yaml, text/plain;q=0.5")
	req.Header.Set("User-Agent", "grafana-data-studio")
	resp, err := f.client.Do(req)
	if err != nil {
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err
		}
		if errors.Is(err, policy.ErrDenied) {
			return nil, badRequest("%v", err)
		}
		if errors.Is(err, context.DeadlineExceeded) || (ue != nil && ue.Timeout()) {
			return nil, badRequest("the document could not be downloaded in time")
		}
		return nil, badRequest("the document could not be downloaded: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return nil, badRequest("the server returned HTTP %d for the document", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, openapi.MaxDocumentBytes+1))
	if err != nil {
		return nil, badRequest("the document could not be downloaded")
	}
	if len(body) > openapi.MaxDocumentBytes {
		return nil, badRequest("the document is larger than %d bytes", openapi.MaxDocumentBytes)
	}
	return body, nil
}
