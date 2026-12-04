package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
)

var testQuery = queryModel{TextField: "name", NumberField: "count"}

func TestQueryData(t *testing.T) {
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.RequestURI() != "/approved" {
			t.Error("unexpected request")
		}
		_, _ = io.WriteString(w, `[{"name":"gateway","count":42}]`)
	}))
	defer mock.Close()
	endpoint, err := newEndpoint(mock.URL+"/approved", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	s := &source{endpoint: endpoint}
	response, err := s.QueryData(t.Context(), &backend.QueryDataRequest{Queries: []backend.DataQuery{
		{RefID: "A", JSON: json.RawMessage(`{"textField":"name","numberField":"count","url":"http://unapproved"}`)},
		{RefID: "B", JSON: json.RawMessage(`{"textField":"../","numberField":"count"}`)},
	}})
	if err != nil {
		t.Fatal(err)
	}
	a := response.Responses["A"]
	if a.Error != nil || len(a.Frames) != 1 {
		t.Fatalf("expected one frame, got %+v", a)
	}
	frame := a.Frames[0]
	if frame.Fields[0].At(0) != "gateway" || frame.Fields[1].At(0) != float64(42) {
		t.Fatalf("unexpected fields: %+v", frame.Fields)
	}
	if response.Responses["B"].Status != backend.StatusBadRequest {
		t.Fatalf("expected bad request: %+v", response.Responses["B"])
	}
}

func TestDestinationPolicy(t *testing.T) {
	for _, tc := range []struct{ url, ip string }{
		{"http://169.254.169.254/metadata", "169.254.169.254"},
		{"https://100.100.100.200/metadata", "100.100.100.200"},
		{"https://168.63.129.16/metadata", "168.63.129.16"},
		{"https://[fd00:ec2::254]/metadata", "fd00:ec2::254"},
		{"http://example.com/data", "93.184.215.14"},
		{"http://name:secret@localhost/data", "127.0.0.1"},
		{"http://localhost/data?anything", "127.0.0.1"},
	} {
		if _, err := newEndpoint(tc.url, tc.ip); err == nil {
			t.Errorf("accepted invalid policy for %s", tc.ip)
		}
	}

	var calls atomic.Int32
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		http.Redirect(w, r, "/unapproved", http.StatusFound)
	}))
	defer mock.Close()
	for _, tc := range []struct {
		url, ip string
		calls   int32
	}{
		{mock.URL + "/approved", "127.0.0.1", 1},
		{mock.URL + "/approved", "127.0.0.2", 0},
		{strings.Replace(mock.URL, "127.0.0.1", "localhost", 1) + "/approved", "127.0.0.2", 0},
	} {
		calls.Store(0)
		endpoint, err := newEndpoint(tc.url, tc.ip)
		if err != nil {
			t.Fatal(err)
		}
		_, err = endpoint.fetch(t.Context(), testQuery)
		if err == nil || strings.Contains(err.Error(), tc.url) || calls.Load() != tc.calls {
			t.Fatalf("unexpected redirect, dial, or diagnostic: %v, requests: %d", err, calls.Load())
		}
	}
}

func TestBadResponses(t *testing.T) {
	row := `{"name":"gateway","count":42}`
	for name, payload := range map[string]string{
		"wrong type":    `[{"name":null,"count":"secret"}]`,
		"nested":        `[{"name":"gateway","count":42,"extra":[]}]`,
		"duplicate":     `[{"name":"gateway","name":"other","count":42}]`,
		"truncated":     "[",
		"trailing":      "[] true",
		"too many rows": "[" + strings.Repeat(row+",", maxRows) + row + "]",
		"too large":     "[" + strings.Repeat(" ", maxBytes) + "]",
	} {
		t.Run(name, func(t *testing.T) {
			mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_, _ = fmt.Fprint(w, payload)
			}))
			defer mock.Close()
			endpoint, err := newEndpoint(mock.URL+"/approved", "127.0.0.1")
			if err != nil {
				t.Fatal(err)
			}
			if _, err := endpoint.fetch(t.Context(), testQuery); err == nil || strings.Contains(err.Error(), "secret") {
				t.Fatalf("unexpected response or diagnostic: %v", err)
			}
		})
	}
}

func TestCancellationAndConcurrency(t *testing.T) {
	started := make(chan struct{}, 4)
	stopped := make(chan struct{}, 4)
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started <- struct{}{}
		<-r.Context().Done()
		stopped <- struct{}{}
	}))
	defer mock.Close()
	endpoint, err := newEndpoint(mock.URL+"/approved", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	finished := make(chan error, 4)
	for range 4 {
		go func() {
			_, err := endpoint.fetch(ctx, testQuery)
			finished <- err
		}()
	}
	for range 4 {
		select {
		case <-started:
		case <-time.After(3 * time.Second):
			t.Fatal("request did not reach mock")
		}
	}
	if _, err := endpoint.fetch(ctx, testQuery); err != errBusy {
		t.Fatalf("expected capacity error, got %v", err)
	}
	cancel()
	for range 4 {
		select {
		case err := <-finished:
			if err == nil {
				t.Fatal("expected cancellation")
			}
		case <-time.After(3 * time.Second):
			t.Fatal("query did not stop")
		}
		select {
		case <-stopped:
		case <-time.After(3 * time.Second):
			t.Fatal("upstream did not observe cancellation")
		}
	}
}
