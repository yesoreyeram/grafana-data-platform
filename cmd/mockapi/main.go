// Command mockapi serves the deterministic demo APIs used by the local
// development environment and the end-to-end tests.
package main

import (
	"flag"
	"log/slog"
	"net/http"
	"os"
	"time"

	"github.com/yesoreyeram/grafana-data-platform/pkg/mockapi"
)

func main() {
	ordersAddr := flag.String("orders", ":8081", "order management API listen address")
	deploymentsAddr := flag.String("deployments", ":8082", "deployment tracker API listen address")
	anchor := flag.String("anchor", "", "RFC 3339 time the generated data ends at (default: now)")
	flag.Parse()

	at := time.Now()
	if *anchor != "" {
		t, err := time.Parse(time.RFC3339, *anchor)
		if err != nil {
			slog.Error("invalid anchor", "error", err)
			os.Exit(2)
		}
		at = t
	}
	data := mockapi.Generate(at)
	errs := make(chan error, 2)
	serve := func(name, addr string, h http.Handler) {
		slog.Info("listening", "api", name, "addr", addr)
		srv := &http.Server{Addr: addr, Handler: logRequests(name, h), ReadHeaderTimeout: 5 * time.Second}
		errs <- srv.ListenAndServe()
	}
	go serve("orders", *ordersAddr, mockapi.OrdersHandler(data))
	go serve("deployments", *deploymentsAddr, mockapi.DeploymentsHandler(data))
	slog.Error("server stopped", "error", <-errs)
	os.Exit(1)
}

func logRequests(api string, h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		slog.Info("request", "api", api, "method", r.Method, "path", r.URL.Path)
		h.ServeHTTP(w, r)
	})
}
