// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Result } from './ui';

vi.mock('@grafana/ui', () => ({
  useStyles2: () => ({}),
  Button: ({
    children,
    onClick,
    'aria-pressed': pressed,
  }: {
    children: React.ReactNode;
    onClick(): void;
    'aria-pressed'?: boolean;
  }) => (
    <button type="button" onClick={onClick} aria-pressed={pressed}>
      {children}
    </button>
  ),
}));

it('shows inspectable data, schema and a chart for the same result', () => {
  render(<Result rows={[{ service: 'checkout', errorRate: 4.1 }]} />);
  expect(screen.getByRole('cell', { name: 'checkout' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Schema' }));
  expect(screen.getByRole('cell', { name: 'number' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Chart' }));
  expect(screen.getByLabelText('Chart of errorRate')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'JSON' }));
  expect(screen.getByText(/"service": "checkout"/)).toBeTruthy();
});
