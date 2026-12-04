import React from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Button, Checkbox, Combobox, IconButton, Input, Stack, useStyles2 } from '@grafana/ui';

import { FieldType, OutputField } from '../../shared/types';

const fieldTypes: Array<{ value: FieldType; label: string }> = [
  { value: 'string', label: 'Text' },
  { value: 'int64', label: 'Integer' },
  { value: 'float64', label: 'Number' },
  { value: 'boolean', label: 'Boolean' },
  { value: 'time', label: 'Time' },
];

/** Edits the typed fields extracted from each record. */
export function OutputFieldsEditor({
  fields,
  onChange,
  disabled,
}: {
  fields: OutputField[];
  onChange: (f: OutputField[]) => void;
  disabled?: boolean;
}) {
  const styles = useStyles2(getStyles);
  const set = (i: number, patch: Partial<OutputField>) =>
    onChange(fields.map((f, j) => (i === j ? { ...f, ...patch } : f)));
  const move = (i: number, d: number) => {
    const next = [...fields];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <Stack direction="column" gap={1}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Field</th>
            <th>Source (JSONPath)</th>
            <th>Type</th>
            <th>Time format</th>
            <th>Unit</th>
            <th>Nullable</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {fields.map((f, i) => (
            <tr key={i}>
              <td>
                <Input
                  aria-label="Field name"
                  value={f.name}
                  disabled={disabled}
                  onChange={(e) => set(i, { name: e.currentTarget.value })}
                />
              </td>
              <td>
                <Input
                  aria-label={`${f.name} source`}
                  value={f.source}
                  disabled={disabled}
                  className={styles.mono}
                  onChange={(e) => set(i, { source: e.currentTarget.value })}
                />
              </td>
              <td>
                <Combobox
                  aria-label={`${f.name} type`}
                  width={14}
                  options={fieldTypes}
                  value={f.type}
                  disabled={disabled}
                  onChange={(o) => set(i, { type: o.value, format: o.value === 'time' ? f.format : undefined })}
                />
              </td>
              <td>
                {f.type === 'time' && (
                  <Combobox
                    aria-label={`${f.name} format`}
                    width={18}
                    createCustomValue
                    disabled={disabled}
                    options={[
                      { value: 'rfc3339', label: 'RFC 3339' },
                      { value: 'unix', label: 'Unix seconds' },
                      { value: 'unixms', label: 'Unix milliseconds' },
                    ]}
                    value={f.format ?? 'rfc3339'}
                    onChange={(o) => set(i, { format: o.value })}
                  />
                )}
              </td>
              <td>
                <Input
                  aria-label={`${f.name} unit`}
                  width={10}
                  value={f.unit ?? ''}
                  disabled={disabled}
                  onChange={(e) => set(i, { unit: e.currentTarget.value || undefined })}
                />
              </td>
              <td className={styles.center}>
                <Checkbox
                  aria-label={`${f.name} nullable`}
                  value={Boolean(f.nullable)}
                  disabled={disabled}
                  onChange={(e) => set(i, { nullable: e.currentTarget.checked || undefined })}
                />
              </td>
              <td>
                {!disabled && (
                  <Stack direction="row" gap={0}>
                    <IconButton name="arrow-up" tooltip="Move up" disabled={i === 0} onClick={() => move(i, -1)} />
                    <IconButton
                      name="arrow-down"
                      tooltip="Move down"
                      disabled={i === fields.length - 1}
                      onClick={() => move(i, 1)}
                    />
                    <IconButton
                      name="trash-alt"
                      tooltip="Remove field"
                      onClick={() => onChange(fields.filter((_, j) => j !== i))}
                    />
                  </Stack>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!disabled && (
        <div>
          <Button
            size="sm"
            variant="secondary"
            icon="plus"
            onClick={() =>
              onChange([...fields, { name: `field${fields.length + 1}`, source: '$.', type: 'string', nullable: true }])
            }
          >
            Add field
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
  mono: css({ input: { fontFamily: theme.typography.fontFamilyMonospace } }),
  center: css({ textAlign: 'center' }),
});
