// Package mockapi implements two deterministic demo APIs with deliberately
// different shapes: an order management API (bearer token, envelope
// responses, RFC 3339 timestamps) and a deployment tracker (API key header,
// top-level arrays, unix timestamps, page and cursor pagination).
package mockapi

import (
	crand "crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"math/rand/v2"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/yesoreyeram/grafana-data-platform/examples"
)

// Demo credentials. They only protect the local mock API.
const (
	OrdersToken    = "orders-demo-token"
	DeploymentsKey = "deploy-demo-key"
	// OrdersClientID and OrdersClientSecret obtain short-lived tokens from
	// the orders API's OAuth 2.0 token endpoint (client credentials grant).
	OrdersClientID     = "orders-demo-client"
	OrdersClientSecret = "orders-demo-secret"
	// OrdersTokenLifetime is the lifetime of issued access tokens.
	OrdersTokenLifetime = 10 * time.Minute
)

// Order is a demo order.
type Order struct {
	ID        string    `json:"id"`
	Status    string    `json:"status"`
	Region    string    `json:"region"`
	Channel   string    `json:"channel"`
	Amount    float64   `json:"amount"`
	Currency  string    `json:"currency"`
	CreatedAt time.Time `json:"created_at"`
	Customer  Customer  `json:"customer"`
}

// Customer is a demo customer.
type Customer struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Tier string `json:"tier,omitempty"`
}

type service struct {
	Name     string `json:"name"`
	Team     string `json:"team"`
	Tier     int    `json:"tier"`
	Language string `json:"language"`
}

type deployment struct {
	ID          int     `json:"id"`
	Service     ref     `json:"service"`
	Environment string  `json:"environment"`
	Version     string  `json:"version"`
	Result      string  `json:"result"`
	Duration    float64 `json:"duration_seconds"`
	DeployedAt  int64   `json:"deployed_at"`
	Automated   bool    `json:"automated"`
}

type ref struct {
	Name string `json:"name"`
	Team string `json:"team"`
}

type incident struct {
	ID       string    `json:"id"`
	Title    string    `json:"title"`
	Severity string    `json:"severity"`
	OpenedAt time.Time `json:"opened_at"`
	Resolved bool      `json:"resolved"`
	service  string
}

// Data is the generated dataset.
type Data struct {
	Anchor      time.Time
	Orders      []Order
	Customers   []Customer
	services    []service
	deployments []deployment
	incidents   []incident
}

// Generate builds a deterministic dataset ending at anchor.
func Generate(anchor time.Time) *Data {
	anchor = anchor.UTC().Truncate(time.Hour)
	r := rand.New(rand.NewPCG(42, 7))
	d := &Data{Anchor: anchor}
	names := []string{"Acme Corp", "Globex", "Initech", "Umbrella", "Hooli", "Stark Industries", "Wayne Enterprises", "Wonka", "Soylent", "Tyrell"}
	tiers := []string{"gold", "silver", "bronze"}
	for i, n := range names {
		d.Customers = append(d.Customers, Customer{ID: fmt.Sprintf("CUST-%03d", i+1), Name: n, Tier: tiers[i%3]})
	}
	regions := []string{"emea", "amer", "apac"}
	channels := []string{"web", "mobile", "partner"}
	for i := 0; i < 600; i++ {
		status := "completed"
		switch x := r.IntN(100); {
		case x < 12:
			status = "failed"
		case x < 22:
			status = "pending"
		}
		c := d.Customers[r.IntN(len(d.Customers))]
		d.Orders = append(d.Orders, Order{
			ID:        fmt.Sprintf("ORD-%05d", 10000+i),
			Status:    status,
			Region:    regions[r.IntN(3)],
			Channel:   channels[r.IntN(3)],
			Amount:    float64(r.IntN(50000))/100 + 5,
			Currency:  "USD",
			CreatedAt: anchor.Add(-time.Duration(r.IntN(48*60)) * time.Minute),
			Customer:  Customer{ID: c.ID, Name: c.Name},
		})
	}
	sort.Slice(d.Orders, func(i, j int) bool { return d.Orders[i].CreatedAt.After(d.Orders[j].CreatedAt) })

	d.services = []service{
		{"checkout", "payments", 1, "go"}, {"catalog", "discovery", 2, "java"}, {"search", "discovery", 1, "rust"},
		{"notifications", "platform", 3, "typescript"}, {"billing", "payments", 1, "go"}, {"recommendations", "ml", 2, "python"},
	}
	envs := []string{"production", "staging", "development"}
	for i := 0; i < 240; i++ {
		s := d.services[r.IntN(len(d.services))]
		result := "succeeded"
		switch x := r.IntN(100); {
		case x < 8:
			result = "failed"
		case x < 12:
			result = "rolled_back"
		}
		d.deployments = append(d.deployments, deployment{
			ID: 5000 + i, Service: ref{s.Name, s.Team}, Environment: envs[r.IntN(3)],
			Version: fmt.Sprintf("v%d.%d.%d", 1+r.IntN(3), r.IntN(20), r.IntN(10)),
			Result:  result, Duration: float64(30+r.IntN(900)) + 0.5, Automated: r.IntN(4) != 0,
			DeployedAt: anchor.Add(-time.Duration(r.IntN(14*24*60)) * time.Minute).Unix(),
		})
	}
	sort.Slice(d.deployments, func(i, j int) bool { return d.deployments[i].DeployedAt > d.deployments[j].DeployedAt })
	sevs := []string{"sev1", "sev2", "sev3"}
	for i := 0; i < 60; i++ {
		s := d.services[i%len(d.services)]
		d.incidents = append(d.incidents, incident{
			ID: fmt.Sprintf("INC-%04d", 100+i), Title: fmt.Sprintf("%s degraded performance", s.Name),
			Severity: sevs[r.IntN(3)], OpenedAt: anchor.Add(-time.Duration(r.IntN(30*24)) * time.Hour),
			Resolved: r.IntN(5) != 0, service: s.Name,
		})
	}
	sort.Slice(d.incidents, func(i, j int) bool { return d.incidents[i].OpenedAt.After(d.incidents[j].OpenedAt) })
	return d
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func errorJSON(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func serveFile(w http.ResponseWriter, name, contentType string) {
	b, err := fs.ReadFile(examples.FS, name)
	if err != nil {
		errorJSON(w, http.StatusNotFound, "not found")
		return
	}
	w.Header().Set("Content-Type", contentType)
	_, _ = w.Write(b)
}

// OrdersHandler serves the order management API.
func OrdersHandler(d *Data) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /openapi.yaml", func(w http.ResponseWriter, _ *http.Request) {
		serveFile(w, "order-management/openapi.yaml", "application/yaml")
	})
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]string{"status": "ok"})
	})
	tokens := &issuedTokens{tokens: map[string]time.Time{}}
	mux.HandleFunc("POST /oauth/token", tokens.serve)
	auth := func(h http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			bearer := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
			if bearer != OrdersToken && !tokens.valid(bearer) {
				errorJSON(w, http.StatusUnauthorized, "invalid or missing bearer token")
				return
			}
			h(w, r)
		}
	}
	mux.HandleFunc("GET /orders", auth(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		limit := 100
		if v := q.Get("limit"); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n < 1 || n > 1000 {
				errorJSON(w, http.StatusBadRequest, "limit must be between 1 and 1000")
				return
			}
			limit = n
		}
		var out []Order
		for _, o := range d.Orders {
			if s := q.Get("status"); s != "" && o.Status != s {
				continue
			}
			if s := q.Get("region"); s != "" && o.Region != s {
				continue
			}
			out = append(out, o)
		}
		total := len(out)
		if len(out) > limit {
			out = out[:limit]
		}
		if out == nil {
			out = []Order{}
		}
		writeJSON(w, 200, map[string]any{"total": total, "orders": out})
	}))
	mux.HandleFunc("GET /orders/statistics", auth(func(w http.ResponseWriter, r *http.Request) {
		groupBy := r.URL.Query().Get("groupBy")
		if groupBy == "" {
			groupBy = "status"
		}
		type agg struct {
			Key     string  `json:"key"`
			Orders  int     `json:"orders"`
			Revenue float64 `json:"revenue"`
		}
		m := map[string]*agg{}
		for _, o := range d.Orders {
			var k string
			switch groupBy {
			case "status":
				k = o.Status
			case "region":
				k = o.Region
			case "channel":
				k = o.Channel
			default:
				errorJSON(w, http.StatusBadRequest, "groupBy must be status, region or channel")
				return
			}
			if m[k] == nil {
				m[k] = &agg{Key: k}
			}
			m[k].Orders++
			m[k].Revenue += o.Amount
		}
		stats := make([]agg, 0, len(m))
		for _, a := range m {
			a.Revenue = float64(int(a.Revenue*100)) / 100
			stats = append(stats, *a)
		}
		sort.Slice(stats, func(i, j int) bool { return stats[i].Key < stats[j].Key })
		writeJSON(w, 200, map[string]any{"groupBy": groupBy, "statistics": stats})
	}))
	mux.HandleFunc("GET /orders/timeseries", auth(func(w http.ResponseWriter, r *http.Request) {
		from, to := d.Anchor.Add(-48*time.Hour), d.Anchor
		if v := r.URL.Query().Get("from"); v != "" {
			if t, err := time.Parse(time.RFC3339, v); err == nil {
				from = t
			}
		}
		if v := r.URL.Query().Get("to"); v != "" {
			if t, err := time.Parse(time.RFC3339, v); err == nil {
				to = t
			}
		}
		type point struct {
			Time      time.Time `json:"time"`
			Completed int       `json:"completed"`
			Failed    int       `json:"failed"`
			Pending   int       `json:"pending"`
		}
		buckets := map[time.Time]*point{}
		for _, o := range d.Orders {
			if o.CreatedAt.Before(from) || o.CreatedAt.After(to) {
				continue
			}
			t := o.CreatedAt.Truncate(time.Hour)
			if buckets[t] == nil {
				buckets[t] = &point{Time: t}
			}
			switch o.Status {
			case "completed":
				buckets[t].Completed++
			case "failed":
				buckets[t].Failed++
			default:
				buckets[t].Pending++
			}
		}
		points := make([]point, 0, len(buckets))
		for _, p := range buckets {
			points = append(points, *p)
		}
		sort.Slice(points, func(i, j int) bool { return points[i].Time.Before(points[j].Time) })
		writeJSON(w, 200, map[string]any{"points": points})
	}))
	mux.HandleFunc("GET /orders/{orderId}", auth(func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("orderId")
		for _, o := range d.Orders {
			if o.ID == id {
				writeJSON(w, 200, o)
				return
			}
		}
		errorJSON(w, http.StatusNotFound, "order not found")
	}))
	mux.HandleFunc("GET /customers", auth(func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{"customers": d.Customers})
	}))
	mux.HandleFunc("POST /orders", auth(func(w http.ResponseWriter, _ *http.Request) {
		errorJSON(w, http.StatusForbidden, "the demo API is read-only")
	}))
	return mux
}

// DeploymentsHandler serves the deployment tracker API under /v1.
func DeploymentsHandler(d *Data) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /openapi.json", func(w http.ResponseWriter, _ *http.Request) {
		serveFile(w, "deployments/openapi.json", "application/json")
	})
	mux.HandleFunc("GET /v1/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]bool{"healthy": true})
	})
	auth := func(h http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("X-API-Key") != DeploymentsKey {
				errorJSON(w, http.StatusUnauthorized, "invalid API key")
				return
			}
			h(w, r)
		}
	}
	mux.HandleFunc("GET /v1/services", auth(func(w http.ResponseWriter, r *http.Request) {
		out := []service{}
		for _, s := range d.services {
			if t := r.URL.Query().Get("team"); t == "" || s.Team == t {
				out = append(out, s)
			}
		}
		writeJSON(w, 200, out)
	}))
	mux.HandleFunc("GET /v1/deployments", auth(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		page, perPage := atoiDefault(q.Get("page"), 1), atoiDefault(q.Get("per_page"), 50)
		if page < 1 || perPage < 1 || perPage > 100 {
			errorJSON(w, http.StatusBadRequest, "invalid pagination parameters")
			return
		}
		out := []deployment{}
		for _, dep := range d.deployments {
			if s := q.Get("service"); s != "" && dep.Service.Name != s {
				continue
			}
			if s := q.Get("team"); s != "" && dep.Service.Team != s {
				continue
			}
			if s := q.Get("environment"); s != "" && dep.Environment != s {
				continue
			}
			if s := q.Get("result"); s != "" && dep.Result != s {
				continue
			}
			out = append(out, dep)
		}
		start := (page - 1) * perPage
		if start > len(out) {
			start = len(out)
		}
		end := min(start+perPage, len(out))
		w.Header().Set("X-Total-Count", strconv.Itoa(len(out)))
		writeJSON(w, 200, out[start:end])
	}))
	mux.HandleFunc("GET /v1/services/{service}/incidents", auth(func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("service")
		sevs := r.URL.Query()["severity"]
		var matched []incident
		for _, in := range d.incidents {
			if in.service != name {
				continue
			}
			if len(sevs) > 0 && !contains(sevs, in.Severity) {
				continue
			}
			matched = append(matched, in)
		}
		start := atoiDefault(strings.TrimPrefix(r.URL.Query().Get("cursor"), "c"), 0)
		end := min(start+4, len(matched))
		if start > len(matched) {
			start = end
		}
		var next any
		if end < len(matched) {
			next = "c" + strconv.Itoa(end)
		}
		page := matched[start:end]
		if page == nil {
			page = []incident{}
		}
		writeJSON(w, 200, map[string]any{"data": page, "next_cursor": next})
	}))
	return mux
}

func atoiDefault(s string, def int) int {
	if s == "" {
		return def
	}
	n, err := strconv.Atoi(s)
	if err != nil {
		return -1
	}
	return n
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// issuedTokens is a minimal OAuth 2.0 client credentials token endpoint.
type issuedTokens struct {
	mu     sync.Mutex
	tokens map[string]time.Time
}

func (t *issuedTokens) serve(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil || r.PostForm.Get("grant_type") != "client_credentials" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "unsupported_grant_type"})
		return
	}
	id, secret, ok := r.BasicAuth()
	if ok {
		id, _ = url.QueryUnescape(id)
		secret, _ = url.QueryUnescape(secret)
	} else {
		id, secret = r.PostForm.Get("client_id"), r.PostForm.Get("client_secret")
	}
	if id != OrdersClientID || secret != OrdersClientSecret {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_client"})
		return
	}
	b := make([]byte, 16)
	_, _ = crand.Read(b)
	tok := "oauth-" + hex.EncodeToString(b)
	now := time.Now()
	t.mu.Lock()
	for k, exp := range t.tokens {
		if now.After(exp) {
			delete(t.tokens, k)
		}
	}
	t.tokens[tok] = now.Add(OrdersTokenLifetime)
	t.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"access_token": tok, "token_type": "Bearer", "expires_in": int(OrdersTokenLifetime.Seconds())})
}

func (t *issuedTokens) valid(tok string) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	exp, ok := t.tokens[tok]
	return ok && time.Now().Before(exp)
}
