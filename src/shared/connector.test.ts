import { describe, expect, it } from 'vitest';

import { bindingSources, pathPlaceholders } from '../pages/detail/CapabilitiesTab';
import { matches } from '../pages/connectors/ConnectorsList';
import { authSecretRefs, blankConnector, slugify, withCapability } from './connector';
import { ConnectorSummary } from './types';

describe('connector helpers', () => {
  it('slugifies names into identifiers', () => {
    expect(slugify('  Order Management (EU) v2 ')).toBe('order-management-eu-v2');
    expect(slugify('x'.repeat(100))).toHaveLength(63);
  });

  it('creates a blank connector with a required base URL', () => {
    const c = blankConnector('demo', 'Demo');
    expect(c.connection.configuration?.required).toContain('baseURL');
    expect(c.capabilities[0].policy?.readOnly).toBe(true);
  });

  it('lists secrets referenced by authentication', () => {
    const c = blankConnector('demo', 'Demo');
    c.connection.authentication = { type: 'basic', usernameRef: 'user', passwordRef: 'pass' };
    expect(authSecretRefs(c)).toEqual(['user', 'pass']);
  });

  it('replaces a capability immutably', () => {
    const c = blankConnector('demo', 'Demo');
    const next = withCapability(c, 0, { ...c.capabilities[0], name: 'Renamed' });
    expect(next.capabilities[0].name).toBe('Renamed');
    expect(c.capabilities[0].name).toBe('List items');
  });

  it('finds path placeholders', () => {
    expect(pathPlaceholders('/orgs/{org}/repos/{repo name}')).toEqual(['org', 'repo name']);
    expect(pathPlaceholders('/items')).toEqual([]);
  });

  it('offers input, connection and time range binding sources but never secrets', () => {
    const c = blankConnector('demo', 'Demo');
    c.connection.configuration!.properties!.tenant = { type: 'string' };
    c.connection.secrets = [{ name: 'token' }];
    const cap = {
      ...c.capabilities[0],
      inputSchema: { type: 'object' as const, properties: { status: { type: 'string' as const } } },
    };
    const values = bindingSources(c, cap).map((o) => o.value);
    expect(values).toContain('input.status');
    expect(values).toContain('connection.tenant');
    expect(values).toContain('context.timeRange.fromMs');
    expect(values).not.toContain('connection.baseURL');
    expect(values.some((v) => v.includes('token'))).toBe(false);
  });
});

describe('connector list filtering', () => {
  const c = { id: 'orders', name: 'Order Management', tags: ['commerce'], status: 'published' } as ConnectorSummary;
  it('matches name, id and tags case-insensitively', () => {
    expect(matches(c, 'ORDER', 'all')).toBe(true);
    expect(matches(c, 'commerce', 'all')).toBe(true);
    expect(matches(c, 'billing', 'all')).toBe(false);
  });
  it('filters by lifecycle group', () => {
    expect(matches(c, '', 'published')).toBe(true);
    expect(matches(c, '', 'draft')).toBe(false);
    expect(matches({ ...c, status: 'deprecated' }, '', 'retired')).toBe(true);
  });
});
