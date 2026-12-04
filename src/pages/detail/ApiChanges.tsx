import React, { useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import {
  Alert,
  Badge,
  BadgeColor,
  Button,
  Field,
  FieldSet,
  FileUpload,
  Input,
  Stack,
  Text,
  useStyles2,
} from '@grafana/ui';

import { api } from '../../api/client';
import { DiagnosticsList } from '../../shared/Diagnostics';
import { Capability, Connector, DiscoveryChange, RediscoveryResult } from '../../shared/types';
import { useEditor } from './context';

const severityColor: Record<DiscoveryChange['severity'], BadgeColor> = {
  breaking: 'red',
  warning: 'orange',
  info: 'blue',
};

/**
 * Adds rediscovered operations to a draft, disabled, so that nothing changes
 * for data sources until someone reviews and enables them.
 */
export function withNewCapabilities(
  draft: Connector,
  added: Capability[],
  discovery?: Connector['discovery']
): Connector {
  const existing = new Set(draft.capabilities.map((c) => c.id));
  return {
    ...draft,
    discovery: discovery ? { ...draft.discovery, ...discovery } : draft.discovery,
    capabilities: [
      ...draft.capabilities,
      ...added.filter((c) => !existing.has(c.id)).map((c) => ({ ...c, disabled: true })),
    ],
  };
}

const isURL = (s?: string) => !!s && /^https?:\/\//i.test(s);

/** Compares the connector with a newer version of its API document (FR-051–FR-054). */
export function ApiChanges() {
  const styles = useStyles2(getStyles);
  const { draft, setDraft, detail, canEdit, settings } = useEditor();
  const source = draft.discovery?.source;
  const urlImport = (settings?.discovery?.allowedURLs?.length ?? 0) > 0;
  const [url, setUrl] = useState(isURL(source) ? source! : '');
  const [result, setResult] = useState<RediscoveryResult>();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string>();
  const [applied, setApplied] = useState(false);

  if (!canEdit || !draft.discovery) {
    return null;
  }

  const check = async (src: { type: 'document'; content: string } | { type: 'url'; url: string }) => {
    setChecking(true);
    setError(undefined);
    setApplied(false);
    try {
      setResult(await api.rediscover(detail.id, src));
    } catch (e) {
      setError((e as Error).message);
      setResult(undefined);
    } finally {
      setChecking(false);
    }
  };

  const changes = result?.comparison.changes ?? [];
  return (
    <FieldSet label="API changes">
      <Text color="secondary" element="p">
        Compare this connector with the current version of its {draft.discovery.title ?? 'API'} document
        {draft.discovery.version ? ` (imported at version ${draft.discovery.version})` : ''}. Nothing changes until you
        apply and save.
      </Text>
      <Stack direction="row" gap={1} alignItems="flex-end" wrap="wrap">
        {urlImport && (
          <>
            <Field label="Document URL" htmlFor="rediscover-url" className={styles.url}>
              <Input
                id="rediscover-url"
                value={url}
                placeholder="https://api.example.com/openapi.json"
                onChange={(e) => setUrl(e.currentTarget.value)}
              />
            </Field>
            <Field label="">
              <Button
                icon={checking ? 'spinner' : 'sync'}
                disabled={!url.trim() || checking}
                onClick={() => check({ type: 'url', url: url.trim() })}
              >
                Check for changes
              </Button>
            </Field>
          </>
        )}
        <Field label="">
          <FileUpload
            accept=".json,.yaml,.yml"
            size="md"
            onFileUpload={({ currentTarget }) =>
              currentTarget.files?.[0]?.text().then((content) => check({ type: 'document', content }))
            }
          >
            Compare with a file
          </FileUpload>
        </Field>
      </Stack>
      {error && (
        <Alert severity="error" title="Could not check for changes">
          {error}
        </Alert>
      )}
      {result && (
        <Stack direction="column" gap={1}>
          <DiagnosticsList diagnostics={result.diagnostics} />
          {changes.length === 0 ? (
            <Alert severity="success" title="No changes">
              The document matches this connector.
            </Alert>
          ) : (
            <>
              <Stack direction="row" gap={1} alignItems="center">
                {result.comparison.breaking > 0 ? (
                  <Badge
                    color="red"
                    icon="exclamation-triangle"
                    text={`${result.comparison.breaking} breaking change${result.comparison.breaking === 1 ? '' : 's'}`}
                  />
                ) : (
                  <Badge color="green" icon="check" text="No breaking changes" />
                )}
                <Text color="secondary">
                  {changes.length} difference{changes.length === 1 ? '' : 's'}
                </Text>
              </Stack>
              <table className={styles.table} aria-label="API changes">
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Capability</th>
                    <th>Change</th>
                  </tr>
                </thead>
                <tbody>
                  {changes.map((c, i) => (
                    <tr key={i}>
                      <td>
                        <Badge color={severityColor[c.severity]} text={c.severity} />
                      </td>
                      <td>
                        <code>{c.capability ?? '—'}</code>
                      </td>
                      <td>{c.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {result.comparison.breaking > 0 && (
                <Text color="secondary" element="p">
                  Breaking changes affect saved queries. Update the capabilities by hand, then publish a new major
                  version so that existing data sources keep the version they pinned.
                </Text>
              )}
              {result.newCapabilities.length > 0 && (
                <Stack direction="row" gap={1} alignItems="center">
                  <Button
                    variant="secondary"
                    icon="plus"
                    disabled={applied}
                    onClick={() => {
                      setDraft(withNewCapabilities(draft, result.newCapabilities, result.discovery));
                      setApplied(true);
                    }}
                  >
                    Add {result.newCapabilities.length} new operation{result.newCapabilities.length === 1 ? '' : 's'}{' '}
                    (disabled)
                  </Button>
                  {applied && <Text color="secondary">Added to the draft. Review them, then save.</Text>}
                </Stack>
              )}
            </>
          )}
        </Stack>
      )}
    </FieldSet>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  url: css({ minWidth: 360, marginBottom: 0 }),
  table: css({
    borderCollapse: 'collapse',
    'th, td': {
      padding: theme.spacing(0.5, 1),
      textAlign: 'left',
      verticalAlign: 'top',
      borderBottom: `1px solid ${theme.colors.border.weak}`,
    },
    th: { color: theme.colors.text.secondary, fontWeight: theme.typography.fontWeightMedium },
  }),
});
