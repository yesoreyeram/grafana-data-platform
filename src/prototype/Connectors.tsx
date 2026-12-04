import React, { useState } from 'react';
import { Alert, Button, Checkbox, Field, Input, TextArea } from '@grafana/ui';
import { parse, stringify } from 'yaml';
import { PageProps } from './context';
import { Capability, Connection, Connector, Parameter, ScenarioId, scenarios } from './model';
import { creationMethods, newId, validateConnector } from './services';
import {
  Code,
  Feedback,
  Panel,
  Result,
  SelectField,
  Status,
  download,
  useAction,
  useStudioStyles,
} from './ui';

const phases = [
  'Source',
  'Endpoint & authentication',
  'Capability discovery',
  'Parameters & mapping',
  'Preview',
  'Validate & publish',
];
const authOptions: Connector['auth'][] = ['None', 'Bearer reference', 'API key reference', 'OAuth reference'];
const connectorScenarios = scenarios.filter((scenario) => !['agents', 'maintenance'].includes(scenario.id));

function newConnector(scenario: ScenarioId): Connector {
  return {
    id: newId('connector'),
    name: '',
    endpoint: 'https://api.example.test',
    auth: 'Bearer reference',
    owner: 'Platform Engineering',
    description: '',
    tags: [],
    scenario,
    status: 'Draft',
    version: 0,
    operations: [],
    mapping: 'status',
  };
}

function Wizard({ initial, services, state, go, close }: PageProps & { initial: Connector; close(): void }) {
  const styles = useStudioStyles();
  const action = useAction();
  const [draft, setDraft] = useState(initial);
  const editing = initial.operations.length > 0;
  const [step, setStep] = useState(editing ? 3 : 0);
  const [method, setMethod] = useState('Template');
  const [source, setSource] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [mode, setMode] = useState<'YAML' | 'JSON'>('YAML');
  const [document, setDocument] = useState('');
  const [error, setError] = useState('');
  const [approval, setApproval] = useState(false);
  const patch = (fields: Partial<Connector>) => setDraft((value) => ({ ...value, ...fields }));
  const operations = draft.operations.filter((op) => op.enabled);
  const preview = operations.find((op) => op.records.length)?.records ?? [];

  const updateOperation = (id: string, fields: Partial<Capability>) =>
    patch({
      operations: draft.operations.map((op) => (op.id === id ? { ...op, ...fields } : op)),
    });
  const updateParameter = (op: Capability, name: string, fields: Partial<Parameter>) =>
    updateOperation(op.id, {
      parameters: op.parameters.map((p) => (p.name === name ? { ...p, ...fields } : p)),
    });

  function documentFor(format: 'YAML' | 'JSON') {
    return format === 'YAML' ? stringify(draft) : JSON.stringify(draft, null, 2);
  }
  function applyDocument() {
    try {
      const value: unknown = mode === 'YAML' ? parse(document, { maxAliasCount: 0 }) : JSON.parse(document);
      if (!validateConnector(value)) {
        throw new Error('This document must contain a valid connector and operations.');
      }
      const validated = { ...value, id: draft.id };
      setDraft(validated);
      setError('');
      setAdvanced(false);
      setStep(3);
    } catch (problem) {
      setError((problem as Error).message);
    }
  }
  async function next() {
    setError('');
    if (step === 1) {
      if (!draft.name.trim() || !/^https?:\/\/[^\s]+$/.test(draft.endpoint)) {
        setError('Enter a connector name and an HTTP or HTTPS demo endpoint.');
        return;
      }
      const found = await action.run(() => services.discovery.discover(draft.scenario, method, source));
      if (!found) {
        return;
      }
      if (!found.length) {
        setError('No operations were found. Check the specification or choose a template.');
        return;
      }
      patch({ operations: found, mapping: found[0]?.fields[0] ?? '' });
    }
    if (step === 2 && !operations.length) {
      setError('Select at least one supported operation.');
      return;
    }
    if (
      step === 3 &&
      (!draft.mapping.trim() || operations.some((op) => !op.name.trim() || !op.fields.length))
    ) {
      setError('Give each selected operation a name and output fields, and enter a response mapping.');
      return;
    }
    setStep(step + 1);
  }

  async function save(publish: boolean) {
    const saved = await action.run(async () => {
      const connector = await services.connectors.save(draft);
      return publish ? services.connectors.publish(connector.id, approval) : connector;
    });
    if (saved) {
      if (publish) {
        go('Connections', saved.id);
      } else {
        close();
      }
    }
  }

  return (
    <div className={styles.stack}>
      <div className={styles.row}>
        <Button variant="secondary" icon="arrow-left" onClick={close}>
          All connectors
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setAdvanced(!advanced);
            setDocument(documentFor(mode));
            setError('');
          }}
        >
          {advanced ? 'Simple editor' : 'Advanced editor'}
        </Button>
      </div>
      {advanced ? (
        <Panel title="Declarative connector">
          <SelectField
            label="Document format"
            value={mode}
            options={['YAML', 'JSON']}
            onChange={(value) => {
              setMode(value);
              setDocument(documentFor(value));
            }}
          />
          <Field label="Connector document" htmlFor="connector-document">
            <TextArea
              id="connector-document"
              rows={18}
              value={document}
              onChange={(event) => setDocument(event.currentTarget.value)}
            />
          </Field>
          <Button onClick={applyDocument}>Apply definition</Button>
        </Panel>
      ) : (
        <>
          <div className={styles.row} role="list" aria-label="Connector steps">
            {phases.map((phase, index) => (
              <span role="listitem" key={phase} aria-current={step === index ? 'step' : undefined}>
                <Status value={step === index ? `${index + 1} · ${phase}` : phase} />
              </span>
            ))}
          </div>
          <Panel title={phases[step] ?? 'Connector'}>
            {step === 0 && (
              <div className={styles.stack}>
                <SelectField
                  label="Creation method"
                  value={method}
                  options={creationMethods}
                  onChange={setMethod}
                />
                <SelectField
                  label="Scenario template"
                  value={draft.scenario}
                  options={connectorScenarios.map((item) => ({ value: item.id, label: item.name }))}
                  onChange={(scenario) => patch({ scenario })}
                />
                {!['Template', 'Manual configuration', 'GraphQL endpoint', 'MCP server'].includes(method) && (
                  <Field
                    label="Source document or description"
                    description="Optional. Use a fictional endpoint and omit credentials."
                    htmlFor="connector-source"
                  >
                    <TextArea
                      id="connector-source"
                      maxLength={100000}
                      rows={7}
                      value={source}
                      onChange={(event) => setSource(event.currentTarget.value)}
                    />
                  </Field>
                )}
                {method === 'Manual configuration' && (
                  <p>
                    Create a draft from the selected fixture, then replace its operation names, parameters and
                    output fields.
                  </p>
                )}
              </div>
            )}
            {step === 1 && (
              <div className={styles.two}>
                <Field label="Connector name" required htmlFor="connector-name">
                  <Input
                    id="connector-name"
                    value={draft.name}
                    onChange={(event) => patch({ name: event.currentTarget.value })}
                  />
                </Field>
                <Field label="Demo endpoint" htmlFor="connector-endpoint">
                  <Input
                    id="connector-endpoint"
                    value={draft.endpoint}
                    onChange={(event) => patch({ endpoint: event.currentTarget.value })}
                  />
                </Field>
                <SelectField
                  label="Authentication"
                  value={draft.auth}
                  options={authOptions}
                  onChange={(auth) => patch({ auth })}
                />
                <Field label="Owner" htmlFor="connector-owner">
                  <Input
                    id="connector-owner"
                    value={draft.owner}
                    onChange={(event) => patch({ owner: event.currentTarget.value })}
                  />
                </Field>
                <Field label="Description" htmlFor="connector-description">
                  <Input
                    id="connector-description"
                    value={draft.description}
                    onChange={(event) => patch({ description: event.currentTarget.value })}
                  />
                </Field>
                <Field label="Tags, comma separated" htmlFor="connector-tags">
                  <Input
                    id="connector-tags"
                    value={draft.tags.join(',')}
                    onChange={(event) => patch({ tags: event.currentTarget.value.split(',') })}
                  />
                </Field>
                <p>
                  Authentication uses synthetic references. Endpoints are displayed for context and are never
                  contacted.
                </p>
              </div>
            )}
            {step === 2 && (
              <div className={styles.stack}>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    patch({
                      operations: [
                        ...draft.operations,
                        {
                          id: newId('operation'),
                          name: 'Custom query',
                          kind: 'Query',
                          path: '/records',
                          enabled: true,
                          provenance: 'Declared',
                          parameters: [],
                          fields: ['id', 'status'],
                          records: [{ id: 'DEMO-1', status: 'Ready' }],
                        },
                      ],
                    })
                  }
                >
                  Add operation
                </Button>
                {draft.operations.map((op) => (
                  <div key={op.id} className={styles.row}>
                    <Checkbox
                      label={op.name}
                      value={op.enabled}
                      disabled={op.kind === 'Action' || op.kind === 'Event'}
                      onChange={(event) => updateOperation(op.id, { enabled: event.currentTarget.checked })}
                    />
                    <code>{op.path}</code>
                    <Status value={op.provenance} />
                    {(op.kind === 'Action' || op.kind === 'Event') && <span>{op.kind} · preview only</span>}
                  </div>
                ))}
              </div>
            )}
            {step === 3 && (
              <div className={styles.stack}>
                <Field
                  label="Response mapping"
                  description="Canonical field used by contract tests."
                  htmlFor="connector-mapping"
                >
                  <Input
                    id="connector-mapping"
                    value={draft.mapping}
                    onChange={(event) => patch({ mapping: event.currentTarget.value })}
                  />
                </Field>
                {operations.map((op) => (
                  <Panel key={op.id} title={op.name}>
                    <div className={styles.two}>
                      <Field label="Operation name">
                        <Input
                          aria-label={`${op.name} name`}
                          value={op.name}
                          onChange={(event) => updateOperation(op.id, { name: event.currentTarget.value })}
                        />
                      </Field>
                      <Field label="Operation path">
                        <Input
                          aria-label={`${op.name} path`}
                          value={op.path}
                          onChange={(event) => updateOperation(op.id, { path: event.currentTarget.value })}
                        />
                      </Field>
                      <Field label="Output fields" description="Comma separated.">
                        <Input
                          aria-label={`${op.name} output fields`}
                          value={op.fields.join(',')}
                          onChange={(event) =>
                            updateOperation(op.id, {
                              fields: event.currentTarget.value.split(',').map((field) => field.trim()),
                            })
                          }
                        />
                      </Field>
                    </div>
                    {op.parameters.map((p) => (
                      <div key={p.name} className={styles.controls}>
                        <Field label={`${p.name} label`}>
                          <Input
                            value={p.label}
                            aria-label={`${p.name} label`}
                            onChange={(event) =>
                              updateParameter(op, p.name, { label: event.currentTarget.value })
                            }
                          />
                        </Field>
                        <SelectField
                          label={`${p.name} type`}
                          value={p.type}
                          options={['string', 'number', 'boolean']}
                          onChange={(type) =>
                            updateParameter(op, p.name, {
                              type,
                              default: undefined,
                              options: type === 'string' ? p.options : undefined,
                            })
                          }
                        />
                        <Checkbox
                          label={`${p.name} required`}
                          value={p.required ?? false}
                          onChange={(event) =>
                            updateParameter(op, p.name, { required: event.currentTarget.checked })
                          }
                        />
                      </div>
                    ))}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const name = `parameter${op.parameters.length + 1}`;
                        updateOperation(op.id, {
                          parameters: [...op.parameters, { name, label: name, type: 'string' }],
                        });
                      }}
                    >
                      Add parameter
                    </Button>
                  </Panel>
                ))}
              </div>
            )}
            {step === 4 && (
              <Result
                rows={preview.map((row) =>
                  Object.fromEntries(
                    Object.entries(row).filter(([field]) =>
                      operations.some((op) => op.fields.includes(field))
                    )
                  )
                )}
              />
            )}
            {step === 5 && (
              <div className={styles.stack}>
                <Code
                  value={{
                    connector: draft.name,
                    version: draft.version + 1,
                    endpoint: draft.endpoint,
                    authentication: draft.auth,
                    selected: operations.map((op) => op.name),
                    mapping: draft.mapping,
                  }}
                />
                {state.governance.approvals && (
                  <Checkbox
                    label="Record simulated approval"
                    value={approval}
                    onChange={(event) => setApproval(event.currentTarget.checked)}
                  />
                )}
                <div className={styles.row}>
                  <Button disabled={action.busy} variant="secondary" onClick={() => save(false)}>
                    Save draft
                  </Button>
                  <Button disabled={action.busy} onClick={() => save(true)}>
                    Publish connector
                  </Button>
                </div>
              </div>
            )}
          </Panel>
          <div className={styles.row}>
            {step > 0 && (
              <Button
                variant="secondary"
                onClick={() => {
                  setStep(step - 1);
                  setError('');
                }}
              >
                Back
              </Button>
            )}
            {step < phases.length - 1 && (
              <Button disabled={action.busy} onClick={next}>
                {step === 1 ? 'Discover capabilities' : 'Continue'}
              </Button>
            )}
          </div>
        </>
      )}
      {error && <Alert title={error} severity="error" />}
      <Feedback action={action} />
    </div>
  );
}

export function ConnectorsPage(props: PageProps) {
  const { services, state, go, focus } = props;
  const styles = useStudioStyles();
  const action = useAction();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('All statuses');
  const [editing, setEditing] = useState<Connector | undefined>(() =>
    focus === 'new' ? newConnector(state.scenario) : state.connectors.find((entry) => entry.id === focus)
  );
  if (editing) {
    return <Wizard {...props} initial={editing} close={() => setEditing(undefined)} />;
  }
  const filtered = state.connectors.filter(
    (item) =>
      `${item.name} ${item.owner} ${item.tags.join(' ')}`.toLowerCase().includes(search.toLowerCase()) &&
      (status === 'All statuses' || status === item.status)
  );
  return (
    <div className={styles.stack}>
      <div className={styles.controls}>
        <Field label="Search connectors" htmlFor="search-connectors">
          <Input
            id="search-connectors"
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        </Field>
        <SelectField
          label="Status"
          value={status}
          options={['All statuses', 'Draft', 'Published', 'Deprecated']}
          onChange={setStatus}
        />
        <Button icon="plus" onClick={() => setEditing(newConnector(state.scenario))}>
          New connector
        </Button>
      </div>
      {!filtered.length && (
        <Panel title="No connectors found">
          <p>Create a connector or change the search and status filters.</p>
        </Panel>
      )}
      <div className={styles.tiles}>
        {filtered.map((connector) => (
          <Panel key={connector.id} title={connector.name}>
            <div className={styles.row}>
              <Status value={connector.status} />
              <span>
                v{connector.version} · {connector.operations.length} capabilities
              </span>
            </div>
            <p>{connector.description || 'No description provided.'}</p>
            <p>
              {connector.owner} · {connector.tags.join(', ') || 'No tags'}
            </p>
            <div className={styles.row}>
              <Button size="sm" onClick={() => setEditing(connector)}>
                Edit
              </Button>
              <Button size="sm" variant="secondary" onClick={() => go('Capability Explorer', connector.id)}>
                Inspect
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={action.busy}
                onClick={() =>
                  action.run(() => services.connectors.duplicate(connector.id), 'Connector duplicated')
                }
              >
                Duplicate
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => download(`${connector.id}.yaml`, stringify(connector), 'application/yaml')}
              >
                Export
              </Button>
            </div>
          </Panel>
        ))}
      </div>
      <Feedback action={action} />
    </div>
  );
}

const environments: Connection['environment'][] = ['Production', 'Staging', 'Development'];
export function ConnectionsPage({ state, services, focus, go }: PageProps) {
  const styles = useStudioStyles();
  const action = useAction();
  const initial = state.connectors.find((item) => item.id === focus) ?? state.connectors[0];
  const [draft, setDraft] = useState<Connection>(() => ({
    id: newId('connection'),
    connectorId: initial?.id ?? '',
    name: initial ? `${initial.name} · Staging` : '',
    environment: 'Staging',
    reference: 'demo/shared/staging',
    status: 'Unverified',
    timeoutSeconds: 10,
    version: initial?.version ?? 0,
  }));
  const [broken, setBroken] = useState(false);
  const patch = (fields: Partial<Connection>) => setDraft((value) => ({ ...value, ...fields }));
  const selected = state.connectors.find((item) => item.id === draft.connectorId);
  return (
    <div className={styles.two}>
      <div className={styles.stack}>
        {state.connections.map((item) => (
          <Panel key={item.id} title={item.name}>
            <div className={styles.row}>
              <Status value={item.status} />
              <span>
                {item.environment} · v{item.version}
              </span>
            </div>
            <p>
              Simulated Grafana datasource UID <code>{item.id}</code>
            </p>
            <div className={styles.row}>
              <Button size="sm" onClick={() => go('Query Studio', item.id)}>
                Query
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setDraft({ ...item })}>
                Edit
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={action.busy}
                onClick={() =>
                  action.run(
                    () => services.connections.check(item.id, broken ? 'Expired credentials' : 'None'),
                    'Connection check completed'
                  )
                }
              >
                Check health
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={
                  action.busy ||
                  !state.connectors.some((c) => c.id === item.connectorId && c.version > item.version)
                }
                onClick={() =>
                  action.run(
                    () => services.connections.changeVersion(item.id, 'upgrade'),
                    'Connection upgraded'
                  )
                }
              >
                Upgrade
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={action.busy || item.previousVersion === undefined}
                onClick={() =>
                  action.run(
                    () => services.connections.changeVersion(item.id, 'rollback'),
                    'Connection rolled back'
                  )
                }
              >
                Rollback
              </Button>
            </div>
          </Panel>
        ))}
        {!state.connections.length && (
          <Panel title="No connections">
            <p>Use the form to connect a saved connector to a simulated environment.</p>
          </Panel>
        )}
      </div>
      <div className={styles.stack}>
        <Panel title="Connection settings">
          <SelectField
            label="Connector"
            value={draft.connectorId}
            placeholder="Select a connector"
            options={state.connectors.map((c) => ({ value: c.id, label: c.name }))}
            onChange={(connectorId) => {
              const connector = state.connectors.find((item) => item.id === connectorId);
              patch({ connectorId, version: connector?.version ?? 0, status: 'Unverified' });
            }}
          />
          <Field label="Connection name" htmlFor="connection-name">
            <Input
              id="connection-name"
              value={draft.name}
              onChange={(event) => patch({ name: event.currentTarget.value })}
            />
          </Field>
          <SelectField
            label="Environment"
            value={draft.environment}
            options={environments}
            onChange={(environment) => patch({ environment })}
          />
          <Field
            label="Demo credential reference"
            description={`${selected?.auth ?? 'None'} · use a demo/ reference.`}
            htmlFor="connection-reference"
          >
            <Input
              id="connection-reference"
              value={draft.reference}
              onChange={(event) => patch({ reference: event.currentTarget.value })}
            />
          </Field>
          <Field label="Timeout seconds" htmlFor="connection-timeout">
            <Input
              id="connection-timeout"
              type="number"
              min={1}
              max={60}
              value={draft.timeoutSeconds}
              onChange={(event) => patch({ timeoutSeconds: Number(event.currentTarget.value) })}
            />
          </Field>
          <div className={styles.row}>
            <Button
              disabled={action.busy || !selected}
              onClick={() => action.run(() => services.connections.save(draft), 'Connection saved')}
            >
              Save connection
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                patch({ id: newId('connection'), name: '', status: 'Unverified', previousVersion: undefined })
              }
            >
              New connection
            </Button>
            {!selected && (
              <Button variant="secondary" onClick={() => go('Connectors', 'new')}>
                Create a connector
              </Button>
            )}
          </div>
        </Panel>
        <Panel title="Health simulation">
          <Checkbox
            label="Simulate an expired credential reference"
            value={broken}
            onChange={(event) => setBroken(event.currentTarget.checked)}
          />
        </Panel>
        <Feedback action={action} />
      </div>
    </div>
  );
}

export function CapabilitiesPage({ state, services, focus, go }: PageProps) {
  const styles = useStudioStyles();
  const action = useAction();
  const [parent, setParent] = useState(focus?.split('/')[0] ?? '');
  const [kind, setKind] = useState('All types');
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState(focus?.includes('/') ? focus : '');
  const [depth, setDepth] = useState(0);
  const list = state.connectors
    .filter((c) => !parent || c.id === parent)
    .flatMap((connector) => connector.operations.map((op) => ({ connector, op })))
    .filter(
      ({ op }) =>
        (kind === 'All types' || op.kind === kind) &&
        `${op.name} ${op.path} ${op.provenance}`.toLowerCase().includes(search.toLowerCase())
    );
  const selected = list.find(({ connector, op }) => `${connector.id}/${op.id}` === selection);
  const hierarchy = ['GitHub', 'Platform Engineering', 'checkout', 'Deployments', 'Deployment details'];
  const current = state.connectors.find((item) => item.id === 'deployments');
  return (
    <div className={styles.stack}>
      <div className={styles.controls}>
        <Field label="Search capabilities" htmlFor="capability-search">
          <Input
            id="capability-search"
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        </Field>
        <SelectField
          label="Connector group"
          value={parent}
          placeholder="All connectors"
          options={state.connectors.map((item) => ({ value: item.id, label: item.name }))}
          onChange={setParent}
        />
        <SelectField
          label="Capability type"
          value={kind}
          options={['All types', 'Resource', 'Query', 'Action', 'Event', 'Function']}
          onChange={setKind}
        />
      </div>
      {current && (
        <Panel title="Explore repository hierarchy">
          <div className={styles.row}>
            {hierarchy.slice(0, depth + 2).map((part, index) => (
              <Button
                key={part}
                size="sm"
                variant={index === depth ? 'primary' : 'secondary'}
                onClick={() => {
                  setDepth(index);
                  if (index >= 3) {
                    setParent('deployments');
                    setSelection('deployments/deployments');
                  }
                }}
              >
                {part}
              </Button>
            ))}
          </div>
        </Panel>
      )}
      <div className={styles.two}>
        <Panel title="Discovered capabilities">
          {!list.length && <p>No capabilities match. Try another filter or create a connector.</p>}
          {list.map(({ connector, op }) => (
            <div key={`${connector.id}/${op.id}`} className={styles.row}>
              <Button size="sm" variant="secondary" onClick={() => setSelection(`${connector.id}/${op.id}`)}>
                {op.name}
              </Button>
              <span>
                {op.kind} · {connector.name}
              </span>
              <Status value={op.provenance} />
            </div>
          ))}
        </Panel>
        {selected && (
          <Panel title={selected.op.name}>
            <p>
              <code>{selected.op.path}</code> · {selected.connector.auth} ·{' '}
              {selected.op.enabled ? 'Enabled' : 'Disabled'}
            </p>
            <Code
              value={{
                input: selected.op.parameters,
                output: selected.op.fields,
                related: selected.connector.operations
                  .filter((op) => op.id !== selected.op.id)
                  .map((op) => op.name),
              }}
            />
            <div className={styles.row}>
              <Button
                disabled={action.busy || ['Action', 'Event'].includes(selected.op.kind)}
                onClick={() =>
                  action.run(
                    () => services.capabilities.toggle(selected.connector.id, selected.op.id),
                    'Capability updated'
                  )
                }
              >
                {selected.op.enabled ? 'Disable capability' : 'Enable capability'}
              </Button>
              <Button
                variant="secondary"
                onClick={() =>
                  go(
                    'Query Studio',
                    state.connections.find((item) => item.connectorId === selected.connector.id)?.id
                  )
                }
              >
                Open Query Studio
              </Button>
            </div>
          </Panel>
        )}
      </div>
      <Feedback action={action} />
    </div>
  );
}
