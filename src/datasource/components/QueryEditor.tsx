import React, { useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2, QueryEditorProps } from '@grafana/data';
import {
  Alert,
  Badge,
  Combobox,
  ComboboxOption,
  Field,
  RadioButtonGroup,
  Stack,
  Text,
  TextArea,
  useStyles2,
} from '@grafana/ui';

import { DataSource } from '../datasource';
import { StudioOptions, StudioQuery } from '../types';
import { SchemaForm } from '../../shared/SchemaForm';
import { pruneUnknown, validateObject, withDefaults } from '../../shared/schema';

type Props = QueryEditorProps<DataSource, StudioQuery, StudioOptions>;

type Mode = 'builder' | 'json';

const modeOptions: Array<{ label: string; value: Mode }> = [
  { label: 'Builder', value: 'builder' },
  { label: 'JSON', value: 'json' },
];

/** Serializes the part of a query the user edits as JSON. */
export function queryToJSON(q: StudioQuery): string {
  return JSON.stringify({ operation: q.operation ?? '', parameters: q.parameters ?? {} }, null, 2);
}

/**
 * Parses edited JSON into an operation and parameters (FR-146). It returns
 * an error message instead of throwing.
 */
export function parseQueryJSON(
  text: string
): { operation: string; parameters: Record<string, unknown> } | { error: string } {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return { error: `Invalid JSON: ${(e as Error).message}` };
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    return { error: 'The query must be a JSON object with "operation" and "parameters".' };
  }
  const { operation, parameters = {} } = v as { operation?: unknown; parameters?: unknown };
  if (typeof operation !== 'string') {
    return { error: '"operation" must be a string.' };
  }
  if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) {
    return { error: '"parameters" must be an object.' };
  }
  const extra = Object.keys(v as object).filter((k) => k !== 'operation' && k !== 'parameters');
  if (extra.length > 0) {
    return { error: `Unknown keys: ${extra.join(', ')}. Only "operation" and "parameters" can be edited.` };
  }
  return { operation, parameters: parameters as Record<string, unknown> };
}

/**
 * The query editor is generated from the connector: the operation list comes
 * from its capabilities and the parameter controls from each capability's
 * input schema. Dashboard authors never see HTTP details.
 */
export function QueryEditor({ datasource, query, onChange, onRunQuery }: Props) {
  const styles = useStyles2(getStyles);
  const [dropped, setDropped] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>('builder');
  const [text, setText] = useState('');
  const [jsonError, setJsonError] = useState<string>();
  const capabilities = datasource.capabilities();
  const cap = datasource.capability(query.operation);
  const params = useMemo(() => query.parameters ?? {}, [query.parameters]);
  const errors = cap ? validateObject(cap.inputSchema, withDefaults(cap.inputSchema, params)) : {};

  if (!datasource.connector) {
    return (
      <Alert severity="warning" title="No connector configured">
        Select a connector in the data source settings before writing queries.
      </Alert>
    );
  }

  const options: Array<ComboboxOption<string>> = capabilities.map((c) => ({
    value: c.id,
    label: c.name,
    description: c.description,
  }));

  const run = (q: StudioQuery) => {
    const c = datasource.capability(q.operation);
    if (c && Object.keys(validateObject(c.inputSchema, withDefaults(c.inputSchema, q.parameters))).length === 0) {
      onRunQuery();
    }
  };

  const switchMode = (m: Mode) => {
    if (m === 'json') {
      setText(queryToJSON(query));
      setJsonError(undefined);
    }
    setMode(m);
  };

  const applyJSON = () => {
    const parsed = parseQueryJSON(text);
    if ('error' in parsed) {
      setJsonError(parsed.error);
      return;
    }
    if (parsed.operation && !datasource.capability(parsed.operation)) {
      setJsonError(`Unknown operation "${parsed.operation}".`);
      return;
    }
    setJsonError(undefined);
    const q = { ...query, operation: parsed.operation || undefined, parameters: parsed.parameters };
    onChange(q);
    run(q);
  };

  const selectOperation = (id: string) => {
    const next = datasource.capability(id);
    // Keep parameters the new capability understands; report the rest.
    const { values, dropped: removed } = pruneUnknown(next?.inputSchema, params);
    setDropped(removed);
    const q = { ...query, operation: id, parameters: values };
    onChange(q);
    run(q);
  };

  if (mode === 'json') {
    return (
      <div className={styles.container}>
        <Stack direction="row" justifyContent="flex-end">
          <RadioButtonGroup size="sm" options={modeOptions} value={mode} onChange={switchMode} />
        </Stack>
        <Field
          label="Query JSON"
          htmlFor={`query-json-${query.refId}`}
          description="Edit the operation and its parameters. Changes apply when the editor loses focus."
          invalid={!!jsonError}
          error={jsonError}
        >
          <TextArea
            id={`query-json-${query.refId}`}
            className={styles.json}
            rows={Math.min(20, Math.max(6, text.split('\n').length + 1))}
            value={text}
            spellCheck={false}
            onChange={(e) => setText(e.currentTarget.value)}
            onBlur={applyJSON}
          />
        </Field>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <Stack direction="row" gap={2} alignItems="flex-start" wrap="wrap">
        <Field label="Operation" description={cap?.description} className={styles.operation}>
          <Combobox<string>
            id={`operation-${query.refId}`}
            aria-label="Operation"
            options={options}
            value={query.operation ?? null}
            placeholder="Select an operation"
            onChange={(o) => selectOperation(o.value)}
          />
        </Field>
        {cap && (
          <Stack direction="row" gap={1} alignItems="center">
            {cap.output.format === 'timeseries' && <Badge text="Time series" color="blue" icon="chart-line" />}
            {cap.type === 'resource' && <Badge text="Lookup" color="purple" icon="list-ul" />}
          </Stack>
        )}
        <div className={styles.grow} />
        <RadioButtonGroup size="sm" options={modeOptions} value={mode} onChange={switchMode} />
      </Stack>

      {query.operation && !cap && (
        <Alert severity="error" title="Unknown operation">
          The operation “{query.operation}” is not available in {datasource.connector.metadata.name} v
          {datasource.connector.metadata.version}. Choose another operation.
        </Alert>
      )}
      {cap?.deprecated && (
        <Alert severity="warning" title="Deprecated operation">
          {cap.deprecated.message || 'This operation is deprecated.'}
          {cap.deprecated.replacement &&
            ` Use “${datasource.capability(cap.deprecated.replacement)?.name ?? cap.deprecated.replacement}” instead.`}
        </Alert>
      )}
      {dropped.length > 0 && (
        <Alert severity="info" title="Parameters removed" onRemove={() => setDropped([])}>
          {dropped.join(', ')} {dropped.length === 1 ? 'is' : 'are'} not supported by the selected operation.
        </Alert>
      )}

      {cap && (
        <SchemaForm
          idPrefix={`q-${query.refId}`}
          schema={cap.inputSchema}
          presentation={cap.presentation?.fields}
          values={params}
          errors={errors}
          inline
          loadOptions={(source, values) => datasource.loadOptions(source, values)}
          onChange={(parameters) => onChange({ ...query, parameters })}
          onCommit={(parameters) => run({ ...query, parameters })}
        />
      )}
      {cap && Object.keys(cap.inputSchema?.properties ?? {}).length === 0 && (
        <Text color="secondary" italic>
          This operation has no parameters.
        </Text>
      )}
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  container: css({ display: 'flex', flexDirection: 'column', gap: theme.spacing(1) }),
  operation: css({ minWidth: 320, marginBottom: 0 }),
  grow: css({ flex: 1 }),
  json: css({ fontFamily: theme.typography.fontFamilyMonospace }),
});
