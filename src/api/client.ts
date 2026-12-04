import { lastValueFrom } from 'rxjs';
import { FetchError, getBackendSrv } from '@grafana/runtime';

import { RESOURCES_URL, DATASOURCE_PLUGIN_ID } from '../constants';
import {
  AuditEvent,
  Connector,
  ConnectorDetail,
  ConnectorSummary,
  Diagnostic,
  DiscoveryResult,
  Example,
  ExplainResult,
  PreviewResult,
  PublishedVersion,
  RediscoveryResult,
  StudioSettings,
  ValidationResult,
  VersionInfo,
} from '../shared/types';

/** An error returned by the Data Studio API, with optional diagnostics. */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public diagnostics: Diagnostic[] = []
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, data?: unknown, headers?: Record<string, string>): Promise<T> {
  try {
    const res = await lastValueFrom(
      getBackendSrv().fetch<T>({
        method,
        url: `${RESOURCES_URL}${path}`,
        data,
        headers,
        showErrorAlert: false,
        showSuccessAlert: false,
      })
    );
    return res.data;
  } catch (e) {
    const err = e as FetchError<{ message?: string; diagnostics?: Diagnostic[] }>;
    throw new ApiError(
      err.data?.message || err.statusText || 'Request failed',
      err.status ?? 0,
      err.data?.diagnostics ?? []
    );
  }
}

export const api = {
  settings: () => request<StudioSettings>('GET', '/settings'),
  examples: () => request<Example[]>('GET', '/examples'),
  example: (id: string, kind: 'openapi' | 'connector') =>
    request<{ name: string; content: string }>('GET', `/examples/${id}/${kind}`),
  activity: (limit = 20) => request<AuditEvent[]>('GET', `/activity?limit=${limit}`),

  discoverOpenAPI: (content: string) =>
    request<DiscoveryResult>('POST', '/discovery/openapi', {
      provider: 'openapi',
      source: { type: 'document', content },
    }),
  discoverOpenAPIFromURL: (url: string) =>
    request<DiscoveryResult>('POST', '/discovery/openapi', { provider: 'openapi', source: { type: 'url', url } }),
  validateDocument: (doc: { content?: string; definition?: Connector }) =>
    request<ValidationResult>('POST', '/validate', doc),

  listConnectors: (publishedOnly = false) =>
    request<ConnectorSummary[]>('GET', `/connectors${publishedOnly ? '?published=true' : ''}`),
  getConnector: (id: string) => request<ConnectorDetail>('GET', `/connectors/${encodeURIComponent(id)}`),
  createConnector: (definition: Connector) => request<ConnectorDetail>('POST', '/connectors', { definition }),
  importConnector: (content: string) => request<ConnectorDetail>('POST', '/connectors/import', { content }),
  duplicateConnector: (id: string, newId: string, name: string) =>
    request<ConnectorDetail>('POST', `/connectors/${encodeURIComponent(id)}/duplicate`, { id: newId, name }),
  updateDraft: (id: string, definition: Connector, revision: number) =>
    request<ConnectorDetail>('PUT', `/connectors/${encodeURIComponent(id)}/draft`, { definition, revision }),
  validateConnector: (id: string) =>
    request<ValidationResult>('POST', `/connectors/${encodeURIComponent(id)}/validate`, {}),
  deleteConnector: (id: string) => request<void>('DELETE', `/connectors/${encodeURIComponent(id)}`),
  lifecycle: (id: string, action: 'deprecate' | 'archive' | 'restore') =>
    request<ConnectorDetail>('POST', `/connectors/${encodeURIComponent(id)}/lifecycle`, { action }),
  publish: (id: string, version: string) =>
    request<{ connector: ConnectorDetail; version: PublishedVersion }>(
      'POST',
      `/connectors/${encodeURIComponent(id)}/publish`,
      { version }
    ),
  versions: (id: string) => request<VersionInfo[]>('GET', `/connectors/${encodeURIComponent(id)}/versions`),
  version: (id: string, version: string) =>
    request<PublishedVersion>('GET', `/connectors/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}`),
  exportConnector: (id: string, format: 'json' | 'yaml', version?: string) =>
    request<{ format: string; filename: string; content: string }>(
      'GET',
      `/connectors/${encodeURIComponent(id)}/export?format=${format}${version ? `&version=${encodeURIComponent(version)}` : ''}`
    ),
  preview: (id: string, body: PreviewBody) =>
    request<PreviewResult>('POST', `/connectors/${encodeURIComponent(id)}/preview`, body),
  /** Plans an execution without sending it; secrets are not needed. */
  explain: (id: string, body: Omit<PreviewBody, 'secrets'>) =>
    request<ExplainResult>('POST', `/connectors/${encodeURIComponent(id)}/explain`, { ...body, secrets: {} }),
  /** Compares the connector with a fresh discovery of its document. */
  rediscover: (id: string, source: { type: 'document'; content: string } | { type: 'url'; url: string }) =>
    request<RediscoveryResult>('POST', `/connectors/${encodeURIComponent(id)}/rediscover`, { source }),
};

export interface PreviewBody {
  definition?: Connector;
  capabilityId: string;
  parameters: Record<string, unknown>;
  config: Record<string, unknown>;
  secrets: Record<string, string>;
  timeRange?: { from: string; to: string };
}

/** Minimal shape of a Grafana data source returned by /api/datasources. */
export interface GrafanaDataSource {
  id: number;
  uid: string;
  name: string;
  type: string;
  jsonData?: { connector?: Connector; connectorChecksum?: string; config?: Record<string, unknown> };
}

/** Grafana data source APIs, called with the signed-in user's own permissions. */
export const grafana = {
  listStudioDataSources: async (): Promise<GrafanaDataSource[]> => {
    const all = await lastValueFrom(
      getBackendSrv().fetch<GrafanaDataSource[]>({ url: '/api/datasources', showErrorAlert: false })
    );
    return all.data.filter((ds) => ds.type === DATASOURCE_PLUGIN_ID);
  },
  createDataSource: async (body: {
    name: string;
    jsonData: Record<string, unknown>;
    secureJsonData?: Record<string, string>;
  }): Promise<{ datasource: GrafanaDataSource }> => {
    try {
      const res = await lastValueFrom(
        getBackendSrv().fetch<{ datasource: GrafanaDataSource }>({
          method: 'POST',
          url: '/api/datasources',
          data: { ...body, type: DATASOURCE_PLUGIN_ID, access: 'proxy' },
          showErrorAlert: false,
        })
      );
      return res.data;
    } catch (e) {
      const err = e as FetchError<{ message?: string }>;
      throw new ApiError(err.data?.message || 'Could not create the data source', err.status ?? 0);
    }
  },
  /** Runs the data source's health check (the same call as "Save & test"). */
  checkHealth: async (uid: string): Promise<HealthResult> => {
    try {
      const res = await lastValueFrom(
        getBackendSrv().fetch<HealthResult>({
          url: `/api/datasources/uid/${encodeURIComponent(uid)}/health`,
          showErrorAlert: false,
          showSuccessAlert: false,
        })
      );
      return res.data;
    } catch (e) {
      const err = e as FetchError<{ message?: string; status?: string }>;
      return { status: 'ERROR', message: err.data?.message || 'The health check failed' };
    }
  },
};

export interface HealthResult {
  status: 'OK' | 'ERROR' | 'UNKNOWN' | string;
  message?: string;
}
