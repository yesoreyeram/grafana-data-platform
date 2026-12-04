export type Scalar = string | number | boolean;
export type Row = Record<string, Scalar>;
export type CapabilityKind = 'Query' | 'Resource' | 'Action' | 'Event' | 'Function';
export type ScenarioId = 'orders' | 'deployments' | 'customers' | 'telemetry' | 'agents' | 'maintenance';
export type Failure =
  | 'None'
  | 'Expired credentials'
  | 'Rate limiting'
  | 'Timeout'
  | 'Pagination failure'
  | 'Malformed response'
  | 'API schema change'
  | 'Partial results'
  | 'Slow API';
export type Role = 'Viewer' | 'Author' | 'Publisher';
export const failures: Failure[] = [
  'None',
  'Expired credentials',
  'Rate limiting',
  'Timeout',
  'Pagination failure',
  'Malformed response',
  'API schema change',
  'Partial results',
  'Slow API',
];
export const consumers = [
  'Dashboards',
  'Explore',
  'Alerting',
  'Template variables',
  'Grafana Assistant',
  'MCP',
  'REST API',
  'Workflows',
] as const;
export type Consumer = (typeof consumers)[number];
export const nodeTypes = [
  'Data source query',
  'HTTP request',
  'Function',
  'Filter',
  'Join',
  'Union',
  'Aggregation',
  'Field mapping',
  'Condition',
  'Assertion',
  'Output dataset',
] as const;
export type NodeType = (typeof nodeTypes)[number];

export interface Parameter {
  name: string;
  label: string;
  type: 'string' | 'number' | 'boolean';
  options?: string[];
  dependsOn?: string;
  choices?: Record<string, string[]>;
  default?: Scalar;
  required?: boolean;
}

export interface Capability {
  id: string;
  name: string;
  kind: CapabilityKind;
  path: string;
  enabled: boolean;
  provenance: 'Declared' | 'Inferred' | 'Verified';
  parameters: Parameter[];
  fields: string[];
  records: Row[];
}

export interface Connector {
  id: string;
  name: string;
  endpoint: string;
  auth: 'None' | 'Bearer reference' | 'API key reference' | 'OAuth reference';
  owner: string;
  description: string;
  tags: string[];
  scenario: ScenarioId;
  status: 'Draft' | 'Published' | 'Deprecated';
  version: number;
  operations: Capability[];
  mapping: string;
}

export interface Connection {
  id: string;
  connectorId: string;
  name: string;
  environment: 'Production' | 'Staging' | 'Development';
  reference: string;
  status: 'Healthy' | 'Unverified' | 'Degraded';
  timeoutSeconds: number;
  version: number;
  previousVersion?: number;
}

export interface SavedQuery {
  id: string;
  name: string;
  connectionId: string;
  capabilityId: string;
  values: Row;
  range: string;
}

export interface PipelineNode {
  id: string;
  type: NodeType;
  config: string;
  inputs: string[];
}
export interface Pipeline {
  id: string;
  name: string;
  scenario: ScenarioId;
  nodes: PipelineNode[];
}
export interface FunctionDefinition {
  id: string;
  name: string;
  expression: string;
  parameter: string;
  output: string;
  version: number;
  sample: number;
  expected: number;
  dependencies: string[];
}
export interface Entity {
  id: string;
  name: string;
  identity: string;
  mappings: Array<{ source: string; field: string }>;
  relationships: string[];
}
export type ProductSource = 'Connector' | 'Query' | 'Function' | 'Pipeline';
export interface Product {
  id: string;
  name: string;
  source: ProductSource;
  sourceId: string;
  version: number;
  history: number[];
  consumers: Consumer[];
  access: Role;
  status: 'Published' | 'Deprecated';
  capabilities: string[];
  rows: Row[];
  snapshots?: Record<number, ProductVersion>;
}
export type ProductVersion = Pick<
  Product,
  'name' | 'source' | 'sourceId' | 'consumers' | 'access' | 'status' | 'capabilities' | 'rows'
>;
export interface Trace {
  name: string;
  ms: number;
  rows: number;
}
export interface Execution {
  id: string;
  name: string;
  outcome: 'Success' | 'Failed' | 'Partial';
  rows: Row[];
  elapsed: number;
  requests: number;
  bytes: number;
  error?: string;
  scenario: ScenarioId;
  kind: 'Query' | 'Pipeline' | 'Test' | 'Agent';
  input: Row;
  phases: Trace[];
  steps?: Record<string, Row[]>;
}
export interface Governance {
  role: Role;
  budget: number;
  restricted: boolean;
  approvals: boolean;
  owner: string;
  audit: string[];
}
export interface State {
  connectors: Connector[];
  connections: Connection[];
  queries: SavedQuery[];
  pipelines: Pipeline[];
  functions: FunctionDefinition[];
  entities: Entity[];
  products: Product[];
  executions: Execution[];
  governance: Governance;
  scenario: ScenarioId;
  executionCount?: number;
}

export const scenarios: Array<{ id: ScenarioId; name: string; description: string; destination: string }> = [
  {
    id: 'orders',
    name: 'Internal Order Management',
    description: 'Discover order operations and investigate failed payments.',
    destination: 'Connectors',
  },
  {
    id: 'deployments',
    name: 'Deployment Intelligence',
    description: 'Join release, error rate and workload evidence in DeploymentHealth.',
    destination: 'Pipeline Studio',
  },
  {
    id: 'customers',
    name: 'Customer Reliability',
    description: 'Combine accounts, billing and service health into CustomerHealth.',
    destination: 'Pipeline Studio',
  },
  {
    id: 'telemetry',
    name: 'Telemetry Cost Optimization',
    description: 'Relate usage and billing to cardinality and dashboard dependencies.',
    destination: 'Pipeline Studio',
  },
  {
    id: 'agents',
    name: 'AI Agent Integration',
    description: 'Find a published tool, invoke it and inspect the trace.',
    destination: 'Agent Playground',
  },
  {
    id: 'maintenance',
    name: 'Connector Maintenance',
    description: 'Reproduce contract drift, fix the mapping and publish a new version.',
    destination: 'Test Lab',
  },
];

export function identifier(name: string) {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function clone<T>(value: T): T {
  return structuredClone(value);
}
