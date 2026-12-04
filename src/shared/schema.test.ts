import { describe, expect, it } from 'vitest';

import { coerce, orderedProperties, pruneUnknown, validateObject, validateValue, withDefaults } from './schema';
import { JSONSchema } from './types';

const schema: JSONSchema = {
  type: 'object',
  required: ['region'],
  properties: {
    status: { type: 'string', enum: ['pending', 'completed'] },
    limit: { type: 'integer', minimum: 1, maximum: 500, default: 100 },
    region: { type: 'string' },
    tags: { type: 'array', items: { type: 'string', enum: ['a', 'b'] }, maxItems: 2 },
    baseURL: { type: 'string', format: 'uri' },
  },
};

describe('schema helpers', () => {
  it('orders required properties first, then alphabetically', () => {
    expect(orderedProperties(schema).map(([k]) => k)).toEqual(['region', 'baseURL', 'limit', 'status', 'tags']);
  });

  it('fills defaults without overwriting user input', () => {
    expect(withDefaults(schema, {})).toEqual({ limit: 100 });
    expect(withDefaults(schema, { limit: 5 })).toEqual({ limit: 5 });
  });

  it('reports values the schema does not declare', () => {
    expect(pruneUnknown(schema, { status: 'pending', legacy: 1 })).toEqual({
      values: { status: 'pending' },
      dropped: ['legacy'],
    });
  });

  it('validates required fields, ranges, enums, arrays and URLs', () => {
    expect(validateObject(schema, { status: 'exploded', limit: 0, tags: ['a', 'c'], baseURL: 'not a url' })).toEqual({
      region: 'Required',
      status: 'Must be one of pending, completed',
      limit: 'Must be at least 1',
      tags: 'Must be one of a, b',
      baseURL: expect.stringContaining('absolute URL'),
    });
    expect(validateObject(schema, { region: 'eu', limit: '20', tags: ['a'] })).toEqual({});
  });

  it('accepts template variables and leaves them to the backend', () => {
    expect(validateValue({ type: 'integer' }, '$limit')).toBeUndefined();
    expect(validateValue({ type: 'string', enum: ['x'] }, '${status}')).toBeUndefined();
  });

  it('rejects fractional integers', () => {
    expect(validateValue({ type: 'integer' }, '1.5')).toBe('Must be a whole number');
  });

  it('coerces numeric strings and drops empty values', () => {
    expect(coerce(schema, { limit: '25', region: '', status: 'pending' })).toEqual({ limit: 25, status: 'pending' });
    expect(coerce(schema, { limit: '$limit' })).toEqual({ limit: '$limit' });
  });
});
