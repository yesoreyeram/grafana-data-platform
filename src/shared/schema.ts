// Frontend validation for the JSON Schema subset. It mirrors
// pkg/runtime/jsonschema to give immediate feedback; the backend always
// re-validates because saved queries and API calls can bypass the UI.
import { JSONSchema } from './types';

export type Values = Record<string, unknown>;
export type Errors = Record<string, string>;

export function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
}

/** Returns the properties of an object schema in a stable order (required first). */
export function orderedProperties(schema?: JSONSchema): Array<[string, JSONSchema]> {
  const props = Object.entries(schema?.properties ?? {});
  const required = new Set(schema?.required ?? []);
  return props.sort(([a], [b]) => {
    const ra = required.has(a) ? 0 : 1;
    const rb = required.has(b) ? 0 : 1;
    return ra - rb || a.localeCompare(b);
  });
}

/** Fills schema defaults for missing values without overwriting user input. */
export function withDefaults(schema: JSONSchema | undefined, values: Values = {}): Values {
  const out: Values = { ...values };
  for (const [name, prop] of Object.entries(schema?.properties ?? {})) {
    if (isEmpty(out[name]) && prop.default !== undefined) {
      out[name] = prop.default;
    }
  }
  return out;
}

/** Drops values that the schema does not declare and reports their names. */
export function pruneUnknown(
  schema: JSONSchema | undefined,
  values: Values = {}
): { values: Values; dropped: string[] } {
  const known = schema?.properties ?? {};
  const out: Values = {};
  const dropped: string[] = [];
  for (const [k, v] of Object.entries(values)) {
    if (k in known) {
      out[k] = v;
    } else {
      dropped.push(k);
    }
  }
  return { values: out, dropped };
}

const isTemplateVariable = (v: unknown) => typeof v === 'string' && /\$\{?[A-Za-z_]/.test(v);

/** Validates one value. Template variables are accepted and checked by the backend after interpolation. */
export function validateValue(schema: JSONSchema, value: unknown): string | undefined {
  if (isEmpty(value) || isTemplateVariable(value)) {
    return undefined;
  }
  switch (schema.type) {
    case 'integer':
    case 'number': {
      const n = typeof value === 'number' ? value : Number(String(value).trim());
      if (String(value).trim() === '' || Number.isNaN(n) || !Number.isFinite(n)) {
        return 'Must be a number';
      }
      if (schema.type === 'integer' && !Number.isInteger(n)) {
        return 'Must be a whole number';
      }
      if (schema.minimum !== undefined && n < schema.minimum) {
        return `Must be at least ${schema.minimum}`;
      }
      if (schema.maximum !== undefined && n > schema.maximum) {
        return `Must be at most ${schema.maximum}`;
      }
      break;
    }
    case 'boolean':
      if (typeof value !== 'boolean' && value !== 'true' && value !== 'false') {
        return 'Must be true or false';
      }
      break;
    case 'array': {
      const items = Array.isArray(value) ? value : [value];
      if (schema.minItems !== undefined && items.length < schema.minItems) {
        return `Select at least ${schema.minItems}`;
      }
      if (schema.maxItems !== undefined && items.length > schema.maxItems) {
        return `Select at most ${schema.maxItems}`;
      }
      for (const item of items) {
        const err = schema.items ? validateValue(schema.items, item) : undefined;
        if (err) {
          return err;
        }
      }
      break;
    }
    case 'string':
    default: {
      const s = String(value);
      if (schema.minLength !== undefined && s.length < schema.minLength) {
        return `Must be at least ${schema.minLength} characters`;
      }
      if (schema.maxLength !== undefined && s.length > schema.maxLength) {
        return `Must be at most ${schema.maxLength} characters`;
      }
      if (schema.pattern) {
        try {
          if (!new RegExp(schema.pattern).test(s)) {
            return `Must match ${schema.pattern}`;
          }
        } catch {
          // Patterns are validated by the backend; ignore unsupported syntax here.
        }
      }
      if (schema.format === 'uri' && !/^[a-z][a-z0-9+.-]*:\/\/[^\s/]+/i.test(s)) {
        return 'Must be an absolute URL, for example https://api.example.com';
      }
      if (schema.format === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        return 'Must be a date (YYYY-MM-DD)';
      }
      if (schema.format === 'date-time' && Number.isNaN(Date.parse(s))) {
        return 'Must be a date and time (RFC 3339)';
      }
    }
  }
  if (schema.enum && schema.type !== 'array' && !schema.enum.map(String).includes(String(value))) {
    return `Must be one of ${schema.enum.join(', ')}`;
  }
  return undefined;
}

/** Validates an object against its schema and returns errors keyed by property. */
export function validateObject(schema: JSONSchema | undefined, values: Values = {}): Errors {
  const errors: Errors = {};
  for (const [name, prop] of Object.entries(schema?.properties ?? {})) {
    const v = values[name];
    if (schema?.required?.includes(name) && isEmpty(v)) {
      errors[name] = 'Required';
      continue;
    }
    const err = validateValue(prop, v);
    if (err) {
      errors[name] = err;
    }
  }
  return errors;
}

/** Converts form values to the schema's JSON types (numbers stay numbers, variables stay strings). */
export function coerce(schema: JSONSchema | undefined, values: Values = {}): Values {
  const out: Values = {};
  for (const [name, v] of Object.entries(values)) {
    const prop = schema?.properties?.[name];
    if (isEmpty(v)) {
      continue;
    }
    if (
      prop &&
      (prop.type === 'integer' || prop.type === 'number') &&
      typeof v === 'string' &&
      !isTemplateVariable(v)
    ) {
      const n = Number(v);
      out[name] = Number.isNaN(n) ? v : n;
    } else {
      out[name] = v;
    }
  }
  return out;
}
