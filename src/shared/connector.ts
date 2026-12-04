import { API_VERSION, Capability, Connector } from './types';

/** Lower-case, hyphenated identifier suitable for metadata.id. */
export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
}

/** A minimal, valid-shaped connector for manual authoring. */
export function blankConnector(id: string, name: string): Connector {
  return {
    apiVersion: API_VERSION,
    kind: 'Connector',
    metadata: { id, name, description: '' },
    connection: {
      protocol: 'http',
      configuration: {
        type: 'object',
        required: ['baseURL'],
        properties: { baseURL: { type: 'string', title: 'Base URL', format: 'uri' } },
      },
      authentication: { type: 'none' },
      secrets: [],
    },
    capabilities: [blankCapability('listItems')],
  };
}

export function blankCapability(id: string): Capability {
  return {
    id,
    name: 'List items',
    type: 'query',
    inputSchema: { type: 'object', properties: {} },
    execution: { protocol: 'http', method: 'GET', path: '/items' },
    output: {
      format: 'table',
      extraction: { type: 'jsonpath', expression: '$[*]' },
      fields: [{ name: 'id', source: '$.id', type: 'string' }],
    },
    policy: { readOnly: true },
  };
}

/** Returns a deep copy, so editors can mutate drafts freely. */
export function clone<T>(v: T): T {
  return structuredClone(v);
}

/** Secrets referenced by the authentication block. */
export function authSecretRefs(c: Connector): string[] {
  const a = c.connection.authentication;
  return [a.credentialRef, a.usernameRef, a.passwordRef, a.clientIdRef, a.clientSecretRef].filter((s): s is string =>
    Boolean(s)
  );
}

/** Replaces the capability at index `i`, returning a new connector. */
export function withCapability(c: Connector, i: number, cap: Capability): Connector {
  const capabilities = [...c.capabilities];
  capabilities[i] = cap;
  return { ...c, capabilities };
}
