import { parse } from 'yaml';
import { datasets, demoState, template } from './fixtures';
import {
  Capability,
  Connection,
  Connector,
  Entity,
  Execution,
  Failure,
  FunctionDefinition,
  Governance,
  Pipeline,
  PipelineNode,
  Product,
  ProductSource,
  ProductVersion,
  Row,
  SavedQuery,
  ScenarioId,
  State,
  clone,
  identifier,
} from './model';

export interface ConnectorService {
  save(connector: Connector): Promise<Connector>;
  duplicate(id: string): Promise<Connector>;
  publish(id: string, approval?: boolean): Promise<Connector>;
}
export interface ConnectionService {
  save(connection: Connection): Promise<Connection>;
  check(id: string, failure: Failure): Promise<Connection>;
  changeVersion(id: string, direction: 'upgrade' | 'rollback'): Promise<Connection>;
}
export interface DiscoveryService {
  discover(scenario: ScenarioId, method: string, document: string): Promise<Capability[]>;
}
export interface CapabilityService {
  toggle(connectorId: string, capabilityId: string): Promise<Connector>;
}
export interface QueryService {
  run(query: SavedQuery, failure?: Failure, kind?: Execution['kind']): Promise<Execution>;
  save(query: SavedQuery): Promise<SavedQuery>;
}
export interface PipelineService {
  save(pipeline: Pipeline): Promise<Pipeline>;
  run(pipeline: Pipeline, failure?: Failure): Promise<Execution>;
}
export interface FunctionService {
  save(definition: FunctionDefinition): Promise<FunctionDefinition>;
  invoke(definition: FunctionDefinition, input: number): Promise<Row>;
}
export interface SemanticService {
  save(entity: Entity): Promise<Entity>;
  resolve(entity: Entity): Promise<Row[]>;
}
export interface TestService {
  run(name: string, connectorId: string, failure: Failure, replay?: Execution): Promise<Execution>;
}
export interface PublishingService {
  publish(product: Product, approval: boolean): Promise<Product>;
  rollback(id: string): Promise<Product>;
  invoke(id: string, input: Row, role: Governance['role'], failure: Failure): Promise<Execution>;
}
export interface ExecutionService {
  list(): Execution[];
}
export interface GovernanceService {
  save(settings: Governance): Promise<Governance>;
}

export const creationMethods = [
  'Template',
  'OpenAPI / Swagger',
  'cURL',
  'Postman collection',
  'GraphQL endpoint',
  'MCP server',
  'Manual configuration',
  'AI-assisted description',
];
const roleOrder: Governance['role'][] = ['Viewer', 'Author', 'Publisher'];
function productVersion(product: Product): ProductVersion {
  const { name, source, sourceId, consumers, access, status, capabilities, rows } = product;
  return clone({ name, source, sourceId, consumers, access, status, capabilities, rows });
}

const storageKey = 'grafana-data-studio-prototype-v1';

function upsert<T extends { id: string }>(items: T[], item: T): T[] {
  return items.some((entry) => entry.id === item.id)
    ? items.map((entry) => (entry.id === item.id ? item : entry))
    : [item, ...items];
}

export function newId(name: string) {
  return `${identifier(name) || 'item'}-${Math.random().toString(36).slice(2, 8)}`;
}

const failureMessage: Partial<Record<Failure, string>> = {
  'Expired credentials':
    'The demo credential reference has expired. Choose a fresh reference or clear the simulated failure.',
  'Rate limiting': 'The fixture responded with HTTP 429. One retry was simulated.',
  Timeout: 'The simulated request exceeded its execution deadline.',
  'Pagination failure': 'The fixture returned an invalid pagination cursor.',
  'Malformed response': 'The fixture response could not be decoded.',
  'API schema change': 'The fixture renamed status to state. Update the response mapping and retry.',
  'Partial results': 'A downstream fixture returned only part of the data.',
};

function outcome(failure: Failure, rows: Row[]) {
  const error = failureMessage[failure];
  if (failure === 'Partial results') {
    return {
      outcome: 'Partial' as const,
      rows: rows.slice(0, Math.max(1, Math.floor(rows.length / 2))),
      error,
    };
  }
  return { outcome: error ? ('Failed' as const) : ('Success' as const), rows: error ? [] : rows, error };
}

function validEndpoint(value: string) {
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash
    );
  } catch {
    return false;
  }
}

export function validateConnector(value: unknown): value is Connector {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const c = value as Partial<Connector>;
  return (
    typeof c.id === 'string' &&
    typeof c.name === 'string' &&
    !!c.name.trim() &&
    typeof c.endpoint === 'string' &&
    validEndpoint(c.endpoint) &&
    typeof c.mapping === 'string' &&
    Array.isArray(c.tags) &&
    c.tags.every((tag) => typeof tag === 'string') &&
    typeof c.owner === 'string' &&
    typeof c.description === 'string' &&
    typeof c.version === 'number' &&
    typeof c.scenario === 'string' &&
    ['None', 'Bearer reference', 'API key reference', 'OAuth reference'].includes(c.auth ?? '') &&
    ['Draft', 'Published', 'Deprecated'].includes(c.status ?? '') &&
    Array.isArray(c.operations) &&
    c.operations.length > 0 &&
    c.operations.every(
      (op) =>
        op &&
        typeof op.id === 'string' &&
        typeof op.name === 'string' &&
        typeof op.path === 'string' &&
        ['Query', 'Resource', 'Action', 'Event', 'Function'].includes(op.kind) &&
        typeof op.enabled === 'boolean' &&
        Array.isArray(op.records) &&
        op.records.every(
          (row: unknown) =>
            row &&
            typeof row === 'object' &&
            !Array.isArray(row) &&
            Object.values(row).every((field) => ['string', 'number', 'boolean'].includes(typeof field))
        ) &&
        Array.isArray(op.fields) &&
        op.fields.every((field: unknown) => typeof field === 'string') &&
        Array.isArray(op.parameters) &&
        op.parameters.every((parameter: unknown) => {
          if (!parameter || typeof parameter !== 'object') {
            return false;
          }
          const p = parameter as Partial<Capability['parameters'][number]>;
          return (
            typeof p.name === 'string' &&
            typeof p.label === 'string' &&
            ['string', 'number', 'boolean'].includes(p.type ?? '') &&
            (p.options === undefined ||
              (Array.isArray(p.options) && p.options.every((option) => typeof option === 'string'))) &&
            (p.choices === undefined ||
              (p.choices &&
                typeof p.choices === 'object' &&
                Object.values(p.choices).every(
                  (options) => Array.isArray(options) && options.every((option) => typeof option === 'string')
                )))
          );
        })
    )
  );
}

// Supports the small expression grammar shown in the UI. User input is never executed as code.
export function evaluateFunction(expression: string, input: number): number {
  const match = /^(?:(\d+(?:\.\d+)?)\s*-\s*)?input(?:\s*([*+/-])\s*(\d+(?:\.\d+)?))?$/.exec(
    expression.trim()
  );
  if (!match) {
    throw new Error('Use input, input * 2, or 100 - input * 2.');
  }
  const operand = Number(match[3] ?? 0);
  let value = input;
  switch (match[2]) {
    case '*':
      value *= operand;
      break;
    case '+':
      value += operand;
      break;
    case '-':
      value -= operand;
      break;
    case '/':
      value /= operand;
      break;
  }
  if (match[1]) {
    value = Number(match[1]) - value;
  }
  if (!Number.isFinite(value)) {
    throw new Error('The result must be a finite number.');
  }
  return Math.round(value * 100) / 100;
}

function selectRows(capability: Capability, values: Row, range: string): Row[] {
  for (const parameter of capability.parameters) {
    if (parameter.required && (values[parameter.name] === undefined || values[parameter.name] === '')) {
      throw new Error(`Enter ${parameter.label.toLowerCase()}.`);
    }
  }
  const minutes =
    (
      { 'Last 15 minutes': 15, 'Last 1 hour': 60, 'Last 24 hours': 1440, 'Last 7 days': 10080 } as Record<
        string,
        number
      >
    )[range] ?? 1440;
  const cutoff = Date.parse('2026-12-01T12:00:00Z') - minutes * 60_000;
  const teams = capability.parameters.find((parameter) => parameter.dependsOn === 'team')?.choices;
  const services = teams?.[String(values.team)];
  const rows = capability.records.filter(
    (row) =>
      (typeof row.createdAt !== 'string' || Date.parse(row.createdAt) >= cutoff) &&
      (!services || typeof row.service !== 'string' || services.includes(row.service)) &&
      Object.entries(values).every(
        ([key, value]) => !(key in row) || value === 'All' || value === '' || row[key] === value
      )
  );
  const limit = typeof values.limit === 'number' ? Math.max(0, values.limit) : rows.length;
  return rows
    .slice(0, limit)
    .map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => capability.fields.includes(key))));
}

function evaluateNode(node: PipelineNode, incoming: Row[][], functions: FunctionDefinition[]): Row[] {
  const rows = incoming.flat();
  const [field = '', value = ''] = node.config.split('=').map((part) => part.trim());
  switch (node.type) {
    case 'Data source query':
    case 'HTTP request':
      if (!datasets[node.config]) {
        throw new Error(`Choose a fixture source for ${node.type}.`);
      }
      return clone(datasets[node.config] ?? []);
    case 'Join': {
      const [first = [], ...rest] = incoming;
      const key = field || 'service';
      return rest.reduce(
        (left, right) =>
          left.flatMap((item) =>
            right
              .filter((other) => other[key] !== undefined && item[key] === other[key])
              .map((other) => ({ ...item, ...other }))
          ),
        first
      );
    }
    case 'Filter':
    case 'Condition':
      return rows.filter((row) => String(row[field]) === value);
    case 'Function': {
      const definition = functions.find((entry) => entry.id === field);
      if (!definition) {
        throw new Error('Choose a saved function identifier and a numeric input column.');
      }
      return rows.map((row) => ({
        ...row,
        [definition.output]: evaluateFunction(definition.expression, Number(row[value])),
      }));
    }
    case 'Aggregation':
      return [
        {
          rows: rows.length,
          ...(field ? { [field]: rows.reduce((total, row) => total + Number(row[field] ?? 0), 0) } : {}),
        },
      ];
    case 'Field mapping':
      return rows.map((row) => (row[field] === undefined ? row : { ...row, [value || field]: row[field] }));
    case 'Assertion':
      if (!rows.length || (field && !rows.every((row) => String(row[field]) === value))) {
        throw new Error(`Assertion failed: ${node.config || 'expected at least one row'}.`);
      }
      return rows;
    case 'Union':
    case 'Output dataset':
      return rows;
  }
}

export function simulatePipeline(pipeline: Pipeline, functions: FunctionDefinition[]): Record<string, Row[]> {
  const results: Record<string, Row[]> = {};
  const pending = [...pipeline.nodes];
  while (pending.length) {
    const index = pending.findIndex((node) => node.inputs.every((id) => Object.hasOwn(results, id)));
    if (index === -1) {
      throw new Error('Each input must point to an existing node without creating a cycle.');
    }
    const node = pending.splice(index, 1)[0];
    if (node) {
      results[node.id] = evaluateNode(
        node,
        node.inputs.map((id) => results[id] ?? []),
        functions
      );
    }
  }
  return results;
}

export function createServices(storage?: Pick<Storage, 'getItem' | 'setItem'>, delay = 180) {
  function load(): State {
    try {
      const raw = storage?.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as State;
        if (Array.isArray(parsed.connectors) && Array.isArray(parsed.executions) && parsed.governance) {
          return parsed;
        }
      }
    } catch {
      /* The demo still works if storage is unavailable. */
    }
    return demoState();
  }
  let state = load();
  const listeners = new Set<() => void>();
  const wait = (ms = delay) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  function update(next: State) {
    state = next;
    try {
      storage?.setItem(storageKey, JSON.stringify(state));
    } catch {
      /* Browser storage is optional. */
    }
    listeners.forEach((listener) => listener());
  }
  function change<K extends keyof State>(key: K, value: State[K]) {
    update({ ...state, [key]: value });
  }
  function audit(event: string) {
    change('governance', { ...state.governance, audit: [event, ...state.governance.audit].slice(0, 60) });
  }
  function record(
    name: string,
    kind: Execution['kind'],
    rows: Row[],
    input: Row,
    failure: Failure = 'None',
    steps?: Record<string, Row[]>,
    message?: string
  ): Execution {
    const count = state.executionCount ?? state.executions.length;
    if (!message && count >= state.governance.budget) {
      message = 'The simulated execution budget was reached.';
    }
    const result = message
      ? { outcome: 'Failed' as const, rows: [], error: message }
      : outcome(failure, rows);
    const execution: Execution = {
      ...result,
      id: newId('execution'),
      name,
      kind,
      scenario: state.scenario,
      input,
      steps,
      elapsed: failure === 'Slow API' ? 1420 : failure === 'Timeout' ? 1000 : 144,
      requests: failure === 'Rate limiting' ? 2 : Math.max(1, steps ? Object.keys(steps).length - 1 : 1),
      bytes: JSON.stringify(result.rows).length,
      phases: [
        { name: 'Validate input', ms: 12, rows: 0 },
        {
          name: failure === 'Rate limiting' ? 'Simulate upstream and retry' : 'Read fixture',
          ms: failure === 'Slow API' ? 1384 : failure === 'Timeout' ? 988 : 108,
          rows: result.rows.length,
        },
        { name: 'Map output', ms: 24, rows: result.rows.length },
      ],
    };
    update({
      ...state,
      executions: [execution, ...state.executions].slice(0, 60),
      executionCount: count + 1,
    });
    return execution;
  }
  function connectorById(id: string) {
    const connector = state.connectors.find((entry) => entry.id === id);
    if (!connector) {
      throw new Error('Choose an existing connector.');
    }
    return connector;
  }
  function connectionById(id: string) {
    const connection = state.connections.find((entry) => entry.id === id);
    if (!connection) {
      throw new Error('Choose an existing connection.');
    }
    return connection;
  }

  const connectors: ConnectorService = {
    async save(connector) {
      await wait();
      if (!validateConnector(connector)) {
        throw new Error('Enter a name, a valid demo endpoint and at least one selected operation.');
      }
      const {
        id,
        name,
        endpoint,
        auth,
        owner,
        description,
        tags,
        scenario,
        status,
        version,
        operations,
        mapping,
      } = connector;
      const safe: Connector = {
        id,
        name,
        endpoint,
        auth,
        owner,
        description,
        tags,
        scenario,
        status,
        version,
        mapping,
        operations: operations.map(
          ({ id, name, kind, path, enabled, provenance, parameters, fields, records }) => ({
            id,
            name,
            kind,
            path,
            enabled,
            provenance,
            fields,
            parameters: parameters.map(
              ({ name, label, type, options, dependsOn, choices, default: defaultValue, required }) => ({
                name,
                label,
                type,
                options,
                dependsOn,
                choices,
                default: defaultValue,
                required,
              })
            ),
            records: records.map((row) =>
              Object.fromEntries(
                Object.entries(row).filter(([key]) => !/password|secret|token|credential/i.test(key))
              )
            ),
          })
        ),
      };
      change('connectors', upsert(state.connectors, clone(safe)));
      audit(`Saved ${connector.name}`);
      return safe;
    },
    async duplicate(id) {
      const connector = connectorById(id);
      return connectors.save({
        ...clone(connector),
        id: newId(connector.name),
        name: `${connector.name} copy`,
        status: 'Draft',
        version: 0,
      });
    },
    async publish(id, approval) {
      if (state.governance.role !== 'Publisher') {
        throw new Error('The selected simulated role cannot publish connectors.');
      }
      if (state.governance.approvals && !approval) {
        throw new Error('Record a simulated approval before publishing.');
      }
      const connector = connectorById(id);
      return connectors.save({ ...connector, status: 'Published', version: connector.version + 1 });
    },
  };
  const connections: ConnectionService = {
    async save(connection) {
      await wait();
      connectorById(connection.connectorId);
      if (
        !connection.name.trim() ||
        !/^demo\/[a-z0-9/-]+$/i.test(connection.reference) ||
        connection.timeoutSeconds < 1 ||
        connection.timeoutSeconds > 60
      ) {
        throw new Error('Enter a name, a timeout from 1 to 60 seconds and a synthetic demo/ reference.');
      }
      change('connections', upsert(state.connections, clone(connection)));
      audit(`Saved connection ${connection.name}`);
      return connection;
    },
    async check(id, failure) {
      const connection = connectionById(id);
      return connections.save({ ...connection, status: failure === 'None' ? 'Healthy' : 'Degraded' });
    },
    async changeVersion(id, direction) {
      const connection = connectionById(id);
      const version =
        direction === 'upgrade' ? connectorById(connection.connectorId).version : connection.previousVersion;
      if (version === undefined || version === connection.version) {
        throw new Error('No alternate version is available.');
      }
      return connections.save({
        ...connection,
        version,
        previousVersion: connection.version,
        status: 'Unverified',
      });
    },
  };
  const discovery: DiscoveryService = {
    async discover(scenario, method, document) {
      await wait(delay * 2);
      if (document.length > 100_000) {
        throw new Error('The prototype accepts documents up to 100 KB.');
      }
      const candidates = clone(template(scenario));
      if (method === 'OpenAPI / Swagger' && document.trim()) {
        const spec = parse(document, { maxAliasCount: 0 }) as {
          paths?: Record<string, Record<string, { summary?: string; operationId?: string }>>;
        };
        if (!spec?.paths || typeof spec.paths !== 'object') {
          throw new Error('Supply a specification with a paths object.');
        }
        return Object.entries(spec.paths)
          .slice(0, 24)
          .flatMap(([path, methods]) =>
            Object.entries(methods ?? {})
              .filter(([verb]) => /^(get|post|put|delete|patch|head)$/i.test(verb))
              .map(([verb, operation]) => {
                const seeded = candidates.find((capability) => capability.path === path);
                return {
                  ...(seeded ?? candidates[0]!),
                  id: identifier(operation?.operationId ?? `${verb}-${path}`),
                  name: operation?.summary ?? `${verb.toUpperCase()} ${path}`,
                  path,
                  kind: verb.toLowerCase() === 'get' ? 'Query' : 'Action',
                  enabled: verb.toLowerCase() === 'get',
                };
              })
          );
      }
      if (method === 'cURL' && document.trim()) {
        const target = document.match(/https?:\/\/[^\s"'<>]+/i)?.[0];
        if (!target) {
          throw new Error('Paste a cURL command containing a fictional HTTP endpoint.');
        }
        const url = new URL(target);
        const verb = document.match(/(?:-X|--request)\s+(\w+)/i)?.[1]?.toUpperCase() ?? 'GET';
        return [
          {
            ...candidates[0]!,
            id: 'curl-operation',
            name: `${verb} ${url.pathname}`,
            path: url.pathname,
            kind: verb === 'GET' ? 'Query' : 'Action',
            enabled: verb === 'GET',
            provenance: 'Inferred',
          },
        ];
      }
      if (method === 'Postman collection' && document.trim()) {
        const collection = JSON.parse(document) as {
          item?: Array<{ name?: string; request?: { method?: string; url?: string | { raw?: string } } }>;
        };
        if (!Array.isArray(collection.item)) {
          throw new Error('Supply a Postman collection with an item array.');
        }
        return collection.item.slice(0, 24).flatMap((item, index) => {
          if (!item?.request) {
            return [];
          }
          const verb = item.request.method?.toUpperCase() ?? 'GET';
          const raw = item.request.url;
          const value = typeof raw === 'string' ? raw : raw?.raw;
          let path = '/fixture';
          try {
            if (value) {
              path = new URL(value).pathname;
            }
          } catch {
            /* Collection variables are simulated. */
          }
          return [
            {
              ...candidates[0]!,
              id: `postman-${index}`,
              name: item.name ?? `${verb} ${path}`,
              path,
              kind: verb === 'GET' ? 'Query' : 'Action',
              enabled: verb === 'GET',
            },
          ];
        });
      }
      return candidates.map((capability) => ({
        ...capability,
        provenance:
          method === 'AI-assisted description' || method === 'cURL' ? 'Inferred' : capability.provenance,
      }));
    },
  };
  const capabilities: CapabilityService = {
    async toggle(connectorId, capabilityId) {
      const connector = connectorById(connectorId);
      return connectors.save({
        ...connector,
        operations: connector.operations.map((op) =>
          op.id === capabilityId ? { ...op, enabled: !op.enabled } : op
        ),
      });
    },
  };
  const queries: QueryService = {
    async run(query, failure = 'None', kind = 'Query') {
      await wait(failure === 'Slow API' ? 1200 : delay);
      const connector = connectorById(connectionById(query.connectionId).connectorId);
      const capability = connector.operations.find(
        (op) =>
          op.id === query.capabilityId && op.enabled && ['Query', 'Resource', 'Function'].includes(op.kind)
      );
      if (!capability) {
        throw new Error('Select an enabled read capability.');
      }
      const values = Object.fromEntries(
        capability.parameters.flatMap((p) => {
          const value = query.values[p.name] ?? p.default;
          return value === undefined ? [] : [[p.name, value]];
        })
      );
      const blocked = state.governance.restricted && !new URL(connector.endpoint).hostname.endsWith('.test');
      return record(
        query.name || capability.name,
        kind,
        selectRows(capability, values, query.range),
        { ...values, timeRange: query.range },
        failure,
        undefined,
        blocked ? 'The simulated network policy restricts queries to fixture endpoints.' : undefined
      );
    },
    async save(query) {
      await wait();
      if (!query.name.trim()) {
        throw new Error('Enter a query name.');
      }
      connectionById(query.connectionId);
      change('queries', upsert(state.queries, clone(query)));
      audit(`Saved query ${query.name}`);
      return query;
    },
  };
  const pipelines: PipelineService = {
    async save(pipeline) {
      await wait();
      if (!pipeline.name.trim()) {
        throw new Error('Enter a pipeline name.');
      }
      change('pipelines', upsert(state.pipelines, clone(pipeline)));
      audit(`Saved pipeline ${pipeline.name}`);
      return pipeline;
    },
    async run(pipeline, failure = 'None') {
      await wait(failure === 'Slow API' ? 1200 : delay);
      try {
        const steps = simulatePipeline(pipeline, state.functions);
        const last =
          pipeline.nodes
            .slice()
            .reverse()
            .find((node) => node.type === 'Output dataset') ?? pipeline.nodes.at(-1);
        return record(pipeline.name, 'Pipeline', last ? (steps[last.id] ?? []) : [], {}, failure, steps);
      } catch (error) {
        return record(pipeline.name, 'Pipeline', [], {}, 'None', undefined, (error as Error).message);
      }
    },
  };
  const functions: FunctionService = {
    async save(definition) {
      await wait();
      if (!definition.name.trim() || !identifier(definition.parameter) || !identifier(definition.output)) {
        throw new Error('Enter a name and valid input and output field names.');
      }
      evaluateFunction(definition.expression, definition.sample);
      change('functions', upsert(state.functions, clone(definition)));
      audit(`Saved function ${definition.name} v${definition.version}`);
      return definition;
    },
    async invoke(definition, input) {
      await wait();
      return {
        [definition.parameter]: input,
        [definition.output]: evaluateFunction(definition.expression, input),
      };
    },
  };
  const semantic: SemanticService = {
    async save(entity) {
      await wait();
      if (!entity.name.trim() || !entity.identity.trim()) {
        throw new Error('Enter an entity name and identity field.');
      }
      change('entities', upsert(state.entities, clone(entity)));
      audit(`Saved entity ${entity.name}`);
      return entity;
    },
    async resolve(entity) {
      await wait();
      return ['checkout', 'catalog', 'identity'].map((service) => ({
        [entity.identity]: service,
        ...Object.fromEntries(
          entity.mappings.filter((m) => m.source && m.field).map((m) => [`${m.source}.${m.field}`, service])
        ),
      }));
    },
  };
  const tests: TestService = {
    async run(name, connectorId, failure, replay) {
      await wait(failure === 'Slow API' ? 1200 : delay);
      const connector = connectorById(connectorId);
      const rows =
        replay?.rows ?? connector.operations.find((capability) => capability.enabled)?.records ?? [];
      const resolved = failure === 'API schema change' && connector.mapping === 'state';
      const mapped = resolved
        ? rows.map(({ status, ...row }) => (status === undefined ? row : { ...row, state: status }))
        : rows;
      const missing =
        name === 'Response mapping' && mapped.length > 0 && !mapped.some((row) => connector.mapping in row);
      return record(
        name,
        'Test',
        mapped,
        { connector: connector.name, ...(replay ? { replay: replay.id } : {}) },
        resolved ? 'None' : failure,
        undefined,
        missing ? 'The configured field is absent from the fixture output.' : undefined
      );
    },
  };
  const publishing: PublishingService = {
    async publish(product, approval) {
      await wait();
      if (state.governance.role !== 'Publisher') {
        throw new Error('The selected simulated role cannot publish.');
      }
      if (state.governance.approvals && !approval) {
        throw new Error('Record a simulated approval before publishing.');
      }
      if (!product.name.trim() || !product.sourceId || !product.consumers.length) {
        throw new Error('Choose a source, name and at least one consumer.');
      }
      const existing = state.products.find((p) => p.id === product.id);
      const version = Math.max(0, ...(existing?.history ?? [])) + 1;
      const snapshots = { ...existing?.snapshots };
      if (existing) {
        snapshots[existing.version] ??= productVersion(existing);
      }
      snapshots[version] = productVersion(product);
      const next = { ...product, version, history: [...(existing?.history ?? []), version], snapshots };
      change('products', upsert(state.products, clone(next)));
      audit(`Published ${next.name} v${version}`);
      return next;
    },
    async rollback(id) {
      await wait();
      const product = state.products.find((entry) => entry.id === id);
      const target = product?.history.filter((v) => v < product.version).at(-1);
      if (!product || !target || state.governance.role !== 'Publisher') {
        throw new Error('No earlier version is available for this role.');
      }
      const next = { ...product, ...product.snapshots?.[target], version: target };
      change('products', upsert(state.products, next));
      audit(`Rolled back ${next.name} to v${target}`);
      return next;
    },
    async invoke(id, input, role, failure) {
      await wait(delay * 2);
      const product = state.products.find((entry) => entry.id === id);
      if (!product) {
        throw new Error('Choose a published data product.');
      }
      const denied =
        roleOrder.indexOf(role) < roleOrder.indexOf(product.access) || product.status === 'Deprecated';
      return record(
        product.name,
        'Agent',
        product.rows.filter((row) =>
          Object.entries(input).every(([key, value]) => !(key in row) || row[key] === value)
        ),
        input,
        failure,
        undefined,
        denied ? 'The simulated role cannot invoke this product.' : undefined
      );
    },
  };
  const governance: GovernanceService = {
    async save(settings) {
      await wait();
      if (!settings.owner.trim() || settings.budget < 1) {
        throw new Error('Enter an owner and a positive execution budget.');
      }
      change('governance', settings);
      audit('Updated prototype governance');
      return state.governance;
    },
  };
  const executions: ExecutionService = { list: () => state.executions };

  return {
    connectors,
    connections,
    discovery,
    capabilities,
    queries,
    pipelines,
    functions,
    semantic,
    tests,
    publishing,
    executions,
    governance,
    state: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    selectScenario(scenario: ScenarioId) {
      change('scenario', scenario);
    },
    reset(empty = false) {
      update(demoState(empty));
    },
  };
}

export type Services = ReturnType<typeof createServices>;

export function productSources(state: State, source: ProductSource) {
  switch (source) {
    case 'Connector':
      return state.connectors;
    case 'Query':
      return state.queries;
    case 'Function':
      return state.functions;
    case 'Pipeline':
      return state.pipelines;
  }
}
