# Grafana Data Studio

Grafana Data Studio is an interactive product prototype inside Grafana. Its browser-local workspace covers connector authoring, generated queries, pipelines, testing, publishing, governance and consumer previews using realistic fixtures. The original working HTTP datasource and sample Grafana dashboard remain available separately.

See the [prototype guide](docs/prototype/README.md) for the navigation map, six walkthroughs, screenshots and the boundary between native Grafana behavior and simulations.

## Run locally

Install [Mise](https://mise.jdx.dev/getting-started.html) and Docker with Compose v2. Then run:

```sh
mise trust
mise install
mise run install
mise run build
mise run up
```

Open Grafana at <http://localhost:3000> and sign in as `admin` with `studio-local`. Open **Apps → Grafana Data Studio**. Start with **Overview** to choose a demo scenario. Select **Open sample dashboard** to verify the native datasource foundation. The table shows `Gateway / 42` and `Scheduler / 17` from the mock API. The dashboard's query selects `service` as its text field and `requests` as its numeric field. To try the query editor, create a table panel, select **Studio Mock API**, enter the two field names and run the query.

The default port is bound to loopback. Set `GRAFANA_PORT` to change it and `GRAFANA_PASSWORD` to override the local password on first startup. The development stack loads unsigned plugins and uses a fixed subnet (`172.29.94.0/28`). Adjust the subnet, mock address, and approved IP in `dev/grafana.ini` together if it overlaps another Docker network. Use `mise run down` to stop the stack.

## Verify

```sh
mise run test
mise exec -- pnpm exec playwright install chromium
mise run e2e
```

Playwright exercises prototype workflows, saved state, themes and the native dashboard query. Vitest and React Testing Library verify the shared services and result views. Set `GRAFANA_URL` when using a different port, or `PLAYWRIGHT_CHROMIUM_PATH` to use installed Chromium. Linux CI installs Chromium system dependencies as part of the workflow.

| Component | Version or target |
| --- | --- |
| Grafana and frontend SDK | 13.3.2 |
| Grafana Go SDK | 0.303.1 |
| Go | 1.27.4 |
| Node and pnpm | 26.14.0 and 12.26.0 |
| Backend runtime | Linux container, matching the Docker host architecture |

See the [initial architecture decision](docs/0001-foundation.md) for deployment, query limits, and PR 1 scope.
