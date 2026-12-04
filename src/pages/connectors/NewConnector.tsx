import React, { useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { locationService } from '@grafana/runtime';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Field,
  FileUpload,
  Input,
  Stack,
  Tab,
  TabContent,
  TabsBar,
  Text,
  TextArea,
  useStyles2,
} from '@grafana/ui';

import { ApiError, api } from '../../api/client';
import { connectorUrl } from '../../constants';
import { blankConnector, slugify } from '../../shared/connector';
import { DiagnosticsList } from '../../shared/Diagnostics';
import { useLoader, useStudioSettings } from '../../shared/hooks';
import { Diagnostic, DiscoveryResult } from '../../shared/types';

type Source = 'openapi' | 'import' | 'blank';

export function NewConnector() {
  const [source, setSource] = useState<Source>('openapi');
  return (
    <Stack direction="column" gap={2}>
      <TabsBar>
        <Tab
          label="From OpenAPI"
          icon="file-alt"
          active={source === 'openapi'}
          onChangeTab={() => setSource('openapi')}
        />
        <Tab
          label="Import definition"
          icon="upload"
          active={source === 'import'}
          onChangeTab={() => setSource('import')}
        />
        <Tab label="Blank connector" icon="pen" active={source === 'blank'} onChangeTab={() => setSource('blank')} />
      </TabsBar>
      <TabContent>
        {source === 'openapi' && <FromOpenAPI />}
        {source === 'import' && <ImportDefinition />}
        {source === 'blank' && <Blank />}
      </TabContent>
    </Stack>
  );
}

function errorDiagnostics(e: unknown): { message: string; diagnostics: Diagnostic[] } {
  if (e instanceof ApiError) {
    return { message: e.message, diagnostics: e.diagnostics };
  }
  return { message: (e as Error).message, diagnostics: [] };
}

/** Paste or upload an OpenAPI document, or start from a bundled example. */
function FromOpenAPI() {
  const styles = useStyles2(getStyles);
  const examples = useLoader(() => api.examples());
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; diagnostics: Diagnostic[] }>();
  const [result, setResult] = useState<DiscoveryResult>();
  const [docURL, setDocURL] = useState('');
  const allowedURLs = useStudioSettings()?.discovery?.allowedURLs ?? [];

  const run = async (call: () => Promise<DiscoveryResult>) => {
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    try {
      setResult(await call());
    } catch (e) {
      setError(errorDiagnostics(e));
    } finally {
      setBusy(false);
    }
  };
  const discover = (text = content) => run(() => api.discoverOpenAPI(text));

  const loadExample = async (id: string) => {
    const doc = await api.example(id, 'openapi');
    setContent(doc.content);
    discover(doc.content);
  };

  if (result) {
    return <ReviewDiscovery result={result} onBack={() => setResult(undefined)} />;
  }

  return (
    <Stack direction="column" gap={2}>
      <Text element="h3">1. Provide an OpenAPI 3 document</Text>
      <Text color="secondary">
        The document is parsed on the server. Only GET operations become capabilities and every operation is read-only.
      </Text>
      {examples.value && examples.value.length > 0 && (
        <div className={styles.examples}>
          {examples.value.map((ex) => (
            <Card key={ex.id} noMargin onClick={() => loadExample(ex.id)}>
              <Card.Heading>{ex.name}</Card.Heading>
              <Card.Description>{ex.description}</Card.Description>
              <Card.Tags>
                <Badge text="Example" color="purple" icon="book-open" />
              </Card.Tags>
            </Card>
          ))}
        </div>
      )}
      {allowedURLs.length > 0 && (
        <Field
          label="Import from URL"
          htmlFor="openapi-url"
          description={`Approved by your administrator: ${allowedURLs.join(', ')}. The document is downloaded by Grafana without credentials.`}
          noMargin
        >
          <Stack direction="row" gap={1}>
            <Input
              id="openapi-url"
              width={70}
              value={docURL}
              placeholder={allowedURLs[0].endsWith('/') ? `${allowedURLs[0]}openapi.json` : allowedURLs[0]}
              onChange={(e) => setDocURL(e.currentTarget.value)}
            />
            <Button
              variant="secondary"
              icon={busy ? 'spinner' : 'cloud-download'}
              disabled={!docURL.trim() || busy}
              onClick={() => run(() => api.discoverOpenAPIFromURL(docURL.trim()))}
            >
              Import
            </Button>
          </Stack>
        </Field>
      )}
      <Field label="OpenAPI document" description="JSON or YAML, up to 5 MiB." noMargin>
        <TextArea
          id="openapi-document"
          className={styles.code}
          rows={16}
          value={content}
          placeholder="openapi: 3.1.0"
          onChange={(e) => setContent(e.currentTarget.value)}
        />
      </Field>
      <Stack direction="row" gap={2}>
        <FileUpload
          accept=".json,.yaml,.yml"
          size="md"
          onFileUpload={({ currentTarget }) => {
            const file = currentTarget.files?.[0];
            file?.text().then(setContent);
          }}
        >
          Upload file
        </FileUpload>
        <Button icon={busy ? 'spinner' : 'search'} disabled={!content.trim() || busy} onClick={() => discover()}>
          Discover operations
        </Button>
      </Stack>
      {error && (
        <>
          <Alert severity="error" title="Discovery failed">
            {error.message}
          </Alert>
          <DiagnosticsList diagnostics={error.diagnostics} />
        </>
      )}
    </Stack>
  );
}

/** Second step: choose operations, name the connector, create the draft. */
function ReviewDiscovery({ result, onBack }: { result: DiscoveryResult; onBack: () => void }) {
  const styles = useStyles2(getStyles);
  const draft = result.connectorDraft;
  const supported = result.operations.filter((o) => o.supported);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(supported.map((o) => o.id)));
  const [name, setName] = useState(draft.metadata.name);
  const [id, setId] = useState(draft.metadata.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; diagnostics: Diagnostic[] }>();

  const toggle = (opId: string) =>
    setSelected((s) => {
      const next = new Set(s);
      next.has(opId) ? next.delete(opId) : next.add(opId);
      return next;
    });

  const create = async () => {
    setBusy(true);
    setError(undefined);
    try {
      // Unselected operations are kept but disabled, so they can be enabled later.
      const capabilities = draft.capabilities.map((c) => ({ ...c, disabled: !selected.has(c.id) || undefined }));
      const detail = await api.createConnector({ ...draft, metadata: { ...draft.metadata, id, name }, capabilities });
      locationService.push(connectorUrl(detail.id));
    } catch (e) {
      setError(errorDiagnostics(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack direction="column" gap={2}>
      <Text element="h3">2. Review what was discovered</Text>
      <Stack direction="row" gap={2} wrap="wrap">
        <Field label="Name" noMargin>
          <Input id="connector-name" width={40} value={name} onChange={(e) => setName(e.currentTarget.value)} />
        </Field>
        <Field
          label="Identifier"
          description="Lower case letters, digits and hyphens. Cannot be changed later."
          noMargin
        >
          <Input id="connector-id" width={40} value={id} onChange={(e) => setId(slugify(e.currentTarget.value))} />
        </Field>
      </Stack>
      <Stack direction="row" gap={4} wrap="wrap">
        <div>
          <Text weight="medium">Servers</Text>
          <ul className={styles.plain}>
            {(result.servers ?? []).length === 0 ? <li>None declared; set the base URL on the data source.</li> : null}
            {result.servers?.map((s) => (
              <li key={s}>
                <code>{s}</code>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <Text weight="medium">Authentication</Text>
          <ul className={styles.plain}>
            {(result.authSchemes ?? []).length === 0 ? <li>No security schemes declared.</li> : null}
            {result.authSchemes?.map((a) => (
              <li key={a.name}>
                {a.name}: {a.type} {a.detail && <Text color="secondary">({a.detail})</Text>}{' '}
                {a.supported ? <Badge text="Supported" color="green" /> : <Badge text="Not supported" color="orange" />}
              </li>
            ))}
          </ul>
        </div>
      </Stack>
      <DiagnosticsList diagnostics={result.diagnostics} title="Discovery notes" />
      <table className={styles.table} aria-label="Operations">
        <thead>
          <tr>
            <th />
            <th>Operation</th>
            <th>Endpoint</th>
            <th>Parameters</th>
            <th>Fields</th>
          </tr>
        </thead>
        <tbody>
          {result.operations.map((o) => (
            <tr key={`${o.method} ${o.path}`} className={o.supported ? undefined : styles.muted}>
              <td>
                <Checkbox
                  aria-label={`Include ${o.name}`}
                  disabled={!o.supported}
                  value={o.supported && selected.has(o.id)}
                  onChange={() => toggle(o.id)}
                />
              </td>
              <td>
                <div>{o.name}</div>
                {!o.supported && <Text color="warning">{(o.reasons ?? []).join('; ')}</Text>}
              </td>
              <td>
                <Badge text={o.method} color={o.method === 'GET' ? 'blue' : 'darkgrey'} /> <code>{o.path}</code>
              </td>
              <td>{(o.parameters ?? []).map((p) => `${p.name}${p.required ? '*' : ''}`).join(', ') || '—'}</td>
              <td>{o.supported ? o.fields : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {error && (
        <>
          <Alert severity="error" title="Could not create the connector">
            {error.message}
          </Alert>
          <DiagnosticsList diagnostics={error.diagnostics} />
        </>
      )}
      <Stack direction="row" gap={2}>
        <Button variant="secondary" icon="arrow-left" onClick={onBack}>
          Back
        </Button>
        <Button
          icon={busy ? 'spinner' : 'plus'}
          disabled={busy || selected.size === 0 || !id || !name}
          onClick={create}
        >
          Create draft with {selected.size} capabilit{selected.size === 1 ? 'y' : 'ies'}
        </Button>
      </Stack>
    </Stack>
  );
}

function ImportDefinition() {
  const styles = useStyles2(getStyles);
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; diagnostics: Diagnostic[] }>();
  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const detail = await api.importConnector(content);
      locationService.push(connectorUrl(detail.id));
    } catch (e) {
      setError(errorDiagnostics(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack direction="column" gap={2}>
      <Text color="secondary">
        Import a connector definition exported from Data Studio. It is validated and stored as a new draft; versions are
        never imported as published.
      </Text>
      <Field label="Connector definition" description="JSON or YAML." noMargin>
        <TextArea
          id="import-content"
          className={styles.code}
          rows={16}
          value={content}
          onChange={(e) => setContent(e.currentTarget.value)}
        />
      </Field>
      <Stack direction="row" gap={2}>
        <FileUpload
          accept=".json,.yaml,.yml"
          onFileUpload={({ currentTarget }) => currentTarget.files?.[0]?.text().then(setContent)}
        >
          Upload file
        </FileUpload>
        <Button icon={busy ? 'spinner' : 'upload'} disabled={!content.trim() || busy} onClick={submit}>
          Import
        </Button>
      </Stack>
      {error && (
        <>
          <Alert severity="error" title="Import failed">
            {error.message}
          </Alert>
          <DiagnosticsList diagnostics={error.diagnostics} />
        </>
      )}
    </Stack>
  );
}

function Blank() {
  const [name, setName] = useState('');
  const id = useMemo(() => slugify(name), [name]);
  const [error, setError] = useState<string>();
  const create = async () => {
    try {
      const detail = await api.createConnector(blankConnector(id, name));
      locationService.push(connectorUrl(detail.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Stack direction="column" gap={2}>
      <Text color="secondary">
        Start from a connector with a base URL setting and one example operation, then define capabilities by hand.
      </Text>
      <Field label="Name" description={id ? `Identifier: ${id}` : undefined} noMargin>
        <Input id="blank-name" width={40} value={name} onChange={(e) => setName(e.currentTarget.value)} />
      </Field>
      {error && <Alert severity="error" title={error} />}
      <div>
        <Button icon="plus" disabled={!id} onClick={create}>
          Create draft
        </Button>
      </div>
    </Stack>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  examples: css({
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
    gap: theme.spacing(1),
  }),
  code: css({ fontFamily: theme.typography.fontFamilyMonospace }),
  plain: css({ listStyle: 'none', padding: 0, margin: theme.spacing(0.5, 0, 0) }),
  muted: css({ opacity: 0.7 }),
  table: css({
    width: '100%',
    borderCollapse: 'collapse',
    'th, td': {
      padding: theme.spacing(0.75, 1),
      borderBottom: `1px solid ${theme.colors.border.weak}`,
      textAlign: 'left',
      verticalAlign: 'top',
    },
    th: { color: theme.colors.text.secondary, fontWeight: theme.typography.fontWeightMedium },
  }),
});
