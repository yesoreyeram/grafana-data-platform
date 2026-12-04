import React, { useState } from 'react';
import { Alert, Button, Checkbox, Field, Input, TextArea } from '@grafana/ui';
import { PageProps } from './context';
import { Consumer, Execution, Failure, Product, ProductSource, Role, Row, consumers } from './model';
import { newId, productSources } from './services';
import {
  Code,
  FailurePicker,
  Feedback,
  Panel,
  Result,
  Rows,
  SelectField,
  Status,
  TraceView,
  download,
  useAction,
  useStudioStyles,
} from './ui';

const suites = [
  'Connector validation',
  'Input contract',
  'Output contract',
  'Response mapping',
  'API schema change',
  'Expired credentials',
  'Rate limiting',
  'Timeout',
  'Pagination failure',
  'Malformed response',
  'Regression checks',
  'Recorded response replay',
] as const;
const mappedFailures: Partial<Record<(typeof suites)[number], Failure>> = {
  'API schema change': 'API schema change',
  'Expired credentials': 'Expired credentials',
  'Rate limiting': 'Rate limiting',
  Timeout: 'Timeout',
  'Pagination failure': 'Pagination failure',
  'Malformed response': 'Malformed response',
};
const roles: Role[] = ['Viewer', 'Author', 'Publisher'];

export function TestsPage({ state, services, go }: PageProps) {
  const styles = useStudioStyles();
  const action = useAction();
  const [connector, setConnector] = useState(
    state.connectors.find((item) => item.id === 'orders')?.id ?? state.connectors[0]?.id ?? ''
  );
  const [suite, setSuite] = useState<(typeof suites)[number]>(
    state.scenario === 'maintenance' ? 'API schema change' : 'Connector validation'
  );
  const [failure, setFailure] = useState<Failure>(
    state.scenario === 'maintenance' ? 'API schema change' : 'None'
  );
  const [recording, setRecording] = useState('');
  const [results, setResults] = useState<Execution[]>([]);
  const recordings = state.executions.filter((execution) => execution.rows.length > 0);
  return (
    <div className={styles.two}>
      <Panel title="Test configuration">
        <SelectField
          label="Connector under test"
          value={connector}
          placeholder="Choose a connector"
          options={state.connectors.map((item) => ({ value: item.id, label: item.name }))}
          onChange={setConnector}
        />
        <SelectField
          label="Test suite"
          value={suite}
          options={[...suites]}
          onChange={(next) => {
            setSuite(next);
            setFailure(mappedFailures[next] ?? 'None');
          }}
        />
        <FailurePicker failure={failure} setFailure={setFailure} />
        {suite === 'Recorded response replay' && (
          <SelectField
            label="Recorded response"
            value={recording}
            placeholder="Choose a recording"
            options={recordings.map((item) => ({ value: item.id, label: `${item.name} · ${item.id}` }))}
            onChange={setRecording}
          />
        )}
        <div className={styles.row}>
          <Button
            disabled={action.busy || !connector || (suite === 'Recorded response replay' && !recording)}
            onClick={async () => {
              const execution = await action.run(() =>
                services.tests.run(
                  suite,
                  connector,
                  failure,
                  recordings.find((item) => item.id === recording)
                )
              );
              if (execution) {
                setResults([execution, ...results]);
              }
            }}
          >
            Run test
          </Button>
          <Button variant="secondary" onClick={() => go('Connectors', connector)}>
            Edit connector mapping
          </Button>
        </div>
        {state.scenario === 'maintenance' && (
          <p>
            Run the schema-change case, update the connector mapping from <code>status</code> to{' '}
            <code>state</code>, save it and rerun this test before publishing.
          </p>
        )}
        <Feedback action={action} />
      </Panel>
      <div className={styles.stack}>
        <Panel title="Test results">
          {!results.length && <p>Run a test to inspect its pass or fail result and trace.</p>}
          {results.map((execution) => (
            <div className={styles.row} key={execution.id}>
              <Status value={execution.outcome === 'Success' ? 'Success' : execution.outcome} />
              <span>{execution.name}</span>
              <Button size="sm" variant="secondary" onClick={() => go('Execution Inspector', execution.id)}>
                Inspect
              </Button>
            </div>
          ))}
        </Panel>
        {results[0] && (
          <Panel title="Latest result">
            <TraceView execution={results[0]} />
            <Result rows={results[0].rows} />
          </Panel>
        )}
      </div>
    </div>
  );
}

const sources: ProductSource[] = ['Connector', 'Query', 'Function', 'Pipeline'];
export function PublishingPage({ state, services, focus, go }: PageProps) {
  const styles = useStudioStyles();
  const action = useAction();
  const [from, sourceId] = focus?.split(':') ?? [];
  const initialSource = sources.find((item) => item === from) ?? 'Query';
  const [source, setSource] = useState<ProductSource>(initialSource);
  const [selected, setSelected] = useState(sourceId ?? '');
  const [name, setName] = useState(
    () => productSources(state, initialSource).find((item) => item.id === sourceId)?.name ?? ''
  );
  const [step, setStep] = useState(0);
  const [access, setAccess] = useState<Role>('Viewer');
  const [targets, setTargets] = useState<Consumer[]>(['Dashboards', 'Explore']);
  const [selectedCapabilities, setSelectedCapabilities] = useState<string[]>([]);
  const [approval, setApproval] = useState(false);
  const [publishVersion, setPublishVersion] = useState('New product');
  const [error, setError] = useState('');
  const assets = productSources(state, source);
  const item = assets.find((entry) => entry.id === selected);
  const eligible =
    source === 'Connector'
      ? (state.connectors
          .find((c) => c.id === selected)
          ?.operations.filter((c) => c.enabled && c.kind !== 'Action' && c.kind !== 'Event') ?? [])
      : [];
  const next = () => {
    if (!item || !name.trim()) {
      setError('Choose a source and enter a product name.');
      return;
    }
    if (step === 1 && !targets.length) {
      setError('Select at least one consumer.');
      return;
    }
    setError('');
    setStep(step + 1);
  };
  async function publish() {
    const product = await action.run(async () => {
      let rows: Row[] = [];
      let capabilities: string[] = [];
      if (source === 'Connector') {
        const included = eligible.filter(
          (capability) => !selectedCapabilities.length || selectedCapabilities.includes(capability.id)
        );
        rows = included.flatMap((capability) => capability.records);
        capabilities = included.map((capability) => capability.id);
      } else if (source === 'Query') {
        const query = state.queries.find((entry) => entry.id === selected);
        if (query) {
          rows = (await services.queries.run(query)).rows;
          capabilities = [query.capabilityId];
        }
      } else if (source === 'Pipeline') {
        const pipeline = state.pipelines.find((entry) => entry.id === selected);
        if (pipeline) {
          const execution = await services.pipelines.run(pipeline);
          if (execution.outcome === 'Failed') {
            throw new Error(execution.error ?? 'Pipeline validation failed.');
          }
          rows = execution.rows;
          capabilities = pipeline.nodes.map((node) => node.id);
        }
      } else {
        const fn = state.functions.find((entry) => entry.id === selected);
        if (fn) {
          rows = [await services.functions.invoke(fn, fn.sample)];
          capabilities = [fn.id];
        }
      }
      const existing = state.products.find((p) => p.id === publishVersion);
      return services.publishing.publish(
        {
          id: existing?.id ?? newId(name),
          name,
          source,
          sourceId: selected,
          version: 0,
          history: [],
          capabilities,
          rows,
          consumers: targets,
          access,
          status: 'Published',
        },
        approval
      );
    }, 'Product published');
    if (product) {
      setStep(0);
      setSelected('');
      setName('');
      setPublishVersion('New product');
    }
  }

  return (
    <div className={styles.two}>
      <div className={styles.stack}>
        <Panel
          title={
            ['Choose data product', 'Access and consumers', 'Validate and publish'][step] ?? 'Publication'
          }
        >
          {step === 0 && (
            <>
              <SelectField
                label="Product source"
                value={source}
                options={sources}
                onChange={(value) => {
                  setSource(value);
                  setSelected('');
                  setSelectedCapabilities([]);
                }}
              />
              <SelectField
                label="Source asset"
                value={selected}
                placeholder="Choose a saved asset"
                options={assets.map((entry) => ({ value: entry.id, label: entry.name }))}
                onChange={(id) => {
                  setSelected(id);
                  setName(assets.find((entry) => entry.id === id)?.name ?? '');
                  setSelectedCapabilities([]);
                }}
              />
              <Field label="Product name" htmlFor="product-name">
                <Input
                  id="product-name"
                  value={name}
                  onChange={(event) => setName(event.currentTarget.value)}
                />
              </Field>
              <SelectField
                label="Version selection"
                value={publishVersion}
                options={[
                  'New product',
                  ...state.products.map((p) => ({ value: p.id, label: `Next version of ${p.name}` })),
                ]}
                onChange={setPublishVersion}
              />
              {!assets.length && <p>Save a {source.toLowerCase()} before publishing it.</p>}
              {eligible.map((capability) => (
                <Checkbox
                  key={capability.id}
                  label={`Include ${capability.name}`}
                  value={!selectedCapabilities.length || selectedCapabilities.includes(capability.id)}
                  onChange={(event) => {
                    const current = selectedCapabilities.length
                      ? selectedCapabilities
                      : eligible.map((op) => op.id);
                    const next = event.currentTarget.checked
                      ? [...current, capability.id]
                      : current.filter((id) => id !== capability.id);
                    if (next.length) {
                      setSelectedCapabilities(next);
                    }
                  }}
                />
              ))}
            </>
          )}
          {step === 1 && (
            <>
              <SelectField<Role>
                label="Minimum simulated role"
                value={access}
                options={roles}
                onChange={setAccess}
              />
              <fieldset>
                <legend>Consumer interfaces</legend>
                {consumers.map((consumer) => (
                  <Checkbox
                    key={consumer}
                    label={consumer}
                    value={targets.includes(consumer)}
                    onChange={(event) =>
                      setTargets(
                        event.currentTarget.checked
                          ? [...targets, consumer]
                          : targets.filter((item) => item !== consumer)
                      )
                    }
                  />
                ))}
              </fieldset>
            </>
          )}
          {step === 2 && (
            <>
              <Rows
                rows={[
                  { check: 'Source exists', status: item ? 'Passed' : 'Failed' },
                  { check: 'Consumer compatibility', status: targets.length ? 'Simulated' : 'Failed' },
                  { check: 'Access policy', status: access },
                  { check: 'Approval', status: state.governance.approvals ? 'Required' : 'Optional' },
                ]}
              />
              <Checkbox
                label="Record simulated approval"
                value={approval}
                onChange={(event) => setApproval(event.currentTarget.checked)}
              />
              <p>
                Consumer configurations are previewed in this workspace. Publishing changes only the local
                prototype.
              </p>
            </>
          )}
          {error && <Alert title={error} severity="error" />}
          <div className={styles.row}>
            {step > 0 && (
              <Button variant="secondary" onClick={() => setStep(step - 1)}>
                Back
              </Button>
            )}
            {step < 2 ? (
              <Button onClick={next}>Continue publication</Button>
            ) : (
              <Button disabled={action.busy} onClick={publish}>
                Publish product
              </Button>
            )}
          </div>
        </Panel>
        <Feedback action={action} />
      </div>
      <div className={styles.stack}>
        {state.products.map((product) => (
          <Panel key={product.id} title={product.name}>
            <div className={styles.row}>
              <Status value={product.status} />
              <span>
                v{product.version} · {product.source} · {product.consumers.length} interfaces
              </span>
            </div>
            <p>Version history · {product.history.map((version) => `v${version}`).join(', ')}</p>
            <div className={styles.row}>
              <Button size="sm" onClick={() => go('Consumer Playground', product.id)}>
                Consume
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const { rows: _rows, snapshots: _snapshots, ...manifest } = product;
                  download(`${product.id}.json`, manifest);
                }}
              >
                Export manifest
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={product.history.every((version) => version >= product.version) || action.busy}
                onClick={() =>
                  action.run(() => services.publishing.rollback(product.id), 'Product rolled back')
                }
              >
                Rollback version
              </Button>
            </div>
          </Panel>
        ))}
        {!state.products.length && (
          <Panel title="No published products">
            <p>Publish a saved asset to make it available to simulated consumers.</p>
          </Panel>
        )}
      </div>
    </div>
  );
}

function toolSchema(product?: Product) {
  const keys = Object.keys(product?.rows[0] ?? {});
  return {
    type: 'object',
    properties: Object.fromEntries(keys.map((key) => [key, { type: typeof product?.rows[0]?.[key] }])),
    additionalProperties: false,
  };
}

export function AgentPage({ state, services, focus, go }: PageProps) {
  const styles = useStudioStyles();
  const action = useAction();
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState(focus ?? state.products[0]?.id ?? '');
  const [role, setRole] = useState<Role>('Viewer');
  const [failure, setFailure] = useState<Failure>('None');
  const [payload, setPayload] = useState('{}');
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState<Array<{ prompt: string; response: string }>>([]);
  const [execution, setExecution] = useState<Execution>();
  const product = state.products.find((item) => item.id === selection);
  const schema = toolSchema(product);
  async function send() {
    const result = await action.run(async () => {
      const input: unknown = JSON.parse(payload);
      if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Object.entries(input).some(
          ([key, value]) => !(key in schema.properties) || typeof value !== schema.properties[key]?.type
        )
      ) {
        throw new Error('Enter a JSON object that matches the tool input schema.');
      }
      return services.publishing.invoke(selection, input as Row, role, failure);
    });
    if (result) {
      setMessages((items) => [
        ...items,
        {
          prompt: prompt.trim() || `Invoke ${product?.name}`,
          response: result.error ?? `${product?.name} returned ${result.rows.length} matching rows.`,
        },
      ]);
      setExecution(result);
      setPrompt('');
    }
  }
  return (
    <div className={styles.two}>
      <div className={styles.stack}>
        <Panel title="Published tools">
          <Field label="Search tools" htmlFor="tools-search">
            <Input
              id="tools-search"
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
            />
          </Field>
          {state.products
            .filter((item) => `${item.name} ${item.source}`.toLowerCase().includes(search.toLowerCase()))
            .map((item) => (
              <div className={styles.row} key={item.id}>
                <Button
                  size="sm"
                  variant={item.id === selection ? 'primary' : 'secondary'}
                  onClick={() => {
                    setSelection(item.id);
                    setPayload('{}');
                    setExecution(undefined);
                  }}
                >
                  {item.name}
                </Button>
                <span>{item.source} product</span>
              </div>
            ))}
          {!product && <Button onClick={() => go('Publishing Studio')}>Publish a tool</Button>}
        </Panel>
        {product && (
          <Panel title="Generated MCP tool schema">
            <Code
              value={{
                name: product.id,
                description: `Query published data product ${product.name}.`,
                inputSchema: schema,
              }}
            />
            <Button
              variant="secondary"
              onClick={() =>
                download(`${product.id}-mcp.json`, {
                  name: product.id,
                  description: product.name,
                  inputSchema: schema,
                })
              }
            >
              Export MCP tool
            </Button>
          </Panel>
        )}
      </div>
      <div className={styles.stack}>
        <Panel title="Simulated conversation">
          <SelectField<Role> label="Act as role" value={role} options={roles} onChange={setRole} />
          <FailurePicker failure={failure} setFailure={setFailure} />
          <Field label="Message" htmlFor="agent-message">
            <Input
              id="agent-message"
              placeholder="Show failed orders"
              value={prompt}
              onChange={(event) => setPrompt(event.currentTarget.value)}
            />
          </Field>
          <Field label="Invocation JSON" htmlFor="agent-input">
            <TextArea
              id="agent-input"
              rows={4}
              value={payload}
              onChange={(event) => setPayload(event.currentTarget.value)}
            />
          </Field>
          <Button disabled={action.busy || !product} onClick={send}>
            Invoke tool
          </Button>
          {messages.map((item, index) => (
            <div key={index}>
              <p>
                <strong>You</strong> · {item.prompt}
              </p>
              <p>
                <strong>Demo agent</strong> · {item.response}
              </p>
            </div>
          ))}
        </Panel>
        {execution && (
          <Panel title="Structured response">
            <TraceView execution={execution} />
            <Code value={execution.rows} />
            <Button variant="secondary" onClick={() => go('Execution Inspector', execution.id)}>
              Inspect tool trace
            </Button>
          </Panel>
        )}
        <Feedback action={action} />
      </div>
    </div>
  );
}

export function ExecutionPage({ state, services, focus, go }: PageProps) {
  const styles = useStudioStyles();
  const action = useAction();
  const [search, setSearch] = useState('');
  const [outcome, setOutcome] = useState('All outcomes');
  const [selected, setSelected] = useState(focus ?? state.executions[0]?.id ?? '');
  const [step, setStep] = useState('');
  const [failure, setFailure] = useState<Failure>('None');
  const list = services.executions
    .list()
    .filter(
      (item) =>
        (outcome === 'All outcomes' || outcome === item.outcome) &&
        `${item.name} ${item.id} ${item.kind}`.toLowerCase().includes(search.toLowerCase())
    );
  const current = state.executions.find((item) => item.id === selected);
  return (
    <div className={styles.two}>
      <Panel title="Execution history">
        <Field label="Search executions" htmlFor="exec-search">
          <Input id="exec-search" value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
        </Field>
        <SelectField
          label="Outcome"
          value={outcome}
          options={['All outcomes', 'Success', 'Failed', 'Partial']}
          onChange={setOutcome}
        />
        {!list.length && <p>No executions match.</p>}
        {list.map((item) => (
          <div className={styles.row} key={item.id}>
            <Button
              size="sm"
              variant={selected === item.id ? 'primary' : 'secondary'}
              onClick={() => {
                setSelected(item.id);
                setStep('');
              }}
            >
              {item.name}
            </Button>
            <Status value={item.outcome} />
            <span>
              {item.kind} · {item.elapsed} ms
            </span>
          </div>
        ))}
      </Panel>
      <div className={styles.stack}>
        {current ? (
          <Panel title={current.name}>
            <TraceView execution={current} />
            <h3>Request and response metadata</h3>
            <Code
              value={{
                execution: current.id,
                origin: 'local fixture',
                parameters: current.input,
                headers: { authorization: '[redacted]' },
                requests: current.requests,
                retries: current.requests === 2 && current.error?.includes('429') ? 1 : 0,
                pages: current.kind === 'Pipeline' ? undefined : Math.max(1, current.requests),
                responseBytes: current.bytes,
              }}
            />
            {current.steps && (
              <SelectField
                label="Intermediate node"
                value={step}
                placeholder="Final output"
                options={Object.keys(current.steps)}
                onChange={setStep}
              />
            )}
            <Result rows={current.steps?.[step] ?? current.rows} />
          </Panel>
        ) : (
          <Panel title="Execution details">
            <p>Run a query, test or pipeline to inspect its trace here.</p>
          </Panel>
        )}
        <Panel title="Replay with a simulated condition">
          <FailurePicker failure={failure} setFailure={setFailure} />
          <Button
            disabled={action.busy || !state.connectors.length || !current}
            onClick={async () => {
              const connector =
                state.connectors.find((item) => item.scenario === current?.scenario) ?? state.connectors[0];
              if (!connector || !current) {
                return;
              }
              const execution = await action.run(() =>
                services.tests.run(`Replay · ${current.name}`, connector.id, failure, current)
              );
              if (execution) {
                setSelected(execution.id);
                setStep('');
              }
            }}
          >
            Replay execution
          </Button>
          <Button variant="secondary" onClick={() => go('Test Lab')}>
            Open Test Lab
          </Button>
          <Feedback action={action} />
        </Panel>
      </div>
    </div>
  );
}

export function GovernancePage({ state, services, go }: PageProps) {
  const styles = useStudioStyles();
  const action = useAction();
  const [settings, setSettings] = useState(state.governance);
  const [asset, setAsset] = useState(state.connectors[0]?.id ?? '');
  const connector = state.connectors.find((item) => item.id === asset);
  const affected = state.connections.filter((item) => item.connectorId === asset);
  return (
    <div className={styles.two}>
      <div className={styles.stack}>
        <Panel title="Simulated access and budgets">
          <Field label="Default owner" htmlFor="governance-owner">
            <Input
              id="governance-owner"
              value={settings.owner}
              onChange={(event) => setSettings({ ...settings, owner: event.currentTarget.value })}
            />
          </Field>
          <SelectField<Role>
            label="Simulated workspace role"
            value={settings.role}
            options={roles}
            onChange={(role) => setSettings({ ...settings, role })}
          />
          <Field label="Execution budget" htmlFor="governance-budget">
            <Input
              id="governance-budget"
              type="number"
              min={1}
              value={settings.budget}
              onChange={(event) => setSettings({ ...settings, budget: Number(event.currentTarget.value) })}
            />
          </Field>
          <Checkbox
            label="Restrict simulated network to fixture endpoints"
            value={settings.restricted}
            onChange={(event) => setSettings({ ...settings, restricted: event.currentTarget.checked })}
          />
          <Checkbox
            label="Require simulated publication approval"
            value={settings.approvals}
            onChange={(event) => setSettings({ ...settings, approvals: event.currentTarget.checked })}
          />
          <p>
            These settings apply to local demo interactions. Grafana roles, policies and network settings
            remain unchanged.
          </p>
          <Button
            disabled={action.busy}
            onClick={() => action.run(() => services.governance.save(settings), 'Governance settings saved')}
          >
            Save policies
          </Button>
        </Panel>
        <Feedback action={action} />
      </div>
      <div className={styles.stack}>
        <Panel title="Change impact">
          <SelectField
            label="Connector to inspect"
            value={asset}
            placeholder="Select a connector"
            options={state.connectors.map((item) => ({ value: item.id, label: item.name }))}
            onChange={setAsset}
          />
          {connector && (
            <>
              <p>
                {connector.owner} · v{connector.version} · {affected.length} connections
              </p>
              <Rows
                rows={affected.map((item) => ({
                  connection: item.name,
                  reference: item.reference,
                  version: item.version,
                  compatibility: item.version === connector.version ? 'Current' : 'Upgrade available',
                }))}
              />
              <div className={styles.row}>
                <Button
                  variant="secondary"
                  disabled={connector.status === 'Deprecated' || action.busy}
                  onClick={() =>
                    action.run(
                      () => services.connectors.save({ ...connector, status: 'Deprecated' }),
                      'Connector deprecated'
                    )
                  }
                >
                  Deprecate connector
                </Button>
                <Button variant="secondary" onClick={() => go('Data Catalog')}>
                  Review lineage
                </Button>
              </div>
            </>
          )}
        </Panel>
        <Panel title="Audit history">
          {state.governance.audit.slice(0, 10).map((entry, index) => (
            <p key={index}>{entry}</p>
          ))}
          {!state.governance.audit.length && <p>No changes recorded.</p>}
        </Panel>
      </div>
    </div>
  );
}

function consumerConfig(consumer: Consumer, product: Product) {
  switch (consumer) {
    case 'Dashboards':
      return {
        panel: 'table',
        title: product.name,
        target: { product: product.id, version: product.version },
      };
    case 'Explore':
      return { datasource: product.id, operation: product.capabilities[0], range: 'Last 24 hours' };
    case 'Alerting':
      return {
        rule: product.name,
        condition: 'rows > 0',
        evaluation: '1m',
        state: product.rows.length ? 'Firing' : 'Normal',
      };
    case 'Template variables':
      return {
        type: 'query',
        name: product.id,
        options: product.rows.slice(0, 5).map((row) => Object.values(row)[0]),
      };
    case 'Grafana Assistant':
      return { message: `What does ${product.name} show?`, available: product.capabilities };
    case 'MCP':
      return { name: product.id, inputSchema: toolSchema(product) };
    case 'REST API':
      return { method: 'GET', path: `/demo/products/${product.id}`, version: product.version };
    case 'Workflows':
      return { step: 'read-product', input: { product: product.id }, next: 'inspect-result' };
  }
}

export function ConsumerPage({ state, services, focus, go }: PageProps) {
  const styles = useStudioStyles();
  const action = useAction();
  const [productId, setProductId] = useState(focus ?? state.products[0]?.id ?? '');
  const [consumer, setConsumer] = useState<Consumer>(
    state.products.find((item) => item.id === productId)?.consumers[0] ?? 'Dashboards'
  );
  const [execution, setExecution] = useState<Execution>();
  const product = state.products.find((item) => item.id === productId);
  const available = product?.consumers ?? [];
  return (
    <div className={styles.two}>
      <Panel title="Consumer configuration">
        <SelectField
          label="Published product"
          value={productId}
          placeholder="Choose a product"
          options={state.products.map((item) => ({ value: item.id, label: item.name }))}
          onChange={(id) => {
            setProductId(id);
            setConsumer(state.products.find((item) => item.id === id)?.consumers[0] ?? 'Dashboards');
            setExecution(undefined);
          }}
        />
        <SelectField
          label="Consumer interface"
          value={consumer}
          options={available}
          onChange={(value) => {
            setConsumer(value);
            setExecution(undefined);
          }}
        />
        {product && (
          <>
            <p>
              <Status value="Simulated" /> This preview uses the same versioned product and local fixture
              across interfaces.
            </p>
            <Code value={consumerConfig(consumer, product)} />
            <div className={styles.row}>
              <Button
                disabled={action.busy}
                onClick={async () => {
                  const run = await action.run(() =>
                    services.publishing.invoke(product.id, {}, state.governance.role, 'None')
                  );
                  if (run) {
                    setExecution(run);
                  }
                }}
              >
                Run consumer preview
              </Button>
              {(consumer === 'MCP' || consumer === 'Grafana Assistant') && (
                <Button variant="secondary" onClick={() => go('Agent Playground', product.id)}>
                  Open agent playground
                </Button>
              )}
            </div>
          </>
        )}
        {!product && <Button onClick={() => go('Publishing Studio')}>Publish a product</Button>}
        <Feedback action={action} />
      </Panel>
      <Panel title="Consumer output">
        {execution ? (
          <>
            <TraceView execution={execution} />
            <Result rows={execution.rows} />
            <Button variant="secondary" onClick={() => go('Execution Inspector', execution.id)}>
              View consumer trace
            </Button>
          </>
        ) : (
          <p>Run the preview to see the product response and execution trace.</p>
        )}
      </Panel>
    </div>
  );
}
