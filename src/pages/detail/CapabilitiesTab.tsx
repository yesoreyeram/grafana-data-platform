import React, { useMemo, useState } from 'react';
import { css, cx } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import {
  ComboboxOption,
  Badge,
  Button,
  Combobox,
  Field,
  FieldSet,
  Icon,
  Input,
  RadioButtonGroup,
  Stack,
  Switch,
  Text,
  TextArea,
  useStyles2,
} from '@grafana/ui';

import { blankCapability, withCapability } from '../../shared/connector';
import { DiagnosticsList } from '../../shared/Diagnostics';
import { Capability, Connector, Pagination } from '../../shared/types';
import { BindingsEditor } from './BindingsEditor';
import { diagnosticsAt, useEditor } from './context';
import { OutputFieldsEditor } from './OutputEditor';
import { PropertiesEditor } from './PropertiesEditor';

/** Expressions a binding may use: input parameters, settings and the time range. */
export function bindingSources(connector: Connector, cap: Capability): Array<ComboboxOption<string>> {
  const input = Object.keys(cap.inputSchema?.properties ?? {}).map((p) => ({
    value: `input.${p}`,
    label: `Parameter: ${p}`,
    description: `input.${p}`,
  }));
  const conn = Object.keys(connector.connection.configuration?.properties ?? {})
    .filter((p) => p !== 'baseURL')
    .map((p) => ({ value: `connection.${p}`, label: `Setting: ${p}`, description: `connection.${p}` }));
  const time = ['from', 'to', 'fromMs', 'toMs', 'fromUnix', 'toUnix'].map((p) => ({
    value: `context.timeRange.${p}`,
    label: `Time range: ${p}`,
    description: p.endsWith('Ms') ? 'Epoch milliseconds' : p.endsWith('Unix') ? 'Epoch seconds' : 'RFC 3339',
  }));
  return [...input, ...conn, ...time];
}

/** `{name}` placeholders in a request path. */
export function pathPlaceholders(path: string): string[] {
  return [...path.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]);
}

export function CapabilitiesTab() {
  const styles = useStyles2(getStyles);
  const { draft, setDraft, canEdit, diagnostics } = useEditor();
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, draft.capabilities.length - 1);
  const cap = draft.capabilities[index];

  const add = () => {
    let i = draft.capabilities.length + 1;
    while (draft.capabilities.some((c) => c.id === `operation${i}`)) {
      i++;
    }
    setDraft({
      ...draft,
      capabilities: [...draft.capabilities, { ...blankCapability(`operation${i}`), name: `Operation ${i}` }],
    });
    setSelected(draft.capabilities.length);
  };

  const remove = (i: number) => {
    setDraft({ ...draft, capabilities: draft.capabilities.filter((_, j) => j !== i) });
    setSelected(Math.max(0, i - 1));
  };

  return (
    <div className={styles.layout}>
      <nav aria-label="Capabilities" className={styles.nav}>
        {draft.capabilities.map((c, i) => {
          const errs = diagnosticsAt(diagnostics, `capabilities[${i}]`).filter((d) => d.severity === 'error').length;
          return (
            <button
              key={`${c.id}-${i}`}
              type="button"
              className={cx(styles.item, i === index && styles.active)}
              onClick={() => setSelected(i)}
            >
              <Stack direction="row" gap={1} alignItems="center" justifyContent="space-between">
                <span className={c.disabled ? styles.disabled : undefined}>{c.name}</span>
                <span>
                  {errs > 0 && <Icon name="exclamation-circle" className={styles.error} title={`${errs} errors`} />}
                  {c.type === 'resource' && <Icon name="list-ul" title="Lookup" />}
                  {c.output.format === 'timeseries' && <Icon name="chart-line" title="Time series" />}
                </span>
              </Stack>
              <code className={styles.path}>
                {c.execution.method} {c.execution.path}
              </code>
            </button>
          );
        })}
        {canEdit && (
          <Button variant="secondary" size="sm" icon="plus" fill="text" onClick={add}>
            Add capability
          </Button>
        )}
      </nav>
      <div className={styles.editor}>
        {cap ? (
          <CapabilityEditor
            key={index}
            index={index}
            cap={cap}
            onChange={(c) => setDraft(withCapability(draft, index, c))}
            onRemove={() => remove(index)}
          />
        ) : (
          <Text color="secondary">This connector has no capabilities yet.</Text>
        )}
      </div>
    </div>
  );
}

function CapabilityEditor({
  index,
  cap,
  onChange,
  onRemove,
}: {
  index: number;
  cap: Capability;
  onChange: (c: Capability) => void;
  onRemove: () => void;
}) {
  const { draft, canEdit, diagnostics } = useEditor();
  const sources = useMemo(() => bindingSources(draft, cap), [draft, cap]);
  const exec = cap.execution;
  const pag: Pagination = exec.pagination ?? { type: 'none' };
  const set = (patch: Partial<Capability>) => onChange({ ...cap, ...patch });
  const setExec = (patch: Partial<Capability['execution']>) => set({ execution: { ...exec, ...patch } });
  const setPag = (patch: Partial<Pagination>) => setExec({ pagination: { ...pag, ...patch } });
  const setOutput = (patch: Partial<Capability['output']>) => set({ output: { ...cap.output, ...patch } });
  const setPolicy = (patch: Partial<NonNullable<Capability['policy']>>) =>
    set({ policy: { readOnly: true, ...cap.policy, ...patch } });
  const placeholders = pathPlaceholders(exec.path);
  const otherCaps = draft.capabilities.filter((c) => c.id !== cap.id).map((c) => ({ value: c.id, label: c.name }));

  return (
    <Stack direction="column" gap={2}>
      <DiagnosticsList diagnostics={diagnosticsAt(diagnostics, `capabilities[${index}]`)} />
      <FieldSet label="General" disabled={!canEdit}>
        <Stack direction="row" gap={2} wrap="wrap" alignItems="flex-end">
          <Field label="Name" noMargin>
            <Input id="cap-name" width={36} value={cap.name} onChange={(e) => set({ name: e.currentTarget.value })} />
          </Field>
          <Field label="Identifier" description="Stored in saved queries." noMargin>
            <Input id="cap-id" width={28} value={cap.id} onChange={(e) => set({ id: e.currentTarget.value })} />
          </Field>
          <Field label="Kind" noMargin>
            <RadioButtonGroup
              options={
                [
                  { label: 'Query', value: 'query', description: 'Returns data for panels' },
                  { label: 'Lookup', value: 'resource', description: 'Provides values for dropdowns and variables' },
                ] as Array<{ label: string; value: Capability['type']; description: string }>
              }
              value={cap.type}
              disabled={!canEdit}
              onChange={(type) => set({ type })}
            />
          </Field>
          <Field label="Enabled" noMargin>
            <Switch
              id="cap-enabled"
              value={!cap.disabled}
              onChange={(e) => set({ disabled: !e.currentTarget.checked || undefined })}
            />
          </Field>
        </Stack>
        <Field label="Description">
          <TextArea
            id="cap-description"
            rows={2}
            value={cap.description ?? ''}
            onChange={(e) => set({ description: e.currentTarget.value || undefined })}
          />
        </Field>
        <Stack direction="row" gap={2} alignItems="flex-end">
          <Field label="Deprecated" noMargin>
            <Switch
              id="cap-deprecated"
              value={Boolean(cap.deprecated)}
              onChange={(e) => set({ deprecated: e.currentTarget.checked ? { message: '' } : undefined })}
            />
          </Field>
          {cap.deprecated && (
            <>
              <Field label="Message" noMargin>
                <Input
                  id="cap-deprecated-message"
                  width={40}
                  value={cap.deprecated.message ?? ''}
                  onChange={(e) => set({ deprecated: { ...cap.deprecated, message: e.currentTarget.value } })}
                />
              </Field>
              <Field label="Replacement" noMargin>
                <Combobox
                  id="cap-replacement"
                  width={28}
                  isClearable
                  options={otherCaps}
                  value={cap.deprecated.replacement ?? null}
                  onChange={(o) => set({ deprecated: { ...cap.deprecated, replacement: o?.value } })}
                />
              </Field>
            </>
          )}
        </Stack>
      </FieldSet>

      <FieldSet label="Parameters" disabled={!canEdit}>
        <Text color="secondary" element="p">
          What dashboard authors fill in. Each parameter becomes a control in the query editor.
        </Text>
        <PropertiesEditor
          idPrefix={`cap-${index}-input`}
          schema={cap.inputSchema}
          disabled={!canEdit}
          addLabel="Add parameter"
          onChange={(inputSchema) => set({ inputSchema })}
        />
      </FieldSet>

      <FieldSet label="Request" disabled={!canEdit}>
        <Stack direction="row" gap={1} alignItems="flex-end">
          <Badge text="GET" color="blue" />
          <Field label="Path" description="Relative to the base URL. Use {name} for path parameters." noMargin>
            <Input
              id="cap-path"
              width={60}
              value={exec.path}
              onChange={(e) => setExec({ path: e.currentTarget.value })}
            />
          </Field>
        </Stack>
        {placeholders.length > 0 && (
          <Field label="Path parameters">
            <BindingsEditor
              label="Path parameters"
              fixedNames={placeholders}
              bindings={exec.pathParameters}
              sources={sources}
              disabled={!canEdit}
              onChange={(pathParameters) => setExec({ pathParameters })}
            />
          </Field>
        )}
        <Field label="Query parameters">
          <BindingsEditor
            label="Query parameters"
            bindings={exec.queryParameters}
            sources={sources}
            disabled={!canEdit}
            onChange={(queryParameters) => setExec({ queryParameters })}
          />
        </Field>
        <Field label="Headers" description="Authorization and hop-by-hop headers cannot be set here.">
          <BindingsEditor
            label="Headers"
            bindings={exec.headers}
            sources={sources}
            disabled={!canEdit}
            onChange={(headers) => setExec({ headers })}
          />
        </Field>
      </FieldSet>

      <FieldSet label="Pagination" disabled={!canEdit}>
        <RadioButtonGroup
          disabled={!canEdit}
          options={
            [
              { label: 'None', value: 'none' },
              { label: 'Page number', value: 'page' },
              { label: 'Offset', value: 'offset' },
              { label: 'Cursor', value: 'cursor' },
            ] as Array<{ label: string; value: Pagination['type'] }>
          }
          value={pag.type}
          onChange={(type) =>
            setExec({
              pagination:
                type === 'none' ? undefined : { type, param: type === 'cursor' ? 'cursor' : type, maxPages: 10 },
            })
          }
        />
        {pag.type !== 'none' && (
          <Stack direction="row" gap={2} wrap="wrap">
            <Field
              label={
                pag.type === 'cursor' ? 'Cursor parameter' : `${pag.type === 'page' ? 'Page' : 'Offset'} parameter`
              }
            >
              <Input
                id="pag-param"
                width={18}
                value={pag.param ?? ''}
                onChange={(e) => setPag({ param: e.currentTarget.value })}
              />
            </Field>
            <Field label="Page size parameter">
              <Input
                id="pag-size-param"
                width={18}
                value={pag.sizeParam ?? ''}
                onChange={(e) => setPag({ sizeParam: e.currentTarget.value || undefined })}
              />
            </Field>
            <Field label="Page size">
              <Input
                id="pag-size"
                type="number"
                width={12}
                value={pag.size ?? ''}
                onChange={(e) => setPag({ size: e.currentTarget.value ? Number(e.currentTarget.value) : undefined })}
              />
            </Field>
            {pag.type === 'cursor' && (
              <Field label="Next cursor (JSONPath)">
                <Input
                  id="pag-cursor"
                  width={24}
                  value={pag.cursorPath ?? ''}
                  onChange={(e) => setPag({ cursorPath: e.currentTarget.value })}
                />
              </Field>
            )}
            <Field label="Maximum pages">
              <Input
                id="pag-max"
                type="number"
                width={12}
                value={pag.maxPages ?? ''}
                onChange={(e) =>
                  setPag({ maxPages: e.currentTarget.value ? Number(e.currentTarget.value) : undefined })
                }
              />
            </Field>
          </Stack>
        )}
      </FieldSet>

      <FieldSet label="Result" disabled={!canEdit}>
        <Stack direction="row" gap={2} wrap="wrap">
          <Field label="Format">
            <RadioButtonGroup
              disabled={!canEdit}
              options={
                [
                  { label: 'Table', value: 'table' },
                  { label: 'Time series', value: 'timeseries' },
                ] as Array<{ label: string; value: Capability['output']['format'] }>
              }
              value={cap.output.format}
              onChange={(format) => setOutput({ format })}
            />
          </Field>
          <Field
            label="Records (JSONPath)"
            description="Where the list of records is in the response, for example $.items[*]."
          >
            <Input
              id="out-extraction"
              width={30}
              value={cap.output.extraction.expression}
              onChange={(e) => setOutput({ extraction: { type: 'jsonpath', expression: e.currentTarget.value } })}
            />
          </Field>
        </Stack>
        <OutputFieldsEditor
          fields={cap.output.fields}
          disabled={!canEdit}
          onChange={(fields) => setOutput({ fields })}
        />
      </FieldSet>

      <FieldSet label="Limits" disabled={!canEdit}>
        <Stack direction="row" gap={2}>
          <Field label="Timeout" description="Up to 60s.">
            <Input
              id="pol-timeout"
              width={12}
              placeholder="10s"
              value={cap.policy?.timeout ?? ''}
              onChange={(e) => setPolicy({ timeout: e.currentTarget.value || undefined })}
            />
          </Field>
          <Field label="Maximum rows">
            <Input
              id="pol-rows"
              type="number"
              width={14}
              placeholder="10000"
              value={cap.policy?.maxRows ?? ''}
              onChange={(e) =>
                setPolicy({ maxRows: e.currentTarget.value ? Number(e.currentTarget.value) : undefined })
              }
            />
          </Field>
          <Field label="Maximum requests">
            <Input
              id="pol-requests"
              type="number"
              width={14}
              placeholder="10"
              value={cap.policy?.maxRequests ?? ''}
              onChange={(e) =>
                setPolicy({ maxRequests: e.currentTarget.value ? Number(e.currentTarget.value) : undefined })
              }
            />
          </Field>
          <Field label="Retries" description="Of connection errors and HTTP 429, 502–504. 0–3.">
            <Input
              id="pol-retries"
              type="number"
              min={0}
              max={3}
              width={12}
              placeholder="2"
              value={cap.policy?.retry?.maxRetries ?? ''}
              onChange={(e) =>
                setPolicy({
                  retry: e.currentTarget.value ? { maxRetries: Number(e.currentTarget.value) } : undefined,
                })
              }
            />
          </Field>
          <Field label="Cache for" description="Reuse identical results per data source, up to 5m. Empty: no caching.">
            <Input
              id="pol-cache"
              width={12}
              placeholder="30s"
              value={cap.policy?.cacheTTL ?? ''}
              onChange={(e) => setPolicy({ cacheTTL: e.currentTarget.value || undefined })}
            />
          </Field>
        </Stack>
      </FieldSet>

      {canEdit && (
        <div>
          <Button variant="destructive" fill="outline" icon="trash-alt" onClick={onRemove}>
            Remove capability
          </Button>
        </div>
      )}
    </Stack>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  layout: css({
    display: 'grid',
    gridTemplateColumns: 'minmax(220px, 280px) 1fr',
    gap: theme.spacing(3),
    alignItems: 'start',
  }),
  nav: css({
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(0.5),
    position: 'sticky',
    top: theme.spacing(8),
  }),
  item: css({
    all: 'unset',
    cursor: 'pointer',
    padding: theme.spacing(1),
    borderRadius: theme.shape.radius.default,
    border: `1px solid ${theme.colors.border.weak}`,
    '&:hover': { background: theme.colors.action.hover },
    '&:focus-visible': { outline: `2px solid ${theme.colors.primary.main}` },
  }),
  active: css({ borderColor: theme.colors.primary.border, background: theme.colors.action.selected }),
  disabled: css({ color: theme.colors.text.disabled, textDecoration: 'line-through' }),
  path: css({ fontSize: theme.typography.sm.fontSize, color: theme.colors.text.secondary, wordBreak: 'break-all' }),
  error: css({ color: theme.colors.error.text }),
  editor: css({ minWidth: 0 }),
});
