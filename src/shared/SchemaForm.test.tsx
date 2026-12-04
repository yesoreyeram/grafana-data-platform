import React, { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { SchemaForm } from './SchemaForm';
import { Values } from './schema';
import { JSONSchema } from './types';

const schema: JSONSchema = {
  type: 'object',
  required: ['region'],
  properties: {
    region: { type: 'string', title: 'Region', description: 'Where orders were placed' },
    limit: { type: 'integer', title: 'Limit', minimum: 1 },
    includeArchived: { type: 'boolean', title: 'Include archived' },
  },
};

function Harness({
  onChange,
  onCommit,
  liveValidation,
}: {
  onChange?: (v: Values) => void;
  onCommit?: (v: Values) => void;
  liveValidation?: boolean;
}) {
  const [values, setValues] = useState<Values>({});
  return (
    <SchemaForm
      idPrefix="t"
      schema={schema}
      values={values}
      liveValidation={liveValidation}
      onCommit={onCommit}
      onChange={(v) => {
        setValues(v);
        onChange?.(v);
      }}
    />
  );
}

describe('SchemaForm', () => {
  it('renders a labelled control for every property, required first', () => {
    render(<Harness />);
    const ids = Array.from(document.querySelectorAll('input[id^="t-"]')).map((e) => e.id);
    expect(ids).toEqual(['t-region', 't-includeArchived', 't-limit']);
    expect(screen.getByLabelText(/Region/)).toBeRequired();
    expect(screen.getByText('Where orders were placed')).toBeInTheDocument();
  });

  it('reports typed values and removes cleared ones', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const region = screen.getByLabelText(/Region/);
    await userEvent.type(region, 'eu');
    expect(onChange).toHaveBeenLastCalledWith({ region: 'eu' });
    await userEvent.clear(region);
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it('commits switch changes immediately', async () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    await userEvent.click(screen.getByLabelText(/Include archived/));
    expect(onCommit).toHaveBeenLastCalledWith({ includeArchived: true });
  });

  it('shows validation errors while typing when asked to', async () => {
    render(<Harness liveValidation />);
    await userEvent.type(screen.getByLabelText(/Limit/), '0');
    expect(await screen.findByText('Must be at least 1')).toBeInTheDocument();
  });

  it('renders nothing for a schema without properties', () => {
    const { container } = render(<SchemaForm schema={{ type: 'object' }} values={{}} onChange={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
