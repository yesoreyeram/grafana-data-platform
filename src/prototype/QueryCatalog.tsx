import React, { useState } from 'react';
import { Button, Checkbox, Field, Input, TextArea } from '@grafana/ui';
import { PageProps } from './context';
import { Capability, Execution, Failure, Row, SavedQuery, State } from './model';
import { newId } from './services';
import {
  Code,
  FailurePicker,
  Feedback,
  Panel,
  Result,
  SelectField,
  Status,
  TraceView,
  download,
  useAction,
  useStudioStyles,
} from './ui';

export function QueryPage({ state, services, focus, go }: PageProps) {
  const styles = useStudioStyles();
  const action = useAction();
  const saved = state.queries.find((query) => query.id === focus);
  const initialConnection =
    state.connections.find((item) => item.id === focus) ??
    state.connections.find((item) => item.connectorId === state.scenario) ??
    state.connections[0];
  const initialConnector = state.connectors.find((item) => item.id === initialConnection?.connectorId);
  const [query, setQuery] = useState<SavedQuery>(
    saved ?? {
      id: newId('query'),
      connectionId: initialConnection?.id ?? '',
      capabilityId: initialConnector?.operations.find((op) => op.enabled)?.id ?? '',
      name: '',
      range: 'Last 24 hours',
      values: {},
    }
  );
  const [failure, setFailure] = useState<Failure>('None');
  const [result, setResult] = useState<Execution>();
  const [importing, setImporting] = useState(false);
  const [document, setDocument] = useState('');
  const connection = state.connections.find((item) => item.id === query.connectionId);
  const connector = state.connectors.find((item) => item.id === connection?.connectorId);
  const capabilities =
    connector?.operations.filter(
      (item) => item.enabled && ['Query', 'Resource', 'Function'].includes(item.kind)
    ) ?? [];
  const capability = capabilities.find((item) => item.id === query.capabilityId);
  const patch = (fields: Partial<SavedQuery>) => setQuery((value) => ({ ...value, ...fields }));

  function useConnection(connectionId: string) {
    const selected = state.connections.find((item) => item.id === connectionId);
    const next = state.connectors.find((item) => item.id === selected?.connectorId);
    patch({
      connectionId,
      capabilityId: next?.operations.find((item) => item.enabled && item.kind === 'Query')?.id ?? '',
      values: {},
    });
    setResult(undefined);
  }
  async function run() {
    const data = await action.run(() => services.queries.run(query, failure));
    if (data) {
      setResult(data);
    }
  }
  async function importQuery() {
    await action.run(async () => {
      const parsed = JSON.parse(document) as Partial<SavedQuery>;
      const target = state.connections.find((item) => item.id === parsed.connectionId);
      const operations = state.connectors.find((item) => item.id === target?.connectorId)?.operations;
      if (
        !parsed.name ||
        !target ||
        !operations?.some((op) => op.id === parsed.capabilityId) ||
        typeof parsed.values !== 'object' ||
        !parsed.values ||
        Object.values(parsed.values).some((value) => !['number', 'string', 'boolean'].includes(typeof value))
      ) {
        throw new Error(
          'Import a query with a name, an existing connection and capability, and scalar parameters.'
        );
      }
      setQuery({
        id: newId(parsed.name),
        name: parsed.name,
        connectionId: target.id,
        capabilityId: parsed.capabilityId!,
        range: parsed.range ?? 'Last 24 hours',
        values: parsed.values,
      });
      setResult(undefined);
      setImporting(false);
    }, 'Query imported');
  }

  return (
    <div className={styles.two}>
      <div className={styles.stack}>
        <Panel title="Query editor">
          <SelectField
            label="Saved query"
            value={state.queries.some((item) => item.id === query.id) ? query.id : ''}
            placeholder="Choose a saved query"
            options={state.queries.map((item) => ({ value: item.id, label: item.name }))}
            onChange={(id) => {
              const item = state.queries.find((entry) => entry.id === id);
              if (item) {
                setQuery(item);
                setResult(undefined);
              }
            }}
          />
          <SelectField
            label="Connection"
            value={query.connectionId}
            placeholder="Choose a connection"
            options={state.connections.map((item) => ({ value: item.id, label: item.name }))}
            onChange={useConnection}
          />
          <SelectField
            label="Capability"
            value={query.capabilityId}
            placeholder="Choose a capability"
            options={capabilities.map((item) => ({ value: item.id, label: item.name }))}
            onChange={(capabilityId) => {
              patch({ capabilityId, values: {} });
              setResult(undefined);
            }}
          />
          <SelectField
            label="Time range"
            value={query.range}
            options={['Last 15 minutes', 'Last 1 hour', 'Last 24 hours', 'Last 7 days']}
            onChange={(range) => patch({ range })}
          />
          {capability && (
            <Parameters
              capability={capability}
              values={query.values}
              change={(values) => patch({ values })}
            />
          )}
          <Field label="Reusable query name" htmlFor="query-name">
            <Input
              id="query-name"
              value={query.name}
              onChange={(event) => patch({ name: event.currentTarget.value })}
            />
          </Field>
          <FailurePicker failure={failure} setFailure={setFailure} />
          <div className={styles.row}>
            <Button icon="play" disabled={action.busy || !capability} onClick={run}>
              Run query
            </Button>
            <Button
              variant="secondary"
              disabled={action.busy || !capability}
              onClick={() => action.run(() => services.queries.save(query), 'Query saved')}
            >
              Save query
            </Button>
            <Button
              variant="secondary"
              disabled={!capability}
              onClick={() => download(`${query.id}.json`, query)}
            >
              Export
            </Button>
            <Button variant="secondary" onClick={() => setImporting(!importing)}>
              Import query
            </Button>
            {!connection && (
              <Button variant="secondary" onClick={() => go('Connections')}>
                Create a connection
              </Button>
            )}
          </div>
          {importing && (
            <>
              <Field label="Query JSON" htmlFor="query-import">
                <TextArea
                  id="query-import"
                  value={document}
                  rows={5}
                  maxLength={20000}
                  onChange={(event) => setDocument(event.currentTarget.value)}
                />
              </Field>
              <Button size="sm" disabled={action.busy} onClick={importQuery}>
                Apply query JSON
              </Button>
            </>
          )}
        </Panel>
        <Feedback action={action} />
      </div>
      <div className={styles.stack}>
        <Panel title="Query results">
          {result ? <Result rows={result.rows} /> : <p>Run a query to inspect its data and schema.</p>}
        </Panel>
        {result && (
          <Panel title="Diagnostics">
            <TraceView execution={result} />
            <Button size="sm" variant="secondary" onClick={() => go('Execution Inspector', result.id)}>
              Inspect execution
            </Button>
          </Panel>
        )}
      </div>
    </div>
  );
}

function Parameters({
  capability,
  values,
  change,
}: {
  capability: Capability;
  values: Row;
  change(values: Row): void;
}) {
  const styles = useStudioStyles();
  const changeField = (name: string, value: Row[string]) => {
    const next = { ...values, [name]: value };
    capability.parameters.filter((item) => item.dependsOn === name).forEach((item) => delete next[item.name]);
    change(next);
  };
  return (
    <div className={styles.stack}>
      {capability.parameters.map((parameter) => {
        const value = values[parameter.name] ?? parameter.default;
        const parent = capability.parameters.find((item) => item.name === parameter.dependsOn);
        const options =
          parameter.options ??
          (parent ? parameter.choices?.[String(values[parent.name] ?? parent.default ?? '')] : undefined);
        if (options) {
          return (
            <SelectField
              key={parameter.name}
              label={parameter.label}
              value={String(value ?? '')}
              options={options}
              placeholder="Choose a value"
              onChange={(next) => changeField(parameter.name, next)}
            />
          );
        }
        if (parameter.type === 'boolean') {
          return (
            <Checkbox
              key={parameter.name}
              label={parameter.label}
              value={Boolean(value)}
              onChange={(event) => changeField(parameter.name, event.currentTarget.checked)}
            />
          );
        }
        return (
          <Field
            key={parameter.name}
            label={parameter.label}
            required={parameter.required}
            htmlFor={`param-${parameter.name}`}
          >
            <Input
              id={`param-${parameter.name}`}
              type={parameter.type === 'number' ? 'number' : 'text'}
              value={String(value ?? '')}
              onChange={(event) =>
                changeField(
                  parameter.name,
                  parameter.type === 'number' && event.currentTarget.value
                    ? Number(event.currentTarget.value)
                    : event.currentTarget.value
                )
              }
            />
          </Field>
        );
      })}
    </div>
  );
}

interface Asset {
  id: string;
  name: string;
  type: string;
  owner: string;
  description: string;
  tags: string[];
  version: number;
  health: string;
  lineage: string[];
  usage: number;
  route: string;
}
function inventory(state: State): Asset[] {
  const owner = state.governance.owner;
  return [
    ...state.connectors.map((item) => ({
      id: item.id,
      name: item.name,
      type: 'Connector',
      owner: item.owner,
      description: item.description,
      tags: item.tags,
      version: item.version,
      health: item.status,
      lineage: item.operations.map((o) => o.name),
      usage: state.connections.filter((c) => c.connectorId === item.id).length,
      route: 'Connectors',
    })),
    ...state.connections.map((item) => ({
      id: item.id,
      name: item.name,
      type: 'Connection',
      owner: state.connectors.find((c) => c.id === item.connectorId)?.owner ?? owner,
      description: `${item.environment} environment`,
      tags: [item.environment],
      version: item.version,
      health: item.status,
      lineage: [state.connectors.find((c) => c.id === item.connectorId)?.name ?? item.connectorId],
      usage: state.queries.filter((q) => q.connectionId === item.id).length,
      route: 'Query Studio',
    })),
    ...state.connectors.flatMap((item) =>
      item.operations.map((op) => ({
        id: `${item.id}/${op.id}`,
        name: op.name,
        type: 'Capability',
        owner: item.owner,
        description: op.path,
        tags: [op.kind, op.provenance],
        version: item.version,
        health: op.enabled ? 'Enabled' : 'Disabled',
        lineage: [item.name],
        usage: state.queries.filter((q) => q.capabilityId === op.id).length,
        route: 'Capability Explorer',
      }))
    ),
    ...state.queries.map((item) => ({
      id: item.id,
      name: item.name,
      type: 'Query',
      owner,
      description: item.range,
      tags: ['reusable'],
      version: 1,
      health: 'Saved',
      lineage: [state.connections.find((c) => c.id === item.connectionId)?.name ?? item.connectionId],
      usage: state.products.filter((p) => p.sourceId === item.id && p.source === 'Query').length,
      route: 'Query Studio',
    })),
    ...state.pipelines.map((item) => ({
      id: item.id,
      name: item.name,
      type: 'Pipeline',
      owner,
      description: `${item.nodes.length} nodes`,
      tags: [item.scenario],
      version: 1,
      health: 'Saved',
      lineage: item.nodes
        .filter((node) => node.type === 'Data source query' || node.type === 'HTTP request')
        .map((node) => node.config),
      usage: state.products.filter((p) => p.sourceId === item.id && p.source === 'Pipeline').length,
      route: 'Pipeline Studio',
    })),
    ...state.functions.map((item) => ({
      id: item.id,
      name: item.name,
      type: 'Function',
      owner,
      description: item.expression,
      tags: ['computation'],
      version: item.version,
      health: 'Saved',
      lineage: item.dependencies,
      usage: item.dependencies.length,
      route: 'Function Studio',
    })),
    ...state.entities.map((item) => ({
      id: item.id,
      name: item.name,
      type: 'Entity',
      owner,
      description: `Canonical identity: ${item.identity}`,
      tags: item.mappings.map((mapping) => mapping.source),
      version: 1,
      health: 'Saved',
      lineage: [
        ...item.mappings.map((mapping) => `${mapping.source}.${mapping.field}`),
        ...item.relationships,
      ],
      usage: item.relationships.length,
      route: 'Semantic Studio',
    })),
    ...state.products.map((item) => ({
      id: item.id,
      name: item.name,
      type: item.source === 'Pipeline' ? 'Virtual datasource' : 'Data product',
      owner,
      description: `Published from a ${item.source.toLowerCase()}`,
      tags: item.consumers,
      version: item.version,
      health: item.status,
      lineage: [item.sourceId, ...item.consumers],
      usage: item.consumers.length,
      route: 'Consumer Playground',
    })),
  ];
}

export function CatalogPage({ state, go }: PageProps) {
  const styles = useStudioStyles();
  const [search, setSearch] = useState('');
  const [type, setType] = useState('All assets');
  const [selected, setSelected] = useState<Asset>();
  const assets = inventory(state).filter(
    (asset) =>
      (type === 'All assets' || asset.type === type) &&
      `${asset.name} ${asset.owner} ${asset.description} ${asset.tags.join(' ')}`
        .toLowerCase()
        .includes(search.toLowerCase())
  );
  return (
    <div className={styles.stack}>
      <div className={styles.controls}>
        <Field label="Search the catalog" htmlFor="catalog-search">
          <Input
            id="catalog-search"
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        </Field>
        <SelectField
          label="Asset type"
          value={type}
          options={[
            'All assets',
            'Connector',
            'Connection',
            'Capability',
            'Query',
            'Function',
            'Pipeline',
            'Entity',
            'Virtual datasource',
            'Data product',
          ]}
          onChange={setType}
        />
      </div>
      {selected && (
        <Panel title={selected.name}>
          <p>
            {selected.description || selected.type} · {selected.owner} · v{selected.version} ·{' '}
            {selected.usage} linked uses
          </p>
          <p>Lineage · {selected.lineage.length ? selected.lineage.join(' → ') : 'No related assets'}</p>
          <Button onClick={() => go(selected.route, selected.id)}>Open {selected.type.toLowerCase()}</Button>
        </Panel>
      )}
      <Panel title={`${assets.length} assets`}>
        {!assets.length ? (
          <p>No assets match the current filters.</p>
        ) : (
          <div className={styles.table}>
            <table>
              <thead>
                <tr>
                  {['Asset', 'Type', 'Owner', 'Version', 'Usage', 'Health'].map((column) => (
                    <th key={column}>{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {assets.map((item, index) => (
                  <tr key={`${item.type}-${item.id}-${index}`}>
                    <td>
                      <Button size="sm" variant="secondary" onClick={() => setSelected(item)}>
                        {item.name}
                      </Button>
                    </td>
                    <td>{item.type}</td>
                    <td>{item.owner}</td>
                    <td>v{item.version}</td>
                    <td>{item.usage}</td>
                    <td>
                      <Status value={item.health} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
