import React from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Combobox, ComboboxOption, Field, Input, MultiCombobox, Switch, TagsInput, useStyles2 } from '@grafana/ui';

import { orderedProperties, validateValue, Values, Errors } from './schema';
import { FieldPresentation, JSONSchema, OptionsSource } from './types';

/** Loads dropdown options; `values` are the form's current values, for dependent lookups. */
export type OptionsLoader = (
  source: OptionsSource,
  values: Record<string, unknown>
) => Promise<Array<ComboboxOption<string>>>;

/** Builds a dependent lookup's parameters from the sibling values it maps. */
export function lookupParameters(source: OptionsSource, values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [param, sibling] of Object.entries(source.parameters ?? {})) {
    const v = values[sibling];
    if (v !== undefined && v !== null && v !== '') {
      out[param] = v;
    }
  }
  return out;
}

export interface SchemaFormProps {
  schema?: JSONSchema;
  values: Values;
  onChange: (values: Values) => void;
  /** Called when a value is committed (select change, blur), e.g. to run a query. */
  onCommit?: (values: Values) => void;
  presentation?: Record<string, FieldPresentation>;
  /** Externally supplied errors (for example from a submit attempt). */
  errors?: Errors;
  /** Validate while typing instead of only showing external errors. */
  liveValidation?: boolean;
  loadOptions?: OptionsLoader;
  disabled?: boolean;
  /** Renders fields side by side (query editor) instead of stacked (forms). */
  inline?: boolean;
  idPrefix?: string;
}

const toOption = (v: unknown): ComboboxOption<string> => ({ label: String(v), value: String(v) });

/**
 * Renders a form for an object JSON Schema using Grafana UI controls. Every
 * connector gets its own configuration and query editor from its schemas, so
 * no connector-specific React components are needed.
 */
export function SchemaForm(props: SchemaFormProps) {
  const {
    schema,
    values,
    onChange,
    onCommit,
    presentation,
    errors,
    liveValidation,
    loadOptions,
    disabled,
    inline,
    idPrefix = 'sf',
  } = props;
  const styles = useStyles2(getStyles);
  const props_ = orderedProperties(schema);
  if (props_.length === 0) {
    return null;
  }
  const set = (name: string, v: unknown, commit = false) => {
    const next = { ...values, [name]: v };
    if (v === undefined || v === null || v === '') {
      delete next[name];
    }
    onChange(next);
    if (commit) {
      onCommit?.(next);
    }
  };

  return (
    <div className={inline ? styles.inline : undefined}>
      {props_.map(([name, prop]) => {
        const p = presentation?.[name] ?? {};
        const required = schema?.required?.includes(name) ?? false;
        const value = values[name];
        const error = errors?.[name] ?? (liveValidation ? validateValue(prop, value) : undefined);
        const id = `${idPrefix}-${name}`;
        const label = p.label || prop.title || name;
        return (
          <Field
            key={name}
            label={label}
            description={p.helpText || prop.description}
            required={required}
            invalid={Boolean(error)}
            error={error}
            disabled={disabled || prop.readOnly}
            className={inline ? styles.inlineField : undefined}
          >
            <Control
              id={id}
              label={label}
              name={name}
              schema={prop}
              presentation={p}
              value={value}
              invalid={Boolean(error)}
              required={required}
              onChange={(v, commit) => set(name, v, commit)}
              onBlur={() => onCommit?.(values)}
              loadOptions={loadOptions && ((source) => loadOptions(source, values))}
            />
          </Field>
        );
      })}
    </div>
  );
}

interface ControlProps {
  id: string;
  label: string;
  name: string;
  schema: JSONSchema;
  presentation: FieldPresentation;
  value: unknown;
  invalid: boolean;
  required: boolean;
  onChange: (v: unknown, commit?: boolean) => void;
  onBlur: () => void;
  loadOptions?: (source: OptionsSource) => Promise<Array<ComboboxOption<string>>>;
}

function Control({
  id,
  label,
  schema,
  presentation,
  value,
  invalid,
  required,
  onChange,
  onBlur,
  loadOptions,
}: ControlProps) {
  const placeholder =
    presentation.placeholder ?? (schema.default !== undefined ? `Default: ${String(schema.default)}` : undefined);
  const lookup = schema['x-options'];

  if (lookup && loadOptions && schema.type !== 'array') {
    return (
      <Combobox<string>
        id={id}
        aria-label={label}
        options={async (input) => {
          const opts = await loadOptions(lookup);
          const q = input.toLowerCase();
          return opts.filter((o) => !q || (o.label ?? o.value).toLowerCase().includes(q));
        }}
        value={value === undefined || value === null ? null : String(value)}
        createCustomValue
        isClearable
        invalid={invalid}
        placeholder={placeholder ?? 'Select or type a value'}
        onChange={(o) => onChange(o?.value, true)}
      />
    );
  }

  if (schema.enum && schema.type !== 'array') {
    const options = schema.enum.map(toOption);
    const common = {
      id,
      'aria-label': label,
      'aria-required': required,
      options,
      value: value === undefined || value === null ? null : String(value),
      invalid,
      placeholder: placeholder ?? 'Choose',
      createCustomValue: true,
    };
    return required ? (
      <Combobox<string> {...common} onChange={(o) => onChange(convertEnum(schema, o.value), true)} />
    ) : (
      <Combobox<string>
        {...common}
        isClearable
        onChange={(o) => onChange(o ? convertEnum(schema, o.value) : undefined, true)}
      />
    );
  }

  switch (schema.type) {
    case 'boolean':
      return (
        <Switch
          id={id}
          aria-label={label}
          value={value === true || value === 'true'}
          onChange={(e) => onChange(e.currentTarget.checked, true)}
        />
      );
    case 'integer':
    case 'number':
      return (
        <Input
          id={id}
          aria-label={label}
          aria-required={required}
          required={required}
          type="text"
          inputMode="decimal"
          value={value === undefined || value === null ? '' : String(value)}
          invalid={invalid}
          placeholder={placeholder}
          onChange={(e) => onChange(e.currentTarget.value)}
          onBlur={onBlur}
        />
      );
    case 'array': {
      const items = Array.isArray(value)
        ? value.map(String)
        : value === undefined || value === null
          ? []
          : [String(value)];
      if (schema.items?.enum) {
        return (
          <MultiCombobox<string>
            id={id}
            aria-label={label}
            options={schema.items.enum.map(toOption)}
            value={items}
            invalid={invalid}
            width="auto"
            minWidth={20}
            placeholder={placeholder ?? 'Choose'}
            onChange={(opts) =>
              onChange(
                opts.map((o) => o.value),
                true
              )
            }
          />
        );
      }
      return (
        <TagsInput
          id={id}
          aria-required={required}
          tags={items}
          invalid={invalid}
          placeholder={placeholder ?? 'Add a value and press Enter'}
          onChange={(t) => onChange(t, true)}
        />
      );
    }
    default:
      return (
        <Input
          id={id}
          aria-label={label}
          aria-required={required}
          required={required}
          type={schema.format === 'password' ? 'password' : 'text'}
          value={value === undefined || value === null ? '' : String(value)}
          invalid={invalid}
          placeholder={placeholder ?? formatHint(schema.format)}
          onChange={(e) => onChange(e.currentTarget.value)}
          onBlur={onBlur}
        />
      );
  }
}

function convertEnum(schema: JSONSchema, v: string): unknown {
  if (schema.type === 'integer' || schema.type === 'number') {
    const n = Number(v);
    return Number.isNaN(n) ? v : n;
  }
  if (schema.type === 'boolean') {
    return v === 'true';
  }
  return v;
}

function formatHint(format?: string): string | undefined {
  switch (format) {
    case 'date-time':
      return '2026-01-31T00:00:00Z or $__from';
    case 'date':
      return 'YYYY-MM-DD';
    case 'uri':
      return 'https://api.example.com';
  }
  return undefined;
}

const getStyles = (theme: GrafanaTheme2) => ({
  inline: css({
    display: 'flex',
    flexWrap: 'wrap',
    gap: theme.spacing(0, 2),
  }),
  inlineField: css({
    minWidth: 220,
    flex: '0 1 280px',
  }),
});
