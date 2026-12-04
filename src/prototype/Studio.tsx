import React, { ComponentType, useEffect, useState, useSyncExternalStore } from 'react';
import { config } from '@grafana/runtime';
import { Badge, Button, LinkButton, Modal } from '@grafana/ui';
import { CapabilitiesPage, ConnectionsPage, ConnectorsPage } from './Connectors';
import { FunctionsPage, PipelinePage, SemanticPage } from './Composition';
import { PageProps } from './context';
import {
  AgentPage,
  ConsumerPage,
  ExecutionPage,
  GovernancePage,
  PublishingPage,
  TestsPage,
} from './Operations';
import { CatalogPage, QueryPage } from './QueryCatalog';
import { scenarios } from './model';
import { createServices } from './services';
import { Panel, SelectField, Status, download, useStudioStyles } from './ui';

const groups = [
  {
    name: 'Workspace',
    modules: ['Overview', 'Connectors', 'Connections', 'Capability Explorer', 'Data Catalog'],
  },
  { name: 'Build', modules: ['Query Studio', 'Pipeline Studio', 'Function Studio', 'Semantic Studio'] },
  {
    name: 'Validate & share',
    modules: ['Test Lab', 'Publishing Studio', 'Consumer Playground', 'Agent Playground'],
  },
  { name: 'Operate', modules: ['Execution Inspector', 'Governance Studio', 'Settings'] },
];

const descriptions: Record<string, string> = {
  Overview: 'Build a connector, query its data, and publish a reusable product.',
  Connectors: 'Discover and maintain reusable integration definitions.',
  Connections: 'Connect saved definitions to simulated organization environments.',
  'Capability Explorer': 'Inspect and group the operations exposed by your connectors.',
  'Data Catalog': 'Find assets and inspect how they relate to upstream sources and consumers.',
  'Query Studio': 'Set parameters for an operation and inspect the resulting fixture data.',
  'Pipeline Studio': 'Connect sources and transformations, then inspect intermediate results.',
  'Function Studio': 'Define, test and version typed calculations.',
  'Semantic Studio': 'Map equivalent fields to canonical entities.',
  'Test Lab': 'Reproduce failures, inspect regressions and validate mapping changes.',
  'Publishing Studio': 'Version reusable products and select their simulated consumers.',
  'Consumer Playground': 'Preview the same published product through different interfaces.',
  'Agent Playground': 'Discover schemas and invoke published capabilities with a deterministic agent.',
  'Execution Inspector': 'Inspect durations, response metadata, intermediate rows and failures.',
  'Governance Studio': 'Explore policy, approval and ownership decisions in simulation.',
  Settings: 'Manage your local demo workspace and its saved data.',
};

interface Route {
  page: string;
  focus?: string;
}
function readRoute(): Route {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const page = params.get('studio') ?? 'Overview';
  return { page: page in pages ? page : 'Overview', focus: params.get('focus') ?? undefined };
}

export function Studio() {
  const styles = useStudioStyles();
  const [services] = useState(() => {
    try {
      return createServices(window.localStorage);
    } catch {
      return createServices();
    }
  });
  const state = useSyncExternalStore(services.subscribe, services.state, services.state);
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const update = () => setRoute(readRoute());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  function go(page: string, focus?: string) {
    const next = new URLSearchParams({ studio: page });
    if (focus) {
      next.set('focus', focus);
    }
    window.location.hash = next.toString();
    setRoute({ page, focus });
    window.scrollTo({ top: 0 });
  }
  const Page = pages[route.page] ?? OverviewPage;
  const group = groups.find((item) => item.modules.includes(route.page));
  return (
    <div className={styles.root}>
      <header className={styles.top}>
        <div>
          <h1 className={styles.title}>Grafana Data Studio</h1>
          <div className={styles.muted}>Connector design and data product workspace</div>
        </div>
        <div className={styles.row}>
          <Badge text="Simulation" color="blue" />
          <LinkButton href={config.appSubUrl + '/d/studio-demo/data-studio-demo'} variant="secondary">
            Open sample dashboard
          </LinkButton>
        </div>
      </header>
      <div className={styles.shell}>
        <nav aria-label="Data Studio modules" className={styles.nav}>
          {groups.map(({ name, modules }) => (
            <div key={name} className={styles.navGroup}>
              <div className={styles.navTitle}>{name}</div>
              {modules.map((page) => (
                <button
                  type="button"
                  key={page}
                  className={styles.navButton}
                  aria-current={page === route.page ? 'page' : undefined}
                  onClick={() => go(page)}
                >
                  {page}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <section className={styles.content} aria-label={route.page}>
          <div className={styles.crumb}>
            {group?.name} / {route.page}
          </div>
          <header className={styles.hero}>
            <h2>{route.page}</h2>
            <p>{descriptions[route.page]}</p>
            {route.page === 'Overview' && (
              <div className={styles.row}>
                <Button icon="plus" onClick={() => go('Connectors', 'new')}>
                  Build a connector
                </Button>
                <Button variant="secondary" onClick={() => go('Query Studio', 'failed-orders')}>
                  Explore failed orders
                </Button>
              </div>
            )}
          </header>
          <Page
            key={`${route.page}/${route.focus ?? ''}`}
            state={state}
            services={services}
            go={go}
            focus={route.focus}
          />
        </section>
      </div>
    </div>
  );
}

function OverviewPage({ state, services, go }: PageProps) {
  const styles = useStudioStyles();
  const [walkthrough, setWalkthrough] = useState<number>();
  const steps = [
    {
      name: 'Discover a connector',
      text: 'Choose a source template or provide an OpenAPI document. Review the candidate operations before selecting any.',
      page: 'Connectors',
      focus: 'new',
    },
    {
      name: 'Connect an environment',
      text: 'Choose a connector and save a connection using a synthetic credential reference.',
      page: 'Connections',
    },
    {
      name: 'Run a typed query',
      text: 'Select a capability, filter the fixture data and save the query for reuse.',
      page: 'Query Studio',
    },
    {
      name: 'Publish and consume',
      text: 'Select an asset, configure the simulated consumers and preview the same product in another interface.',
      page: 'Publishing Studio',
    },
  ];
  const current = walkthrough === undefined ? undefined : steps[walkthrough];
  return (
    <div className={styles.stack}>
      {!state.connectors.length ? (
        <Panel title="Set up your first workspace">
          <p>
            Start with a connector, or load a workspace that already contains connectors, pipelines and a
            published product.
          </p>
          <div className={styles.row}>
            <Button onClick={() => go('Connectors', 'new')}>Start from scratch</Button>
            <Button variant="secondary" onClick={() => services.reset()}>
              Load enterprise demo
            </Button>
          </div>
        </Panel>
      ) : (
        <div className={styles.tiles}>
          {[
            {
              name: 'Connectors',
              value: state.connectors.length,
              detail: `${state.connectors.filter((item) => item.status === 'Published').length} published`,
              page: 'Connectors',
            },
            {
              name: 'Connections',
              value: state.connections.length,
              detail: `${state.connections.filter((item) => item.status === 'Healthy').length} healthy`,
              page: 'Connections',
            },
            {
              name: 'Published capabilities',
              value: state.connectors
                .filter((item) => item.status === 'Published')
                .reduce((count, item) => count + item.operations.filter((op) => op.enabled).length, 0),
              detail: `${state.products.length} data products`,
              page: 'Publishing Studio',
            },
            {
              name: 'Recent executions',
              value: state.executions.length,
              detail: `${state.executions.filter((item) => item.outcome === 'Failed').length} failed`,
              page: 'Execution Inspector',
            },
          ].map((metric) => (
            <Panel key={metric.name} title={metric.name}>
              <span className={styles.metric}>{metric.value}</span>
              <p>{metric.detail}</p>
              <Button size="sm" variant="secondary" onClick={() => go(metric.page)}>
                View {metric.name.toLowerCase()}
              </Button>
            </Panel>
          ))}
        </div>
      )}
      <Panel title="Guided walkthrough">
        <p>
          Follow connector discovery, testing, publication and consumption using the same local workspace.
        </p>
        <Button variant="secondary" onClick={() => setWalkthrough(0)}>
          Start walkthrough
        </Button>
      </Panel>
      <div className={styles.two}>
        <Panel title="Recent executions">
          {state.executions.slice(0, 4).map((execution) => (
            <div key={execution.id} className={styles.row}>
              <Button size="sm" variant="secondary" onClick={() => go('Execution Inspector', execution.id)}>
                {execution.name}
              </Button>
              <Status value={execution.outcome} />
              <span>{execution.elapsed} ms</span>
            </div>
          ))}
          {!state.executions.length && <p>Executions appear after the first simulated run.</p>}
        </Panel>
        <Panel title="Recent activity">
          {state.governance.audit.slice(0, 4).map((message, index) => (
            <p key={index}>{message}</p>
          ))}
          {!state.governance.audit.length && <p>Workspace changes appear here.</p>}
        </Panel>
      </div>
      <div className={styles.tiles}>
        {scenarios.map((scenario) => (
          <Panel title={scenario.name} key={scenario.id}>
            <p>{scenario.description}</p>
            <Button
              variant="secondary"
              onClick={() => {
                if (!state.connectors.length) {
                  services.reset();
                }
                services.selectScenario(scenario.id);
                go(scenario.destination, scenario.id === 'orders' ? 'new' : undefined);
              }}
            >
              Open scenario
            </Button>
          </Panel>
        ))}
      </div>
      <Modal
        isOpen={!!current}
        title={current?.name ?? 'Guided walkthrough'}
        onDismiss={() => setWalkthrough(undefined)}
      >
        {current && <p>{current.text}</p>}
        <Modal.ButtonRow>
          <Button
            variant="secondary"
            disabled={walkthrough === 0}
            onClick={() => setWalkthrough((walkthrough ?? 1) - 1)}
          >
            Previous
          </Button>
          <Button
            variant="secondary"
            disabled={walkthrough === steps.length - 1}
            onClick={() => setWalkthrough((walkthrough ?? 0) + 1)}
          >
            Next
          </Button>
          <Button
            onClick={() => {
              if (current) {
                go(current.page, current.focus);
              }
              setWalkthrough(undefined);
            }}
          >
            Open step
          </Button>
        </Modal.ButtonRow>
      </Modal>
    </div>
  );
}

function SettingsPage({ state, services, go }: PageProps) {
  const styles = useStudioStyles();
  const [confirm, setConfirm] = useState<'demo' | 'empty'>();
  return (
    <div className={styles.two}>
      <Panel title="Local workspace">
        <p>
          Prototype data belongs to this browser and persists across reloads. Use a fresh dataset to replay a
          scenario from the beginning.
        </p>
        <SelectField
          label="Active scenario"
          value={state.scenario}
          options={scenarios.map((item) => ({ value: item.id, label: item.name }))}
          onChange={(scenario) => services.selectScenario(scenario)}
        />
        <div className={styles.row}>
          <Button variant="secondary" onClick={() => download('data-studio-demo.json', state)}>
            Export workspace
          </Button>
          <Button variant="secondary" onClick={() => setConfirm('demo')}>
            Reset demo data
          </Button>
          <Button variant="destructive" onClick={() => setConfirm('empty')}>
            Start empty
          </Button>
        </div>
      </Panel>
      <Panel title="Integration modes">
        <p>
          Connectors, publishing, consumer previews, agent calls and governance use local deterministic
          services. The separately provisioned sample dashboard uses the working PR 1 Grafana datasource and
          local mock API.
        </p>
        <LinkButton href={config.appSubUrl + '/d/studio-demo/data-studio-demo'} variant="secondary">
          Open native sample dashboard
        </LinkButton>
      </Panel>
      <Modal
        isOpen={!!confirm}
        title={
          confirm === 'empty'
            ? 'Clear the local prototype workspace?'
            : 'Reset the local prototype workspace?'
        }
        onDismiss={() => setConfirm(undefined)}
      >
        <p>
          This replaces the prototype data saved in this browser. Grafana datasources and dashboards are
          outside this workspace.
        </p>
        <Modal.ButtonRow>
          <Button variant="secondary" onClick={() => setConfirm(undefined)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              services.reset(confirm === 'empty');
              setConfirm(undefined);
              go('Overview');
            }}
          >
            Confirm reset
          </Button>
        </Modal.ButtonRow>
      </Modal>
    </div>
  );
}

const pages: Record<string, ComponentType<PageProps>> = {
  Overview: OverviewPage,
  Connectors: ConnectorsPage,
  Connections: ConnectionsPage,
  'Capability Explorer': CapabilitiesPage,
  'Data Catalog': CatalogPage,
  'Query Studio': QueryPage,
  'Pipeline Studio': PipelinePage,
  'Function Studio': FunctionsPage,
  'Semantic Studio': SemanticPage,
  'Test Lab': TestsPage,
  'Publishing Studio': PublishingPage,
  'Consumer Playground': ConsumerPage,
  'Agent Playground': AgentPage,
  'Execution Inspector': ExecutionPage,
  'Governance Studio': GovernancePage,
  Settings: SettingsPage,
};
