import React, { useState } from 'react';
import { css } from '@emotion/css';
import { dateTimeFormat, GrafanaTheme2 } from '@grafana/data';
import { config as grafanaConfig } from '@grafana/runtime';
import {
  Alert,
  Badge,
  Button,
  Field,
  FieldSet,
  Icon,
  Input,
  Modal,
  SecretInput,
  Stack,
  Text,
  useStyles2,
} from '@grafana/ui';

import { api, grafana } from '../../api/client';
import { download } from '../../shared/documents';
import { SchemaForm } from '../../shared/SchemaForm';
import { validateObject, withDefaults } from '../../shared/schema';
import { PublishedVersion } from '../../shared/types';
import { useEditor } from './context';

const semver = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

export function PublishTab() {
  const styles = useStyles2(getStyles);
  const { detail, draft, dirty, diagnostics, canAdmin, canEdit, save, refresh } = useEditor();
  const [version, setVersion] = useState(detail.suggestedVersion);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [creating, setCreating] = useState<string>();

  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const enabled = draft.capabilities.filter((c) => !c.disabled).length;
  const checks = [
    { ok: !dirty, label: 'All changes are saved', hint: 'Save the draft before publishing.' },
    { ok: errors === 0, label: 'The definition is valid', hint: `${errors} error(s) need fixing.` },
    { ok: enabled > 0, label: 'At least one capability is enabled', hint: 'Enable a capability.' },
    {
      ok: Boolean(draft.connection.healthCheck),
      label: 'A health check is defined',
      hint: 'Recommended so “Save & test” verifies the connection.',
      optional: true,
    },
    { ok: semver.test(version), label: 'The version is a valid semantic version', hint: 'For example 1.2.0.' },
    { ok: !detail.versions.includes(version), label: 'The version is new', hint: `v${version} is already published.` },
  ];
  const blocking = checks.filter((c) => !c.ok && !c.optional);

  const publish = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api.publish(detail.id, version);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const exportVersion = async (v: string, format: 'json' | 'yaml') => {
    const res = await api.exportConnector(detail.id, format, v);
    download(res.filename, res.content, format === 'json' ? 'application/json' : 'application/yaml');
  };

  return (
    <Stack direction="column" gap={3}>
      <FieldSet label="Publish a version">
        <Text color="secondary" element="p">
          Published versions are immutable. Data sources pin a version and keep it until someone upgrades them, so
          publishing never changes existing dashboards.
        </Text>
        <ul className={styles.checklist} aria-label="Publish checklist">
          {checks.map((c) => (
            <li key={c.label}>
              <Icon
                name={c.ok ? 'check-circle' : c.optional ? 'info-circle' : 'times-circle'}
                className={c.ok ? styles.ok : c.optional ? styles.optional : styles.bad}
              />{' '}
              {c.label}
              {!c.ok && <Text color="secondary"> — {c.hint}</Text>}
            </li>
          ))}
        </ul>
        <Stack direction="row" gap={1} alignItems="flex-end">
          <Field label="Version" noMargin>
            <Input
              id="publish-version"
              width={16}
              value={version}
              onChange={(e) => setVersion(e.currentTarget.value.trim())}
            />
          </Field>
          {dirty && canEdit && (
            <Button variant="secondary" icon="save" onClick={save}>
              Save draft
            </Button>
          )}
          <Button
            icon={busy ? 'spinner' : 'rocket'}
            disabled={!canAdmin || busy || blocking.length > 0}
            onClick={publish}
            tooltip={canAdmin ? undefined : 'Only organization admins can publish'}
          >
            Publish v{version}
          </Button>
        </Stack>
        {error && (
          <Alert severity="error" title="Publishing failed">
            {error}
          </Alert>
        )}
      </FieldSet>

      <FieldSet label="Published versions">
        {detail.versionHistory.length === 0 ? (
          <Text color="secondary">Nothing published yet.</Text>
        ) : (
          <table className={styles.table} aria-label="Published versions">
            <thead>
              <tr>
                <th>Version</th>
                <th>Published</th>
                <th>Checksum</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {[...detail.versionHistory].reverse().map((v) => (
                <tr key={v.version}>
                  <td>
                    <Badge color={v.version === detail.latestVersion ? 'green' : 'darkgrey'} text={`v${v.version}`} />{' '}
                    {v.deprecated && <Badge color="orange" text="Deprecated" />}
                  </td>
                  <td>
                    {dateTimeFormat(v.publishedAt)}
                    {v.publishedBy ? ` by ${v.publishedBy}` : ''}
                  </td>
                  <td>
                    <code title={v.checksum}>{v.checksum.slice(0, 19)}…</code>
                  </td>
                  <td>
                    <Stack direction="row" gap={1} justifyContent="flex-end">
                      <Button
                        size="sm"
                        variant="secondary"
                        icon="download-alt"
                        onClick={() => exportVersion(v.version, 'yaml')}
                      >
                        YAML
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon="download-alt"
                        onClick={() => exportVersion(v.version, 'json')}
                      >
                        JSON
                      </Button>
                      <Button size="sm" icon="database" onClick={() => setCreating(v.version)}>
                        Create data source
                      </Button>
                    </Stack>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </FieldSet>
      {creating && (
        <CreateDataSourceModal connectorId={detail.id} version={creating} onDismiss={() => setCreating(undefined)} />
      )}
    </Stack>
  );
}

/** Creates a Grafana data source pinned to a published version. */
export function CreateDataSourceModal({
  connectorId,
  version,
  onDismiss,
}: {
  connectorId: string;
  version: string;
  onDismiss: () => void;
}) {
  const [published, setPublished] = useState<PublishedVersion>();
  const [loadError, setLoadError] = useState<string>();
  const [name, setName] = useState('');
  const [config, setConfig] = useState<Record<string, unknown>>({});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  React.useEffect(() => {
    api.version(connectorId, version).then(
      (v) => {
        setPublished(v);
        setName(`${v.definition.metadata.name}`);
        setConfig(withDefaults(v.definition.connection.configuration, {}));
      },
      (e: Error) => setLoadError(e.message)
    );
  }, [connectorId, version]);

  const def = published?.definition;
  const configErrors = def ? validateObject(def.connection.configuration, config) : {};

  const create = async () => {
    if (!published || !def) {
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const res = await grafana.createDataSource({
        name,
        jsonData: { connector: def, connectorChecksum: published.checksum, config },
        secureJsonData: Object.fromEntries(Object.entries(secrets).filter(([, v]) => v)),
      });
      // Full navigation: Grafana's frontend caches the data source list at boot.
      window.location.assign(`${grafanaConfig.appSubUrl}/connections/datasources/edit/${res.datasource.uid}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title={`Create a data source from v${version}`} isOpen onDismiss={onDismiss}>
      {loadError && <Alert severity="error" title={loadError} />}
      {def && (
        <>
          <Field label="Data source name" required>
            <Input id="ds-name" value={name} onChange={(e) => setName(e.currentTarget.value)} />
          </Field>
          <SchemaForm
            idPrefix="ds-config"
            schema={def.connection.configuration}
            values={config}
            errors={configErrors}
            onChange={setConfig}
          />
          {(def.connection.secrets ?? []).map((s) => (
            <Field key={s.name} label={s.title || s.name} required={s.required} description={s.description}>
              <SecretInput
                id={`ds-secret-${s.name}`}
                isConfigured={false}
                value={secrets[s.name] ?? ''}
                onReset={() => setSecrets({ ...secrets, [s.name]: '' })}
                onChange={(e) => setSecrets({ ...secrets, [s.name]: e.currentTarget.value })}
              />
            </Field>
          ))}
          <Text color="secondary" element="p">
            You will be taken to the data source settings, where “Save &amp; test” runs the connector&apos;s health
            check.
          </Text>
        </>
      )}
      {error && (
        <Alert severity="error" title="Could not create the data source">
          {error}
        </Alert>
      )}
      <Modal.ButtonRow>
        <Button variant="secondary" onClick={onDismiss}>
          Cancel
        </Button>
        <Button
          icon={busy ? 'spinner' : 'database'}
          disabled={!def || !name || busy || Object.keys(configErrors).length > 0}
          onClick={create}
        >
          Create data source
        </Button>
      </Modal.ButtonRow>
    </Modal>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  checklist: css({
    listStyle: 'none',
    padding: 0,
    margin: theme.spacing(0, 0, 2),
    display: 'grid',
    gap: theme.spacing(0.5),
  }),
  ok: css({ color: theme.colors.success.text }),
  bad: css({ color: theme.colors.error.text }),
  optional: css({ color: theme.colors.info.text }),
  table: css({
    width: '100%',
    borderCollapse: 'collapse',
    'th, td': {
      padding: theme.spacing(0.75, 1),
      textAlign: 'left',
      borderBottom: `1px solid ${theme.colors.border.weak}`,
    },
    th: { color: theme.colors.text.secondary, fontWeight: theme.typography.fontWeightMedium },
  }),
});
