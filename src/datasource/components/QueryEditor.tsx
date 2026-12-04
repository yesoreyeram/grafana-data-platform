import React, { useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2, QueryEditorProps } from '@grafana/data';
import {
  Alert,
  Badge,
  Combobox,
  ComboboxOption,
  Field,
  Stack,
  Text,
  Toggletip,
  IconButton,
  useStyles2,
} from '@grafana/ui';

import { DataSource } from '../datasource';
import { StudioOptions, StudioQuery } from '../types';
import { SchemaForm } from '../../shared/SchemaForm';
import { pruneUnknown, validateObject, withDefaults } from '../../shared/schema';

type Props = QueryEditorProps<DataSource, StudioQuery, StudioOptions>;

/**
 * The query editor is generated from the connector: the operation list comes
 * from its capabilities and the parameter controls from each capability's
 * input schema. Dashboard authors never see HTTP details.
 */
export function QueryEditor({ datasource, query, onChange, onRunQuery }: Props) {
  const styles = useStyles2(getStyles);
  const [dropped, setDropped] = useState<string[]>([]);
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

  const selectOperation = (id: string) => {
    const next = datasource.capability(id);
    // Keep parameters the new capability understands; report the rest.
    const { values, dropped: removed } = pruneUnknown(next?.inputSchema, params);
    setDropped(removed);
    const q = { ...query, operation: id, parameters: values };
    onChange(q);
    run(q);
  };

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
            <Toggletip
              title="Query definition"
              content={
                <pre className={styles.raw}>
                  {JSON.stringify({ operation: query.operation, parameters: params }, null, 2)}
                </pre>
              }
            >
              <IconButton name="brackets-curly" tooltip="Show query definition" />
            </Toggletip>
          </Stack>
        )}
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
  raw: css({ margin: 0, fontSize: theme.typography.sm.fontSize }),
});
