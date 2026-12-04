import React, { useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { dateMath, GrafanaTheme2, TimeRange, getDefaultTimeRange } from '@grafana/data';
import { PanelRenderer } from '@grafana/runtime';
import {
  Alert,
  Badge,
  Button,
  Combobox,
  Field,
  FieldSet,
  Input,
  RadioButtonGroup,
  SecretInput,
  Stack,
  Text,
  TimeRangeInput,
  useStyles2,
} from '@grafana/ui';

import { api } from '../../api/client';
import { DiagnosticsList } from '../../shared/Diagnostics';
import { formatBytes, formatDuration } from '../../shared/documents';
import { panelData, previewToFrame } from '../../shared/frames';
import { lookupParameters, SchemaForm } from '../../shared/SchemaForm';
import { validateObject, withDefaults } from '../../shared/schema';
import { Connector, ExplainResult, PreviewResult, OptionsSource } from '../../shared/types';
import { useWidth } from '../../shared/useWidth';
import { useEditor } from './context';
import { PlanView } from './PlanView';

interface TestInputs {
  config: Record<string, unknown>;
  secrets: Record<string, string>;
  capability?: string;
  parameters: Record<string, Record<string, unknown>>;
}

// Test inputs live in memory for the page session only and are never saved:
// secrets entered here are sent with each preview request and then discarded.
const sessionInputs = new Map<string, TestInputs>();

function initialInputs(c: Connector): TestInputs {
  return (
    sessionInputs.get(c.metadata.id) ?? {
      config: withDefaults(c.connection.configuration, {}),
      secrets: {},
      capability: c.capabilities.find((x) => !x.disabled)?.id,
      parameters: {},
    }
  );
}

export function PreviewTab() {
  const styles = useStyles2(getStyles);
  const { draft, detail, setDraft, canEdit } = useEditor();
  const [inputs, setInputsState] = useState<TestInputs>(() => initialInputs(draft));
  const [range, setRange] = useState<TimeRange>(getDefaultTimeRange());
  const [result, setResult] = useState<PreviewResult>();
  const [explained, setExplained] = useState<ExplainResult>();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string>();
  const [view, setView] = useState<'table' | 'chart' | 'schema' | 'stats'>('table');
  const [exampleName, setExampleName] = useState('');

  const setInputs = (patch: Partial<TestInputs>) => {
    const next = { ...inputs, ...patch };
    sessionInputs.set(draft.metadata.id, next);
    setInputsState(next);
  };

  const enabled = draft.capabilities.filter((c) => !c.disabled);
  const cap = enabled.find((c) => c.id === inputs.capability);
  const params = cap ? withDefaults(cap.inputSchema, inputs.parameters[cap.id] ?? {}) : {};
  const configErrors = validateObject(draft.connection.configuration, inputs.config);
  const paramErrors = cap ? validateObject(cap.inputSchema, params) : {};
  const missingSecrets = (draft.connection.secrets ?? []).filter((s) => s.required && !inputs.secrets[s.name]);
  const explainable = cap && Object.keys(configErrors).length === 0 && Object.keys(paramErrors).length === 0;
  const ready = explainable && missingSecrets.length === 0;

  const timeRange = () => {
    const from = dateMath.toDateTime(range.raw.from, { roundUp: false }) ?? range.from;
    const to = dateMath.toDateTime(range.raw.to, { roundUp: true }) ?? range.to;
    return { from: from.toISOString(), to: to.toISOString() };
  };

  const explain = async () => {
    if (!cap) {
      return;
    }
    setRunning(true);
    setError(undefined);
    setResult(undefined);
    try {
      setExplained(
        await api.explain(detail.id, {
          definition: draft,
          capabilityId: cap.id,
          parameters: params,
          config: inputs.config,
          timeRange: timeRange(),
        })
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const run = async () => {
    if (!cap) {
      return;
    }
    setRunning(true);
    setError(undefined);
    setExplained(undefined);
    try {
      const res = await api.preview(detail.id, {
        definition: draft,
        capabilityId: cap.id,
        parameters: params,
        config: inputs.config,
        secrets: inputs.secrets,
        timeRange: timeRange(),
      });
      setResult(res);
      if (cap.output.format === 'timeseries' && res.ok && view === 'table') {
        setView('chart');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const saveExample = (capId: string, parameters: Record<string, unknown>) => {
    const name = exampleName.trim();
    if (!name) {
      return;
    }
    setExampleName('');
    setDraft({
      ...draft,
      capabilities: draft.capabilities.map((c) =>
        c.id === capId ? { ...c, examples: [...(c.examples ?? []), { name, parameters }] } : c
      ),
    });
  };

  // Lookups for x-options run through preview too, with the same test inputs.
  const loadOptions = async (source: OptionsSource, values: Record<string, unknown>) => {
    const res = await api.preview(detail.id, {
      definition: draft,
      capabilityId: source.capability,
      parameters: lookupParameters(source, values),
      config: inputs.config,
      secrets: inputs.secrets,
    });
    const options = res.columns.find((c) => c.name === source.valueField)?.values ?? [];
    const labels = res.columns.find((c) => c.name === (source.labelField ?? source.valueField))?.values ?? options;
    return options.map((v, i) => ({ value: String(v), label: String(labels[i] ?? v) }));
  };

  return (
    <div className={styles.layout}>
      <div>
        <FieldSet label="Connection">
          <SchemaForm
            idPrefix="test-config"
            schema={draft.connection.configuration}
            values={inputs.config}
            errors={configErrors}
            onChange={(config) => setInputs({ config })}
          />
          {(draft.connection.secrets ?? []).map((s) => (
            <Field
              key={s.name}
              label={s.title || s.name}
              required={s.required}
              description="Used for this test only; never saved."
            >
              <SecretInput
                id={`test-secret-${s.name}`}
                isConfigured={false}
                value={inputs.secrets[s.name] ?? ''}
                onReset={() => setInputs({ secrets: { ...inputs.secrets, [s.name]: '' } })}
                onChange={(e) => setInputs({ secrets: { ...inputs.secrets, [s.name]: e.currentTarget.value } })}
              />
            </Field>
          ))}
        </FieldSet>
        <FieldSet label="Query">
          <Field label="Capability">
            <Combobox
              id="test-capability"
              options={enabled.map((c) => ({
                value: c.id,
                label: c.name,
                description: `${c.execution.method} ${c.execution.path}`,
              }))}
              value={inputs.capability ?? null}
              onChange={(o) => {
                setInputs({ capability: o.value });
                setResult(undefined);
                setExplained(undefined);
              }}
            />
          </Field>
          {cap && (cap.examples?.length ?? 0) > 0 && (
            <Field label="Examples" description="Fill in the parameters from a documented example.">
              <Stack direction="row" gap={1} wrap="wrap">
                {cap.examples!.map((ex, i) => (
                  <Button
                    key={i}
                    size="sm"
                    variant="secondary"
                    icon="book-open"
                    onClick={() => {
                      setInputs({ parameters: { ...inputs.parameters, [cap.id]: { ...(ex.parameters ?? {}) } } });
                      setResult(undefined);
                    }}
                  >
                    {ex.name}
                  </Button>
                ))}
              </Stack>
            </Field>
          )}
          {cap && (
            <SchemaForm
              idPrefix="test-param"
              schema={cap.inputSchema}
              presentation={cap.presentation?.fields}
              values={params}
              errors={paramErrors}
              loadOptions={loadOptions}
              onChange={(v) => setInputs({ parameters: { ...inputs.parameters, [cap.id]: v } })}
            />
          )}
          <Field label="Time range" description="Available to bindings as context.timeRange.">
            <TimeRangeInput value={range} onChange={setRange} clearable={false} />
          </Field>
          <Stack direction="row" gap={1}>
            <Button icon={running ? 'spinner' : 'play'} disabled={!ready || running} onClick={run}>
              Run test
            </Button>
            <Button
              variant="secondary"
              icon="sitemap"
              disabled={!explainable || running}
              tooltip="Show the request that would be sent, without sending it. Secrets are not needed."
              onClick={explain}
            >
              Explain
            </Button>
            {cap && canEdit && result?.ok && (
              <>
                <Input
                  aria-label="Example name"
                  width={24}
                  placeholder="Example name"
                  value={exampleName}
                  onChange={(e) => setExampleName(e.currentTarget.value)}
                />
                <Button
                  variant="secondary"
                  icon="bookmark"
                  disabled={!exampleName.trim()}
                  tooltip="Adds these parameters to the capability's examples. Save the draft to keep them."
                  onClick={() => saveExample(cap.id, params)}
                >
                  Save as example
                </Button>
              </>
            )}
          </Stack>
          {missingSecrets.length > 0 && (
            <Text color="secondary" element="p">
              Enter {missingSecrets.map((s) => s.title || s.name).join(', ')} to run.
            </Text>
          )}
        </FieldSet>
      </div>
      <div className={styles.results}>
        {error && (
          <Alert severity="error" title="The test could not run">
            {error}
          </Alert>
        )}
        {explained?.error && (
          <Alert severity="error" title={explained.error.message}>
            {explained.error.details?.map((d) => (
              <div key={d}>{d}</div>
            ))}
            <Text color="secondary">Category: {explained.error.category}</Text>
          </Alert>
        )}
        {explained?.plan && <PlanView plan={explained.plan} />}
        {!result && !explained && !error && (
          <Text color="secondary" italic>
            Run a capability to see the rows, field types and request details. Unsaved changes are included.
          </Text>
        )}
        {result && (
          <PreviewResultView
            result={result}
            view={view}
            onView={setView}
            timeseries={cap?.output.format === 'timeseries'}
          />
        )}
      </div>
    </div>
  );
}

export function PreviewResultView({
  result,
  view,
  onView,
  timeseries,
}: {
  result: PreviewResult;
  view: 'table' | 'chart' | 'schema' | 'stats';
  onView: (v: 'table' | 'chart' | 'schema' | 'stats') => void;
  timeseries?: boolean;
}) {
  const styles = useStyles2(getStyles);
  const [ref, width] = useWidth<HTMLDivElement>();
  const data = useMemo(() => panelData([previewToFrame(result)]), [result]);
  const rows = result.stats.rows;
  return (
    <Stack direction="column" gap={1}>
      <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
        {result.ok ? (
          <Badge color="green" icon="check" text="Success" />
        ) : (
          <Badge color="red" icon="exclamation-circle" text={result.error?.category ?? 'error'} />
        )}
        <Text color="secondary">
          {rows} row{rows === 1 ? '' : 's'} · {result.stats.requests} request{result.stats.requests === 1 ? '' : 's'} ·{' '}
          {formatBytes(result.stats.responseBytes)} · {formatDuration(result.stats.durationNs)}
          {result.stats.lastStatus ? ` · HTTP ${result.stats.lastStatus}` : ''}
          {result.stats.retries ? ` · ${result.stats.retries} retr${result.stats.retries === 1 ? 'y' : 'ies'}` : ''}
          {result.stats.throttledNs ? ` · waited ${formatDuration(result.stats.throttledNs)} for the rate limit` : ''}
          {result.stats.cached ? ' · from cache' : ''}
        </Text>
      </Stack>
      {result.error && (
        <Alert severity="error" title={result.error.message}>
          {result.error.details?.map((d) => (
            <div key={d}>{d}</div>
          ))}
          <Text color="secondary">Category: {result.error.category}</Text>
        </Alert>
      )}
      <DiagnosticsList diagnostics={result.diagnostics} />
      {result.notices?.map((n) => (
        <Alert key={n} severity="warning" title={n} />
      ))}
      <RadioButtonGroup
        size="sm"
        options={[
          { label: 'Table', value: 'table' },
          {
            label: 'Chart',
            value: 'chart',
            description: timeseries ? undefined : 'Shown as a time series when the result has a time field',
          },
          { label: 'Fields', value: 'schema' },
          { label: 'Request', value: 'stats' },
        ]}
        value={view}
        onChange={onView}
      />
      <div ref={ref} className={styles.panel}>
        {width > 0 && (view === 'table' || view === 'chart') && (
          <PanelRenderer
            title=""
            pluginId={view === 'chart' ? 'timeseries' : 'table'}
            width={width}
            height={420}
            data={data}
            options={{}}
          />
        )}
        {view === 'schema' && (
          <table className={styles.table} aria-label="Result fields">
            <thead>
              <tr>
                <th>Field</th>
                <th>Type</th>
                <th>Unit</th>
                <th>Sample</th>
              </tr>
            </thead>
            <tbody>
              {result.columns.map((c) => (
                <tr key={c.name}>
                  <td>{c.name}</td>
                  <td>{c.type}</td>
                  <td>{c.unit ?? ''}</td>
                  <td>
                    <code>{JSON.stringify(c.values[0] ?? null)}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {view === 'stats' && (
          <table className={styles.table} aria-label="Execution phases">
            <tbody>
              <tr>
                <th>Execution ID</th>
                <td>
                  <code>{result.stats.executionId}</code>
                </td>
              </tr>
              {result.stats.phases.map((p) => (
                <tr key={p.name}>
                  <th>{p.name}</th>
                  <td>{formatDuration(p.durationNs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Stack>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  layout: css({
    display: 'grid',
    gridTemplateColumns: 'minmax(320px, 420px) 1fr',
    gap: theme.spacing(3),
    alignItems: 'start',
  }),
  results: css({ minWidth: 0 }),
  panel: css({ minHeight: 120, width: '100%' }),
  table: css({
    borderCollapse: 'collapse',
    'th, td': {
      padding: theme.spacing(0.5, 1),
      textAlign: 'left',
      borderBottom: `1px solid ${theme.colors.border.weak}`,
    },
    th: { color: theme.colors.text.secondary, fontWeight: theme.typography.fontWeightMedium },
  }),
});
