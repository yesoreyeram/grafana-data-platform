import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { Capability, Connector } from '../../shared/types';
import type { DataSource } from '../datasource';
import { StudioQuery } from '../types';
import { QueryEditor } from './QueryEditor';

const capability = (id: string, extra: Partial<Capability> = {}): Capability => ({
  id,
  name: id,
  type: 'query',
  inputSchema: {
    type: 'object',
    required: ['status'],
    properties: { status: { type: 'string', title: 'Status', enum: ['open', 'closed'] } },
  },
  execution: { protocol: 'http', method: 'GET', path: `/${id}` },
  output: { format: 'table', extraction: { expression: '$[*]' }, fields: [] },
  ...extra,
});

function fakeDataSource(connector?: Connector): DataSource {
  return {
    connector,
    capabilities: () => (connector?.capabilities ?? []).filter((c) => !c.disabled),
    capability: (id?: string) => connector?.capabilities.find((c) => c.id === id),
    loadOptions: vi.fn(async () => []),
  } as unknown as DataSource;
}

const connector: Connector = {
  apiVersion: 'studio.grafana.io/v1alpha1',
  kind: 'Connector',
  metadata: { id: 'tickets', name: 'Tickets', version: '1.2.0' },
  connection: { protocol: 'http', authentication: { type: 'none' } },
  capabilities: [
    capability('listTickets'),
    capability('oldTickets', { deprecated: { message: 'Use listTickets.', replacement: 'listTickets' } }),
  ],
};

const renderEditor = (query: Partial<StudioQuery>, ds = fakeDataSource(connector)) => {
  const onChange = vi.fn();
  const onRunQuery = vi.fn();
  render(
    <QueryEditor
      datasource={ds}
      query={{ refId: 'A', ...query } as StudioQuery}
      onChange={onChange}
      onRunQuery={onRunQuery}
    />
  );
  return { onChange, onRunQuery };
};

describe('QueryEditor', () => {
  it('asks for a connector when none is configured', () => {
    renderEditor({}, fakeDataSource(undefined));
    expect(screen.getByText('No connector configured')).toBeInTheDocument();
  });

  it('renders the capability parameters as form controls', () => {
    renderEditor({ operation: 'listTickets', parameters: {} });
    expect(screen.getByRole('combobox', { name: 'Status' })).toBeInTheDocument();
    // The required parameter is flagged before the query runs.
    expect(screen.getByText('Required')).toBeInTheDocument();
  });

  it('explains when a saved operation no longer exists', () => {
    renderEditor({ operation: 'removedOp' });
    expect(screen.getByText('Unknown operation')).toBeInTheDocument();
    expect(screen.getByText(/not available in Tickets/)).toBeInTheDocument();
  });

  it('warns about deprecated operations and names the replacement', () => {
    renderEditor({ operation: 'oldTickets', parameters: { status: 'open' } });
    expect(screen.getByText('Deprecated operation')).toBeInTheDocument();
    expect(screen.getByText(/Use “listTickets” instead/)).toBeInTheDocument();
  });
});
