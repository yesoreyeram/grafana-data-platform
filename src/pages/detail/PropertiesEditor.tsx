import React from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Button, Checkbox, Combobox, IconButton, Input, Stack, Text, useStyles2 } from '@grafana/ui';

import { JSONSchema, SchemaType } from '../../shared/types';

const types: Array<{ value: SchemaType | 'array:string'; label: string }> = [
  { value: 'string', label: 'Text' },
  { value: 'integer', label: 'Integer' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'Boolean' },
  { value: 'array:string', label: 'List of text' },
];

interface Props {
  schema?: JSONSchema;
  onChange: (schema: JSONSchema) => void;
  /** Properties that cannot be renamed or removed (for example baseURL). */
  locked?: string[];
  disabled?: boolean;
  idPrefix: string;
  addLabel?: string;
}

function typeKey(s: JSONSchema): string {
  return s.type === 'array' ? 'array:string' : (s.type ?? 'string');
}

function parseDefault(s: JSONSchema, raw: string): unknown {
  if (raw === '') {
    return undefined;
  }
  switch (s.type) {
    case 'integer':
    case 'number':
      return Number.isNaN(Number(raw)) ? raw : Number(raw);
    case 'boolean':
      return raw === 'true';
    case 'array':
      return raw
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
  }
  return raw;
}

function formatValue(v: unknown): string {
  if (v === undefined || v === null) {
    return '';
  }
  return Array.isArray(v) ? v.join(', ') : String(v);
}

/**
 * Edits the properties of an object schema as a table: the restricted schema
 * subset keeps this tractable without a general JSON Schema editor.
 */
export function PropertiesEditor({ schema, onChange, locked = [], disabled, idPrefix, addLabel = 'Add field' }: Props) {
  const styles = useStyles2(getStyles);
  const properties = schema?.properties ?? {};
  const required = new Set(schema?.required ?? []);
  const names = Object.keys(properties);

  const emit = (props: Record<string, JSONSchema>, req: Set<string>) =>
    onChange({ ...(schema ?? {}), type: 'object', properties: props, required: [...req].filter((r) => r in props) });

  const update = (name: string, patch: Partial<JSONSchema>) =>
    emit({ ...properties, [name]: { ...properties[name], ...patch } }, required);

  const rename = (from: string, to: string) => {
    if (!to || to === from || to in properties) {
      return;
    }
    const next: Record<string, JSONSchema> = {};
    for (const [k, v] of Object.entries(properties)) {
      next[k === from ? to : k] = v;
    }
    const req = new Set([...required].map((r) => (r === from ? to : r)));
    emit(next, req);
  };

  const remove = (name: string) => {
    const { [name]: _, ...rest } = properties;
    required.delete(name);
    emit(rest, required);
  };

  const add = () => {
    let i = names.length + 1;
    while (`field${i}` in properties) {
      i++;
    }
    emit({ ...properties, [`field${i}`]: { type: 'string', title: `Field ${i}` } }, required);
  };

  return (
    <Stack direction="column" gap={1}>
      {names.length > 0 && (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Name</th>
              <th>Label</th>
              <th>Type</th>
              <th>Required</th>
              <th>Default</th>
              <th>Allowed values</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {names.map((name) => {
              const p = properties[name];
              const isLocked = locked.includes(name);
              return (
                <tr key={name}>
                  <td>
                    <Input
                      aria-label={`${name} name`}
                      defaultValue={name}
                      disabled={disabled || isLocked}
                      onBlur={(e) => rename(name, e.currentTarget.value.trim())}
                    />
                  </td>
                  <td>
                    <Input
                      aria-label={`${name} label`}
                      value={p.title ?? ''}
                      disabled={disabled}
                      onChange={(e) => update(name, { title: e.currentTarget.value || undefined })}
                    />
                  </td>
                  <td>
                    <Combobox
                      id={`${idPrefix}-${name}-type`}
                      aria-label={`${name} type`}
                      options={types}
                      value={typeKey(p)}
                      disabled={disabled || isLocked}
                      width={18}
                      onChange={(o) =>
                        update(
                          name,
                          o.value === 'array:string'
                            ? { type: 'array', items: { type: 'string' }, default: undefined, enum: undefined }
                            : { type: o.value as SchemaType, items: undefined, default: undefined, enum: undefined }
                        )
                      }
                    />
                  </td>
                  <td className={styles.center}>
                    <Checkbox
                      aria-label={`${name} required`}
                      value={required.has(name)}
                      disabled={disabled || isLocked}
                      onChange={(e) => {
                        const r = new Set(required);
                        e.currentTarget.checked ? r.add(name) : r.delete(name);
                        emit(properties, r);
                      }}
                    />
                  </td>
                  <td>
                    <Input
                      aria-label={`${name} default`}
                      value={formatValue(p.default)}
                      disabled={disabled}
                      onChange={(e) => update(name, { default: parseDefault(p, e.currentTarget.value) })}
                    />
                  </td>
                  <td>
                    <Input
                      aria-label={`${name} allowed values`}
                      placeholder="Comma-separated"
                      value={formatValue(p.type === 'array' ? p.items?.enum : p.enum)}
                      disabled={disabled || p.type === 'boolean'}
                      onChange={(e) => {
                        const values = e.currentTarget.value
                          .split(',')
                          .map((v) => v.trim())
                          .filter(Boolean);
                        const en = values.length ? values : undefined;
                        update(
                          name,
                          p.type === 'array'
                            ? { items: { ...(p.items ?? { type: 'string' }), enum: en } }
                            : { enum: en }
                        );
                      }}
                    />
                  </td>
                  <td>
                    {!isLocked && !disabled && (
                      <IconButton name="trash-alt" tooltip={`Remove ${name}`} onClick={() => remove(name)} />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {names.length === 0 && <Text color="secondary">No fields.</Text>}
      {!disabled && (
        <div>
          <Button size="sm" variant="secondary" icon="plus" onClick={add}>
            {addLabel}
          </Button>
        </div>
      )}
    </Stack>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  table: css({
    borderCollapse: 'collapse',
    'th, td': { padding: theme.spacing(0.5), textAlign: 'left' },
    th: { color: theme.colors.text.secondary, fontWeight: theme.typography.fontWeightMedium },
  }),
  center: css({ textAlign: 'center' }),
});
