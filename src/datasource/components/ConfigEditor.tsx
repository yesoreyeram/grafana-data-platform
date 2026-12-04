import React, { useEffect, useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { DataSourcePluginOptionsEditorProps, GrafanaTheme2 } from '@grafana/data';
import {
  Alert,
  Badge,
  Button,
  Card,
  Combobox,
  ComboboxOption,
  Field,
  FieldSet,
  Input,
  Modal,
  SecretInput,
  Stack,
  Text,
  TextArea,
  TextLink,
  useStyles2,
} from '@grafana/ui';

import { api } from '../../api/client';
import { connectorUrl } from '../../constants';
import { SchemaForm } from '../../shared/SchemaForm';
import { validateObject, withDefaults } from '../../shared/schema';
import { Connector, ConnectorSummary } from '../../shared/types';
import { StudioOptions, StudioSecureOptions } from '../types';

type Props = DataSourcePluginOptionsEditorProps<StudioOptions, StudioSecureOptions>;

/**
 * The configuration editor is generated from the selected connector's
 * connection schema and secret declarations.
 */
export function ConfigEditor({ options, onOptionsChange }: Props) {
  const styles = useStyles2(getStyles);
  const { jsonData, secureJsonFields } = options;
  const connector = jsonData.connector;
  const [registry, setRegistry] = useState<ConnectorSummary[] | undefined>();
  const [registryError, setRegistryError] = useState<string>();
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    api
      .listConnectors(true)
      .then(setRegistry)
      .catch((e: Error) => setRegistryError(e.message));
  }, []);

  const setJsonData = (patch: Partial<StudioOptions>) =>
    onOptionsChange({ ...options, jsonData: { ...jsonData, ...patch } });

  /** Pins a validated snapshot, keeping the previous one for rollback. */
  const pin = (definition: Connector, checksum?: string, keepPrevious = true) => {
    const config = withDefaults(definition.connection.configuration, jsonData.config ?? {});
    onOptionsChange({
      ...options,
      jsonData: {
        ...jsonData,
        connector: definition,
        connectorChecksum: checksum,
        previousConnector:
          keepPrevious && connector && connector.metadata.version !== definition.metadata.version
            ? connector
            : jsonData.previousConnector,
        config,
      },
    });
  };

  const selectVersion = async (id: string, version: string) => {
    const v = await api.version(id, version);
    pin(v.definition, v.checksum);
  };

  const current = registry?.find((r) => r.id === connector?.metadata.id);
  const upgrade =
    current?.latestVersion && connector?.metadata.version !== current.latestVersion ? current.latestVersion : undefined;
  const configErrors = useMemo(
    () => (connector ? validateObject(connector.connection.configuration, jsonData.config ?? {}) : {}),
    [connector, jsonData.config]
  );

  return (
    <>
      <FieldSet label="Connector">
        {connector ? (
          <Card noMargin>
            <Card.Heading>
              {connector.metadata.name} <Badge text={`v${connector.metadata.version ?? 'draft'}`} color="blue" />
            </Card.Heading>
            <Card.Description>{connector.metadata.description}</Card.Description>
            <Card.Meta>
              {[
                `${connector.capabilities.filter((c) => !c.disabled).length} capabilities`,
                `Auth: ${connector.connection.authentication.type}`,
                jsonData.connectorChecksum
                  ? `Checksum ${jsonData.connectorChecksum.slice(0, 19)}…`
                  : 'Imported snapshot',
              ]}
            </Card.Meta>
            <Card.Actions>
              {upgrade && (
                <Button size="sm" icon="arrow-up" onClick={() => selectVersion(connector.metadata.id, upgrade)}>
                  Upgrade to v{upgrade}
                </Button>
              )}
              {jsonData.previousConnector && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon="history"
                  onClick={() => pin(jsonData.previousConnector!, undefined, false)}
                  tooltip="Restore the previously pinned snapshot"
                >
                  Roll back to v{jsonData.previousConnector.metadata.version}
                </Button>
              )}
              <Button size="sm" variant="secondary" icon="upload" onClick={() => setImporting(true)}>
                Import definition
              </Button>
            </Card.Actions>
            <Card.SecondaryActions>
              {current && <TextLink href={connectorUrl(current.id)}>Open in Data Studio</TextLink>}
            </Card.SecondaryActions>
          </Card>
        ) : (
          <Alert severity="info" title="Choose a connector">
            Select a connector version published in Data Studio, or import an exported definition. The connector&apos;s
            definition is pinned to this data source so dashboards keep working until you upgrade deliberately.
          </Alert>
        )}

        <Stack direction="row" gap={2} alignItems="flex-end" wrap="wrap">
          <PublishedPicker
            registry={registry}
            error={registryError}
            selected={connector ? { id: connector.metadata.id, version: connector.metadata.version } : undefined}
            onSelect={selectVersion}
          />
          {!connector && (
            <Button variant="secondary" icon="upload" onClick={() => setImporting(true)}>
              Import definition
            </Button>
          )}
        </Stack>
      </FieldSet>

      {connector && (
        <>
          <FieldSet label="Connection">
            <SchemaForm
              idPrefix="config"
              schema={connector.connection.configuration}
              values={jsonData.config ?? {}}
              errors={configErrors}
              onChange={(config) => setJsonData({ config })}
            />
          </FieldSet>

          {(connector.connection.secrets?.length ?? 0) > 0 && (
            <FieldSet label="Authentication">
              <Text color="secondary" element="p">
                {describeAuth(connector)} Secrets are encrypted by Grafana and are never sent back to the browser.
              </Text>
              {connector.connection.secrets!.map((s) => (
                <Field key={s.name} label={s.title || s.name} description={s.description} required={s.required}>
                  <SecretInput
                    id={`secret-${s.name}`}
                    aria-label={s.title || s.name}
                    isConfigured={Boolean(secureJsonFields?.[s.name])}
                    value={options.secureJsonData?.[s.name] ?? ''}
                    placeholder="Enter value"
                    width={60}
                    onReset={() =>
                      onOptionsChange({
                        ...options,
                        secureJsonFields: { ...secureJsonFields, [s.name]: false },
                        secureJsonData: { ...options.secureJsonData, [s.name]: '' },
                      })
                    }
                    onChange={(e) =>
                      onOptionsChange({
                        ...options,
                        secureJsonData: { ...options.secureJsonData, [s.name]: e.currentTarget.value },
                      })
                    }
                  />
                </Field>
              ))}
            </FieldSet>
          )}

          <FieldSet label="Execution limits">
            <Text color="secondary" element="p">
              Optional. These can only tighten the limits declared by the connector.
            </Text>
            <Stack direction="row" gap={2}>
              <Field label="Timeout" description="For example 5s. Maximum 60s.">
                <Input
                  id="limit-timeout"
                  width={16}
                  value={jsonData.timeout ?? ''}
                  placeholder="10s"
                  onChange={(e) => setJsonData({ timeout: e.currentTarget.value || undefined })}
                />
              </Field>
              <Field label="Maximum rows">
                <Input
                  id="limit-rows"
                  width={16}
                  type="number"
                  min={1}
                  value={jsonData.maxRows ?? ''}
                  placeholder="10000"
                  onChange={(e) =>
                    setJsonData({ maxRows: e.currentTarget.value ? Number(e.currentTarget.value) : undefined })
                  }
                />
              </Field>
              <Field
                label="Requests per second"
                description={
                  jsonData.connector?.connection.rateLimit
                    ? `The connector allows ${jsonData.connector.connection.rateLimit.requestsPerSecond}.`
                    : 'The connector sets no rate limit.'
                }
              >
                <Input
                  id="limit-rps"
                  width={16}
                  type="number"
                  min={0}
                  step="any"
                  value={jsonData.requestsPerSecond ?? ''}
                  placeholder="Unlimited"
                  onChange={(e) =>
                    setJsonData({
                      requestsPerSecond: e.currentTarget.valueAsNumber > 0 ? e.currentTarget.valueAsNumber : undefined,
                    })
                  }
                />
              </Field>
            </Stack>
          </FieldSet>
        </>
      )}

      <ImportModal
        isOpen={importing}
        onDismiss={() => setImporting(false)}
        onImport={(def, checksum) => {
          pin(def, checksum);
          setImporting(false);
        }}
      />
      <div className={styles.spacer} />
    </>
  );
}

function describeAuth(c: Connector): string {
  const a = c.connection.authentication;
  switch (a.type) {
    case 'bearer':
      return 'Requests use a bearer token.';
    case 'apiKey':
      return `Requests send an API key in the ${a.header} header.`;
    case 'basic':
      return 'Requests use basic authentication.';
    case 'oauth2ClientCredentials':
      return a.tokenURL
        ? `Requests use OAuth 2.0 access tokens obtained from ${a.tokenURL} with the client credentials below.`
        : 'Requests use OAuth 2.0 access tokens obtained with the client credentials below.';
  }
  return '';
}

function PublishedPicker({
  registry,
  error,
  selected,
  onSelect,
}: {
  registry?: ConnectorSummary[];
  error?: string;
  selected?: { id: string; version?: string };
  onSelect: (id: string, version: string) => void;
}) {
  const [id, setId] = useState<string | undefined>(selected?.id);
  const entry = registry?.find((r) => r.id === id);
  if (error) {
    return (
      <Alert severity="warning" title="Data Studio registry unavailable">
        {error}. You can still import an exported definition.
      </Alert>
    );
  }
  const connectorOptions: Array<ComboboxOption<string>> = (registry ?? []).map((r) => ({
    value: r.id,
    label: r.name,
    description: `${r.status} · latest v${r.latestVersion}`,
  }));
  const versionOptions: Array<ComboboxOption<string>> = [...(entry?.versions ?? [])]
    .reverse()
    .map((v) => ({ value: v, label: `v${v}` }));
  return (
    <>
      <Field label="Published connector" noMargin>
        <Combobox<string>
          id="registry-connector"
          aria-label="Published connector"
          width={36}
          loading={!registry}
          options={connectorOptions}
          value={id ?? null}
          placeholder={registry?.length === 0 ? 'No published connectors yet' : 'Select a connector'}
          onChange={(o) => {
            setId(o.value);
            const latest = registry?.find((r) => r.id === o.value)?.latestVersion;
            if (latest) {
              onSelect(o.value, latest);
            }
          }}
        />
      </Field>
      <Field label="Version" noMargin>
        <Combobox<string>
          id="registry-version"
          aria-label="Connector version"
          width={20}
          options={versionOptions}
          value={selected?.id === id ? (selected?.version ?? null) : null}
          disabled={!entry}
          placeholder="Version"
          onChange={(o) => id && onSelect(id, o.value)}
        />
      </Field>
    </>
  );
}

function ImportModal({
  isOpen,
  onDismiss,
  onImport,
}: {
  isOpen: boolean;
  onDismiss: () => void;
  onImport: (def: Connector, checksum?: string) => void;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const res = await api.validateDocument({ content: text });
      if (!res.valid) {
        setError(
          res.diagnostics
            .filter((d) => d.severity === 'error')
            .map((d) => `${d.path ?? ''} ${d.message}`)
            .join('\n')
        );
        return;
      }
      if (!res.definition.metadata.version) {
        res.definition.metadata.version = '0.0.0-imported';
      }
      onImport(res.definition, undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Import connector definition" isOpen={isOpen} onDismiss={onDismiss}>
      <Field label="Definition" description="Paste a connector definition exported from Data Studio (JSON or YAML).">
        <TextArea id="import-definition" rows={14} value={text} onChange={(e) => setText(e.currentTarget.value)} />
      </Field>
      {error && (
        <Alert severity="error" title="The definition is not valid">
          <pre style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{error}</pre>
        </Alert>
      )}
      <Modal.ButtonRow>
        <Button variant="secondary" onClick={onDismiss}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={!text.trim() || busy} icon={busy ? 'spinner' : undefined}>
          Validate and use
        </Button>
      </Modal.ButtonRow>
    </Modal>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  spacer: css({ height: theme.spacing(2) }),
});
