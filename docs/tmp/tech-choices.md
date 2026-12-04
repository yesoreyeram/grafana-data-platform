# Tech choices

## Tech Stack & Engineering Principles

- Frontend: React, TypeScript (strict mode), shadcn/ui, Tailwind CSS, Grafana UI components and Vercel UI SDK for functi6reusable react components building .
- Backend: Latest stable Go release, standard library-first approach, minimal third-party dependencies.
- Grafana integration: Grafana Plugin SDK for Go, "@grafana/runtime", "@grafana/data", "@grafana/ui" and "@grafana/create-plugin".
- API and contracts: REST, OpenAPI 3.x, JSON Schema, JSON/YAML and Grafana DataFrames.
- Toolchain management: Mise for pinning Go, Node.js, pnpm and development tooling.
- Build tooling: pnpm workspaces, Grafana-supported plugin bundling, Makefile or Mise tasks.
- Testing: Go testing, Vitest, React Testing Library, Playwright, contract tests and fuzz testing.
- Code quality: golangci-lint, ESLint, Prettier, strict type checking and automated dependency scanning.
- Observability: OpenTelemetry, Prometheus metrics, structured logging using Go "slog" and distributed tracing.
- Development environment: Docker Compose, deterministic mock APIs and hot reloading.
- CI/CD: GitHub Actions, automated testing, security scanning, reproducible builds and versioned releases.
- Documentation: Markdown, Mermaid, ADRs, "README.md", "AGENTS.md" and runnable examples.

## Engineering principles

- Prioritize code simplicity, readability and maintainability.
- Prefer composition over inheritance and configuration over custom code.
- Avoid unnecessary abstractions, dependencies and premature optimization.
- Follow idiomatic Go and React patterns.
- Maintain modular architecture with explicit responsibilities.
- Design for security, reliability, scalability and observability from day one.
- Keep the execution runtime deterministic and independent of AI.
- Prefer small, atomic commits and independently testable components.
- Use the latest stable, mutually compatible tool versions and pin them using Mise and lockfiles.
- Follow Grafana's native UX and plugin compatibility requirements; use shadcn/ui and Tailwind selectively to avoid styling conflicts.
