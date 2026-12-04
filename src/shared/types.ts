// TypeScript mirror of the connector specification (pkg/runtime/spec).
// The Go runtime is authoritative; these types only drive editors.

export const API_VERSION = 'studio.grafana.io/v1alpha1';

export type SchemaType = 'object' | 'string' | 'integer' | 'number' | 'boolean' | 'array';

export interface OptionsSource {
  capability: string;
  valueField: string;
  labelField?: string;
  /** Lookup parameter name → name of a sibling parameter whose value it takes. */
  parameters?: Record<string, string>;
}

export interface JSONSchema {
  type?: SchemaType;
  title?: string;
  description?: string;
  format?: string;
  enum?: Array<string | number | boolean>;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  items?: JSONSchema;
  minItems?: number;
  maxItems?: number;
  properties?: Record<string, JSONSchema>;
  required?: string[];
  readOnly?: boolean;
  deprecated?: boolean;
  'x-options'?: OptionsSource;
}

export type AuthType = 'none' | 'bearer' | 'apiKey' | 'basic' | 'oauth2ClientCredentials';

export interface Authentication {
  type: AuthType;
  credentialRef?: string;
  header?: string;
  prefix?: string;
  usernameRef?: string;
  passwordRef?: string;
  /** OAuth 2.0 token endpoint: absolute URL or a path relative to baseURL. */
  tokenURL?: string;
  clientIdRef?: string;
  clientSecretRef?: string;
  scopes?: string[];
  audience?: string;
  clientAuthentication?: 'basic' | 'body';
}

export interface RateLimit {
  requestsPerSecond: number;
  burst?: number;
}

export interface Secret {
  name: string;
  title?: string;
  description?: string;
  required?: boolean;
}

export interface HealthCheck {
  capability?: string;
  path?: string;
}

export interface Binding {
  from?: string;
  value?: string | number | boolean;
}

export interface Pagination {
  type: 'none' | 'page' | 'offset' | 'cursor';
  param?: string;
  sizeParam?: string;
  size?: number;
  start?: number;
  cursorPath?: string;
  maxPages?: number;
}

export type FieldType = 'string' | 'boolean' | 'int64' | 'float64' | 'time';

export interface OutputField {
  name: string;
  source: string;
  type: FieldType;
  format?: string;
  nullable?: boolean;
  unit?: string;
}

export interface FieldPresentation {
  widget?: string;
  label?: string;
  helpText?: string;
  placeholder?: string;
  group?: string;
}

export interface Capability {
  id: string;
  name: string;
  description?: string;
  type: 'query' | 'resource';
  disabled?: boolean;
  deprecated?: { message?: string; replacement?: string };
  tags?: string[];
  provenance?: string[];
  inputSchema?: JSONSchema;
  presentation?: { fields?: Record<string, FieldPresentation> };
  execution: {
    protocol: string;
    method: string;
    path: string;
    pathParameters?: Record<string, Binding>;
    queryParameters?: Record<string, Binding>;
    headers?: Record<string, Binding>;
    pagination?: Pagination;
  };
  output: {
    format: 'table' | 'timeseries';
    extraction: { type?: string; expression: string };
    fields: OutputField[];
  };
  policy?: {
    readOnly: boolean;
    timeout?: string;
    maxRows?: number;
    maxResponseBytes?: number;
    maxRequests?: number;
    retry?: { maxRetries: number };
    /** Go duration, at most 5m. Results are cached per data source. */
    cacheTTL?: string;
  };
  examples?: Array<{ name: string; parameters?: Record<string, unknown> }>;
}

export interface Connector {
  apiVersion: string;
  kind: 'Connector';
  metadata: {
    id: string;
    name: string;
    version?: string;
    description?: string;
    owner?: string;
    tags?: string[];
    documentation?: string;
  };
  connection: {
    protocol: string;
    configuration?: JSONSchema;
    authentication: Authentication;
    secrets?: Secret[];
    healthCheck?: HealthCheck;
    allowedHosts?: string[];
    rateLimit?: RateLimit;
  };
  discovery?: { provider: string; source?: string; title?: string; version?: string };
  capabilities: Capability[];
}

export interface Diagnostic {
  severity: 'error' | 'warning' | 'info';
  path?: string;
  message: string;
}

export type LifecycleStatus = 'draft' | 'validated' | 'published' | 'deprecated' | 'archived';

export interface ConnectorSummary {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  status: LifecycleStatus;
  latestVersion?: string;
  versions: string[];
  capabilities: number;
  /** Enabled capabilities, for search. */
  capabilityIndex?: Array<{ id: string; name: string; tags?: string[] }>;
  auth: AuthType;
  draftRevision: number;
  valid: boolean;
  diagnostics?: Diagnostic[];
  updatedAt: string;
  updatedBy?: string;
  createdAt: string;
}

export interface VersionInfo {
  version: string;
  checksum: string;
  publishedAt: string;
  publishedBy?: string;
  deprecated?: boolean;
}

export interface ConnectorDetail extends ConnectorSummary {
  draft: Connector;
  versionHistory: VersionInfo[];
  suggestedVersion: string;
}

export interface PublishedVersion extends VersionInfo {
  definition: Connector;
}

export interface DiscoveredOperation {
  id: string;
  method: string;
  path: string;
  name: string;
  description?: string;
  tags?: string[];
  supported: boolean;
  reasons?: string[];
  parameters?: Array<{ name: string; in: string; type: string; required: boolean; enum?: unknown[] }>;
  fields: number;
  provenance: string;
}

export interface DiscoveryResult {
  connectorDraft: Connector;
  operations: DiscoveredOperation[];
  servers?: string[];
  authSchemes?: Array<{ name: string; type: string; supported: boolean; detail?: string }>;
  diagnostics: Diagnostic[];
}

export interface ExecutionError {
  category: string;
  message: string;
  status?: number;
  details?: string[];
}

export interface PreviewColumn {
  name: string;
  type: FieldType;
  unit?: string;
  values: unknown[];
}

export interface PreviewResult {
  ok: boolean;
  error?: ExecutionError;
  columns: PreviewColumn[];
  notices?: string[];
  diagnostics?: Diagnostic[];
  format?: string;
  stats: {
    executionId: string;
    requests: number;
    responseBytes: number;
    rows: number;
    durationNs: number;
    lastStatus?: number;
    retries?: number;
    throttledNs?: number;
    cached?: boolean;
    phases: Array<{ name: string; durationNs: number }>;
  };
}

/** What an execution would do, without sending it (FR-176, FR-179). */
export interface ExecutionPlan {
  connectorId: string;
  connectorVersion?: string;
  capabilityId: string;
  protocol: string;
  method: string;
  url: string;
  headers: Array<{ name: string; value: string }>;
  authentication: { type: AuthType; tokenURL?: string; scopes?: string[]; secrets?: string[] };
  pagination?: { type: string; [key: string]: unknown };
  maxRequests: number;
  timeout: string;
  maxRows: number;
  maxResponseBytes: number;
  maxRetries: number;
  rateLimit?: { requestsPerSecond: number; burst?: number };
  cacheTTL?: string;
  allowedHosts: string[];
  networkPolicy: string;
  extraction: string;
  fields: string[];
  notices?: string[];
}

export interface ExplainResult {
  plan?: ExecutionPlan;
  error?: ExecutionError;
}

/** A difference between a connector and its rediscovered document (FR-051–FR-053). */
export interface DiscoveryChange {
  severity: 'breaking' | 'warning' | 'info';
  capability?: string;
  path?: string;
  message: string;
}

export interface RediscoveryResult {
  comparison: { changes: DiscoveryChange[]; breaking: number; added: string[] };
  newCapabilities: Capability[];
  discovery?: Connector['discovery'];
  diagnostics?: Diagnostic[];
}

export interface ValidationResult {
  valid: boolean;
  diagnostics: Diagnostic[];
  checksum?: string;
  definition: Connector;
}

export interface AuditEvent {
  time: string;
  action: string;
  connector: string;
  version?: string;
  actor?: string;
}

export interface Example {
  id: string;
  name: string;
  description: string;
}

export interface StudioSettings {
  role: string;
  network: { allowHttp: boolean; allowPrivateNetworks: boolean; allowedPrivateHosts?: string[] };
  limits: Record<string, string | number>;
  apiVersion: string;
  /** URL prefixes an administrator approved for importing OpenAPI documents. */
  discovery?: { allowedURLs?: string[] };
}
