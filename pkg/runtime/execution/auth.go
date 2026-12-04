package execution

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/yesoreyeram/grafana-data-platform/pkg/runtime/spec"
)

// Authenticator applies credentials to outgoing requests. Authenticators
// are the only code that reads secret values.
type Authenticator interface {
	// Apply sets credentials on the headers of one request attempt.
	Apply(ctx context.Context, h http.Header) error
	// Invalidate discards cached credentials after the upstream API
	// rejected them. It reports whether retrying with fresh credentials
	// could succeed.
	Invalidate() bool
}

// authContext is what a provider may use to build an authenticator.
type authContext struct {
	e       *Executor
	r       *run
	auth    spec.Authentication
	secrets map[string]string
	base    *url.URL
}

func (a authContext) secret(ref string) (string, error) {
	v := a.secrets[ref]
	if v == "" {
		return "", newError(CategoryAuthentication, "the connection is missing the secret %q", ref)
	}
	if strings.ContainsAny(v, "\r\n\x00") {
		return "", newError(CategoryAuthentication, "the secret %q contains invalid characters", ref)
	}
	return v, nil
}

// authProvider builds an authenticator for one execution.
type authProvider func(a authContext) (Authenticator, error)

// authProviders maps spec authentication types to providers. Adding an
// authentication method means adding a provider here, its fields and
// validation in package spec, and an editor in the frontend.
var authProviders = map[string]authProvider{
	spec.AuthNone:   func(authContext) (Authenticator, error) { return staticAuth{}, nil },
	spec.AuthBearer: bearerProvider,
	spec.AuthAPIKey: apiKeyProvider,
	spec.AuthBasic:  basicProvider,
	spec.AuthOAuth2: oauth2Provider,
}

func newAuthenticator(a authContext) (Authenticator, error) {
	t := a.auth.Type
	if t == "" {
		t = spec.AuthNone
	}
	p, ok := authProviders[t]
	if !ok {
		return nil, newError(CategoryConfiguration, "unsupported authentication type %q", t)
	}
	return p(a)
}

// staticAuth sets fixed headers.
type staticAuth struct {
	header, value string
}

func (s staticAuth) Apply(_ context.Context, h http.Header) error {
	if s.header != "" {
		h.Set(s.header, s.value)
	}
	return nil
}

func (staticAuth) Invalidate() bool { return false }

func bearerProvider(a authContext) (Authenticator, error) {
	v, err := a.secret(a.auth.CredentialRef)
	if err != nil {
		return nil, err
	}
	return staticAuth{"Authorization", "Bearer " + v}, nil
}

func apiKeyProvider(a authContext) (Authenticator, error) {
	if spec.IsForbiddenHeader(a.auth.Header) {
		return nil, newError(CategoryConfiguration, "header %q cannot carry an API key", a.auth.Header)
	}
	v, err := a.secret(a.auth.CredentialRef)
	if err != nil {
		return nil, err
	}
	return staticAuth{a.auth.Header, a.auth.Prefix + v}, nil
}

func basicProvider(a authContext) (Authenticator, error) {
	user, err := a.secret(a.auth.UsernameRef)
	if err != nil {
		return nil, err
	}
	pass, err := a.secret(a.auth.PasswordRef)
	if err != nil {
		return nil, err
	}
	return staticAuth{"Authorization", "Basic " + base64.StdEncoding.EncodeToString([]byte(user+":"+pass))}, nil
}

// OAuth 2.0 client credentials.

const (
	maxTokenResponseBytes = 64 << 10
	defaultTokenLifetime  = 5 * time.Minute
	maxTokenRefreshMargin = 30 * time.Second
	maxCachedTokens       = 1024
)

type oauthToken struct {
	value  string
	expiry time.Time
}

type tokenEntry struct {
	mu  sync.Mutex // held while fetching, so concurrent executions share one request
	tok *oauthToken
}

// tokenCache holds access tokens per token endpoint and client, keyed by a
// hash so that secrets are not kept as map keys.
type tokenCache struct {
	mu      sync.Mutex
	entries map[string]*tokenEntry
}

func (c *tokenCache) entry(key string) *tokenEntry {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil || len(c.entries) >= maxCachedTokens {
		c.entries = map[string]*tokenEntry{}
	}
	e, ok := c.entries[key]
	if !ok {
		e = &tokenEntry{}
		c.entries[key] = e
	}
	return e
}

type oauth2Auth struct {
	a            authContext
	tokenURL     *url.URL
	clientID     string
	clientSecret string
	entry        *tokenEntry
}

func oauth2Provider(a authContext) (Authenticator, error) {
	id, err := a.secret(a.auth.ClientIDRef)
	if err != nil {
		return nil, err
	}
	secret, err := a.secret(a.auth.ClientSecretRef)
	if err != nil {
		return nil, err
	}
	tu, err := resolveTokenURL(a.auth.TokenURL, a.base)
	if err != nil {
		return nil, err
	}
	if err := a.e.network.CheckURL(tu); err != nil {
		a.e.metrics.PolicyDenied("network")
		return nil, err
	}
	h := sha256.New()
	for _, part := range []string{tu.String(), id, secret, strings.Join(a.auth.Scopes, " "), a.auth.Audience, a.auth.ClientAuthentication} {
		h.Write([]byte(part))
		h.Write([]byte{0})
	}
	return &oauth2Auth{a: a, tokenURL: tu, clientID: id, clientSecret: secret,
		entry: a.e.tokens.entry(hex.EncodeToString(h.Sum(nil)))}, nil
}

func resolveTokenURL(raw string, base *url.URL) (*url.URL, error) {
	if strings.HasPrefix(raw, "/") {
		u := *base
		u.Path = strings.TrimSuffix(base.Path, "/") + raw
		u.RawPath = ""
		return &u, nil
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return nil, newError(CategoryConfiguration, "the token URL must be an absolute URL without credentials, query or fragment")
	}
	return u, nil
}

func (o *oauth2Auth) Apply(ctx context.Context, h http.Header) error {
	o.entry.mu.Lock()
	defer o.entry.mu.Unlock()
	now := o.a.e.now()
	if t := o.entry.tok; t == nil || !now.Before(t.expiry) {
		tok, err := o.fetch(ctx)
		if err != nil {
			return err
		}
		o.entry.tok = tok
	}
	h.Set("Authorization", "Bearer "+o.entry.tok.value)
	return nil
}

func (o *oauth2Auth) Invalidate() bool {
	o.entry.mu.Lock()
	defer o.entry.mu.Unlock()
	had := o.entry.tok != nil
	o.entry.tok = nil
	return had
}

func (o *oauth2Auth) fetch(ctx context.Context) (*oauthToken, error) {
	start := o.a.e.now()
	ctx, span := o.a.e.tracer.Start(ctx, "studio.oauth2_token")
	defer span.End()
	// Token endpoints are not followed through redirects.
	ctx = context.WithValue(ctx, ctxKey{}, &requestScope{allowedHosts: map[string]bool{}})
	form := url.Values{"grant_type": {"client_credentials"}}
	if len(o.a.auth.Scopes) > 0 {
		form.Set("scope", strings.Join(o.a.auth.Scopes, " "))
	}
	if o.a.auth.Audience != "" {
		form.Set("audience", o.a.auth.Audience)
	}
	if o.a.auth.ClientAuthentication == spec.ClientAuthBody {
		form.Set("client_id", o.clientID)
		form.Set("client_secret", o.clientSecret)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, o.tokenURL.String(), strings.NewReader(form.Encode()))
	if err != nil {
		return nil, newError(CategoryConfiguration, "could not build the token request")
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "grafana-data-studio")
	if o.a.auth.ClientAuthentication != spec.ClientAuthBody {
		// RFC 6749 §2.3.1: form-encode the client credentials first.
		req.SetBasicAuth(url.QueryEscape(o.clientID), url.QueryEscape(o.clientSecret))
	}
	if o.a.r != nil {
		o.a.r.res.Stats.Requests++
	}
	resp, err := o.a.e.client.Do(req)
	if err != nil {
		o.a.e.metrics.UpstreamRequest("error", o.a.e.now().Sub(start))
		xe := classifyTransport(err)
		xe.Message = "token request failed: " + xe.Message
		return nil, xe
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxTokenResponseBytes+1))
	o.a.e.metrics.UpstreamRequest(fmt.Sprintf("%dxx", resp.StatusCode/100), o.a.e.now().Sub(start))
	if o.a.r != nil {
		o.a.r.mark("fetch_token")
	}
	if err != nil {
		return nil, classifyTransport(err)
	}
	switch {
	case resp.StatusCode == http.StatusBadRequest || resp.StatusCode == http.StatusUnauthorized:
		msg := "the token endpoint rejected the client credentials"
		var oe struct {
			Error string `json:"error"`
		}
		// Only the standard error code is surfaced; descriptions may echo input.
		if json.Unmarshal(body, &oe) == nil && oauthErrorCode(oe.Error) {
			msg += " (" + oe.Error + ")"
		}
		return nil, &Error{Category: CategoryAuthentication, Status: resp.StatusCode, Message: msg}
	case resp.StatusCode < 200 || resp.StatusCode > 299:
		xe := classifyStatus(resp.StatusCode, "")
		xe.Message = "token request failed: " + xe.Message
		if xe.Category == CategoryUpstream || xe.Category == CategoryAuthorization {
			xe.Category = CategoryAuthentication
		}
		return nil, xe
	case len(body) > maxTokenResponseBytes:
		return nil, newError(CategoryAuthentication, "the token response is too large")
	}
	var tr struct {
		AccessToken string          `json:"access_token"`
		TokenType   string          `json:"token_type"`
		ExpiresIn   json.RawMessage `json:"expires_in"`
	}
	if err := json.Unmarshal(body, &tr); err != nil || tr.AccessToken == "" {
		return nil, newError(CategoryAuthentication, "the token endpoint did not return an access token")
	}
	if tr.TokenType != "" && !strings.EqualFold(tr.TokenType, "bearer") {
		return nil, newError(CategoryAuthentication, "unsupported token type %q", truncate(tr.TokenType))
	}
	if strings.ContainsAny(tr.AccessToken, "\r\n\x00 ") {
		return nil, newError(CategoryAuthentication, "the access token contains invalid characters")
	}
	lifetime := defaultTokenLifetime
	if secs, ok := parseExpiresIn(tr.ExpiresIn); ok && secs > 0 {
		lifetime = time.Duration(secs) * time.Second
	}
	// Refresh early: 10% of the lifetime, at most 30 seconds.
	margin := min(lifetime/10, maxTokenRefreshMargin)
	return &oauthToken{value: tr.AccessToken, expiry: o.a.e.now().Add(lifetime - margin)}, nil
}

func parseExpiresIn(raw json.RawMessage) (int64, bool) {
	if len(raw) == 0 {
		return 0, false
	}
	var n json.Number
	if err := json.Unmarshal(raw, &n); err == nil {
		v, err := n.Int64()
		return v, err == nil
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		v, err := json.Number(s).Int64()
		return v, err == nil
	}
	return 0, false
}

// oauthErrorCode reports whether s is a registered RFC 6749 §5.2 error code.
func oauthErrorCode(s string) bool {
	switch s {
	case "invalid_request", "invalid_client", "invalid_grant", "unauthorized_client", "unsupported_grant_type", "invalid_scope":
		return true
	}
	return false
}
