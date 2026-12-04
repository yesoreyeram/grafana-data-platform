import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Capability, Connector } from '../../shared/types';
import type { DataSource } from '../datasource';
import { StudioQuery } from '../types';
import { parseQueryJSON, QueryEditor } from './QueryEditor';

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

  it('edits the query as JSON and applies it on blur', async () => {
    const { onChange, onRunQuery } = renderEditor({ operation: 'listTickets', parameters: { status: 'open' } });
    await userEvent.click(screen.getByRole('radio', { name: 'JSON' }));
    const box = screen.getByLabelText(/Query JSON/) as HTMLTextAreaElement;
    expect(JSON.parse(box.value)).toEqual({ operation: 'listTickets', parameters: { status: 'open' } });
    fireEvent.change(box, { target: { value: '{"operation":"listTickets","parameters":{"status":"closed"}}' } });
    fireEvent.blur(box);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'listTickets', parameters: { status: 'closed' } })
    );
    expect(onRunQuery).toHaveBeenCalled();
  });

  it('rejects unknown operations in JSON mode', async () => {
    const { onChange } = renderEditor({ operation: 'listTickets', parameters: { status: 'open' } });
    await userEvent.click(screen.getByRole('radio', { name: 'JSON' }));
    const box = screen.getByLabelText(/Query JSON/);
    fireEvent.change(box, { target: { value: '{"operation":"nope"}' } });
    fireEvent.blur(box);
    expect(screen.getByText('Unknown operation "nope".')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('parseQueryJSON', () => {
  it('reports malformed input', () => {
    expect(parseQueryJSON('[')).toHaveProperty('error');
    expect(parseQueryJSON('[]')).toHaveProperty('error');
    expect(parseQueryJSON('{"operation":1}')).toHaveProperty('error');
    expect(parseQueryJSON('{"operation":"a","parameters":[]}')).toHaveProperty('error');
    expect(parseQueryJSON('{"operation":"a","refId":"B"}')).toHaveProperty('error');
    expect(parseQueryJSON('{"operation":"a"}')).toEqual({ operation: 'a', parameters: {} });
  });
});
