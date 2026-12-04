# Grafana Data Studio build and development tasks.
# Tool versions are pinned in .mise.toml; run `mise install` first.

GOOS     ?= $(shell go env GOOS)
GOARCH   ?= $(shell go env GOARCH)
EXT      := $(if $(filter windows,$(GOOS)),.exe,)
LDFLAGS  := -w -s -extldflags "-static"
DIST     := dist
APP_BIN  := $(DIST)/gpx_datastudio_app_$(GOOS)_$(GOARCH)$(EXT)
DS_BIN   := $(DIST)/datasource/gpx_datastudio_datasource_$(GOOS)_$(GOARCH)$(EXT)

MOCKAPI_BIN := build/mockapi

.PHONY: provisioning build-mockapi all build build-frontend build-backend build-backend-all dev test test-go test-frontend fuzz lint lint-go lint-frontend typecheck e2e up down clean mockapi

all: build

build: build-frontend build-backend ## Build the complete plugin into dist/

build-frontend: ## Bundle the app and nested data source frontends
	pnpm run build

build-backend: ## Build both plugin backends for the host platform
	CGO_ENABLED=0 GOOS=$(GOOS) GOARCH=$(GOARCH) go build -trimpath -ldflags '$(LDFLAGS)' -o $(APP_BIN) ./cmd/app
	CGO_ENABLED=0 GOOS=$(GOOS) GOARCH=$(GOARCH) go build -trimpath -ldflags '$(LDFLAGS)' -o $(DS_BIN) ./cmd/datasource

build-backend-all: ## Build backends for every supported platform
	@for p in linux/amd64 linux/arm64 linux/arm darwin/amd64 darwin/arm64 windows/amd64; do \
		$(MAKE) --no-print-directory build-backend GOOS=$${p%/*} GOARCH=$${p#*/}; \
	done

dev: ## Rebuild the frontend on change
	pnpm run dev

mockapi: ## Run the demo APIs locally
	go run ./cmd/mockapi

test: test-go test-frontend ## Run all unit and integration tests

test-go:
	go test -race -count=1 ./...

test-frontend:
	pnpm run test:ci

fuzz: ## Run each fuzz target briefly
	go test ./pkg/runtime/spec -run '^$$' -fuzz FuzzParse -fuzztime 20s
	go test ./pkg/runtime/jsonpath -run '^$$' -fuzz FuzzCompile -fuzztime 20s
	go test ./pkg/runtime/openapi -run '^$$' -fuzz FuzzDiscover -fuzztime 20s

lint: lint-go lint-frontend typecheck

lint-go:
	gofmt -l . | (! grep .) || (echo "gofmt needed"; exit 1)
	golangci-lint run ./...

lint-frontend:
	pnpm run lint
	pnpm run format:check

typecheck:
	pnpm run typecheck

provisioning: ## Regenerate the demo data source provisioning from the examples
	go run ./cmd/genprovisioning > deploy/provisioning/datasources/datastudio.yaml

build-mockapi: ## Build the static demo API binary used by docker compose
	CGO_ENABLED=0 GOOS=linux GOARCH=$(GOARCH) go build -trimpath -ldflags '$(LDFLAGS)' -o $(MOCKAPI_BIN) ./cmd/mockapi

up: build build-mockapi ## Start Grafana, the plugin and the demo APIs
	docker compose -f deploy/docker-compose.yaml up -d --build

down:
	docker compose -f deploy/docker-compose.yaml down -v

e2e: ## Run Playwright end-to-end tests against `make up`
	pnpm run e2e

clean:
	rm -rf $(DIST) build coverage test-results playwright-report
