import React, { ReactNode, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Alert, Badge, Button, Field, Spinner, useStyles2 } from '@grafana/ui';
import { Execution, Failure, Row, failures } from './model';

export const stylesFor = (theme: GrafanaTheme2) => {
  const border = theme.colors.border.weak;
  const accent = theme.colors.primary.text;
  return {
    root: css({
      maxWidth: 1560,
      margin: '0 auto',
      padding: theme.spacing(3, 3, 5),
      '@media(max-width: 700px)': { padding: theme.spacing(2) },
    }),
    top: css({
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 12,
      borderBottom: `1px solid ${border}`,
      paddingBottom: 18,
      marginBottom: 22,
    }),
    title: css({ fontWeight: 650, fontSize: 22, margin: 0, letterSpacing: '-.03em' }),
    shell: css({
      display: 'grid',
      gridTemplateColumns: '220px minmax(0,1fr)',
      gap: 28,
      '@media(max-width: 850px)': { gridTemplateColumns: '1fr', gap: 16 },
    }),
    nav: css({
      display: 'flex',
      flexDirection: 'column',
      gap: 15,
      borderRight: `1px solid ${border}`,
      paddingRight: 17,
      '@media(max-width: 850px)': {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit,minmax(134px,1fr))',
        borderRight: 0,
        borderBottom: `1px solid ${border}`,
        paddingBottom: 12,
      },
    }),
    navGroup: css({ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }),
    navTitle: css({ fontSize: 12, color: theme.colors.text.secondary, fontWeight: 600, padding: '5px 9px' }),
    navButton: css({
      color: theme.colors.text.primary,
      border: 0,
      background: 'transparent',
      textAlign: 'left',
      padding: '8px 10px',
      borderRadius: 5,
      cursor: 'pointer',
      '&:hover': { background: theme.colors.action.hover },
      '&[aria-current]': { color: accent, background: theme.colors.action.selected, fontWeight: 600 },
    }),
    content: css({ minWidth: 0 }),
    crumb: css({ color: theme.colors.text.secondary, fontSize: 12, marginBottom: 8 }),
    hero: css({
      padding: '24px 26px',
      border: `1px solid ${border}`,
      borderRadius: 10,
      background: `linear-gradient(128deg,${theme.colors.background.secondary},${theme.colors.background.primary} 76%)`,
      marginBottom: 18,
      '& h2': { fontSize: 28, margin: '0 0 9px', letterSpacing: '-.03em' },
      '& p': { maxWidth: 660, color: theme.colors.text.secondary, marginBottom: 12 },
    }),
    card: css({
      padding: 16,
      borderRadius: 8,
      border: `1px solid ${border}`,
      background: theme.colors.background.secondary,
      minWidth: 0,
      '& h3': { margin: '0 0 10px', fontSize: 16, letterSpacing: '-.012em' },
      '& p': { color: theme.colors.text.secondary, marginBottom: 11, overflowWrap: 'anywhere' },
    }),
    tiles: css({
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,210px),1fr))',
      gap: 12,
      margin: '12px 0',
    }),
    two: css({
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,300px),1fr))',
      gap: 12,
      margin: '12px 0',
    }),
    stack: css({ display: 'grid', gap: 12, alignContent: 'start', minWidth: 0 }),
    row: css({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }),
    controls: css({
      display: 'flex',
      flexWrap: 'wrap',
      gap: 12,
      alignItems: 'flex-end',
      '& > *': { minWidth: 140, maxWidth: '100%' },
    }),
    select: css({
      minHeight: 32,
      padding: '4px 28px 4px 8px',
      maxWidth: '100%',
      width: '100%',
      color: theme.colors.text.primary,
      background: theme.colors.background.primary,
      border: `1px solid ${border}`,
      borderRadius: 4,
      font: 'inherit',
    }),
    table: css({
      overflow: 'auto',
      border: `1px solid ${border}`,
      borderRadius: 6,
      '& table': { width: '100%', borderCollapse: 'collapse', textAlign: 'left' },
      '& th, & td': { whiteSpace: 'nowrap', padding: '8px 12px', borderBottom: `1px solid ${border}` },
      '& th': { color: theme.colors.text.secondary, fontWeight: 600 },
      '& tr:last-child td': { borderBottom: 0 },
    }),
    code: css({
      margin: 0,
      maxHeight: 390,
      overflow: 'auto',
      padding: 12,
      borderRadius: 6,
      background: theme.colors.background.primary,
      border: `1px solid ${border}`,
      fontSize: 12,
    }),
    metric: css({ display: 'block', fontSize: 24, fontWeight: 650 }),
    muted: css({ color: theme.colors.text.secondary, margin: '6px 0' }),
    bar: css({ height: 10, background: theme.colors.primary.main, borderRadius: 4 }),
    graph: css({ overflowX: 'auto', paddingBottom: 6 }),
    node: css({
      border: `1px solid ${border}`,
      borderRadius: 7,
      background: theme.colors.background.primary,
      padding: '9px 12px',
      cursor: 'pointer',
      color: theme.colors.text.primary,
      textAlign: 'left',
      minWidth: 125,
      '&[aria-pressed=true]': {
        borderColor: theme.colors.primary.main,
        background: theme.colors.action.selected,
      },
      '& small': { display: 'block', color: theme.colors.text.secondary },
    }),
    edge: css({ display: 'inline-block', color: accent, margin: '0 5px' }),
  };
};

export function useStudioStyles() {
  return useStyles2(stylesFor);
}

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  const styles = useStudioStyles();
  return (
    <section className={styles.card}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
  placeholder,
  disabled,
}: {
  label: string;
  value: T | '';
  options: Array<T | { value: T; label: string }>;
  onChange(value: T): void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const id = React.useId();
  const styles = useStudioStyles();
  return (
    <Field label={label} htmlFor={id}>
      <select
        id={id}
        className={styles.select}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value as T)}
      >
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((item) =>
          typeof item === 'string' ? (
            <option value={item} key={item}>
              {item}
            </option>
          ) : (
            <option value={item.value} key={item.value}>
              {item.label}
            </option>
          )
        )}
      </select>
    </Field>
  );
}

export function FailurePicker({
  failure,
  setFailure,
}: {
  failure: Failure;
  setFailure(value: Failure): void;
}) {
  return <SelectField label="Simulated condition" value={failure} options={failures} onChange={setFailure} />;
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; severity: 'success' | 'error' }>();
  async function run<T>(action: () => Promise<T>, success?: string): Promise<T | undefined> {
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await action();
      if (success) {
        setNotice({ message: success, severity: 'success' });
      }
      return result;
    } catch (error) {
      setNotice({
        message: error instanceof Error ? error.message : 'The simulated operation failed.',
        severity: 'error',
      });
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { busy, run, notice };
}
export type Action = ReturnType<typeof useAction>;

export function Feedback({ action }: { action: Action }) {
  if (action.busy) {
    return (
      <div role="status">
        <Spinner /> Working…
      </div>
    );
  }
  return action.notice ? <Alert title={action.notice.message} severity={action.notice.severity} /> : null;
}

export function Status({ value }: { value: string }) {
  const color = ['Success', 'Healthy', 'Published', 'Verified'].includes(value)
    ? 'green'
    : ['Failed', 'Degraded', 'Deprecated'].includes(value)
      ? 'red'
      : ['Partial', 'Unverified', 'Draft', 'Inferred'].includes(value)
        ? 'orange'
        : 'blue';
  return <Badge color={color} text={value} />;
}

export function Rows({ rows }: { rows: Row[] }) {
  const styles = useStudioStyles();
  const columns = [...new Set(rows.flatMap(Object.keys))];
  if (!rows.length) {
    return <p className={styles.muted}>No rows matched this run.</p>;
  }
  return (
    <div className={styles.table}>
      <table>
        <thead>
          <tr>
            {columns.map((key) => (
              <th scope="col" key={key}>
                {key}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {columns.map((key) => (
                <td key={key}>{row[key] === undefined ? '—' : String(row[key])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Code({ value }: { value: unknown }) {
  const styles = useStudioStyles();
  return (
    <pre className={styles.code}>{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>
  );
}

export function Result({
  rows,
  initial = 'Table',
}: {
  rows: Row[];
  initial?: 'Table' | 'JSON' | 'Schema' | 'Chart';
}) {
  const styles = useStudioStyles();
  const [mode, setMode] = useState(initial);
  const columns = [...new Set(rows.flatMap(Object.keys))];
  const numberField = columns.find((key) => rows.some((row) => typeof row[key] === 'number'));
  const labelField = columns.find((key) => rows.some((row) => typeof row[key] === 'string'));
  const max = Math.max(1, ...rows.map((row) => Math.abs(Number(numberField ? row[numberField] : 0))));
  return (
    <div className={styles.stack}>
      <div className={styles.row} role="group" aria-label="Preview format">
        {(['Table', 'JSON', 'Schema', 'Chart'] as const).map((choice) => (
          <Button
            key={choice}
            size="sm"
            variant={mode === choice ? 'primary' : 'secondary'}
            aria-pressed={mode === choice}
            onClick={() => setMode(choice)}
          >
            {choice}
          </Button>
        ))}
      </div>
      {mode === 'Table' && <Rows rows={rows} />}
      {mode === 'JSON' && <Code value={rows} />}
      {mode === 'Schema' && (
        <Rows
          rows={columns.map((column) => ({
            name: column,
            type: typeof rows.find((row) => column in row)?.[column],
          }))}
        />
      )}
      {mode === 'Chart' &&
        (numberField ? (
          <div className={styles.stack} aria-label={`Chart of ${numberField}`}>
            {rows.map((row, index) => (
              <div key={index}>
                <span>
                  {labelField ? row[labelField] : index + 1} · {row[numberField]}
                </span>
                <div
                  className={styles.bar}
                  style={{ width: `${(100 * Math.abs(Number(row[numberField]))) / max}%` }}
                />
              </div>
            ))}
          </div>
        ) : (
          <p>No numeric field is available to chart.</p>
        ))}
    </div>
  );
}

export function TraceView({ execution }: { execution: Execution }) {
  const styles = useStudioStyles();
  const span = Math.max(
    1,
    execution.phases.reduce((sum, phase) => sum + phase.ms, 0)
  );
  let start = 0;
  return (
    <div className={styles.stack}>
      <div className={styles.row}>
        <Status value={execution.outcome} />{' '}
        <span>
          {execution.elapsed} ms · {execution.requests} requests · {execution.bytes} B ·{' '}
          {execution.rows.length} rows
        </span>
      </div>
      {execution.error && (
        <Alert title={execution.error} severity={execution.outcome === 'Partial' ? 'warning' : 'error'} />
      )}
      {execution.phases.map((phase) => {
        const left = start;
        start += phase.ms;
        return (
          <div key={phase.name}>
            <span>
              {phase.name} · {phase.ms} ms · {phase.rows} rows
            </span>
            <div
              className={styles.bar}
              style={{
                marginLeft: `${(100 * left) / span}%`,
                width: `${Math.max(1, (100 * phase.ms) / span)}%`,
              }}
            />
          </div>
        );
      })}
    </div>
  );
}

export function download(name: string, body: unknown, type = 'application/json') {
  const content = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
