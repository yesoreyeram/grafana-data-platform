import React from 'react';
import {
  Button,
  Combobox,
  Field,
  FieldSet,
  IconButton,
  Input,
  RadioButtonGroup,
  Stack,
  Switch,
  TagsInput,
  Text,
} from '@grafana/ui';

import { DiagnosticsList } from '../../shared/Diagnostics';
import { Authentication, AuthType, Secret } from '../../shared/types';
import { diagnosticsAt, useEditor } from './context';
import { PropertiesEditor } from './PropertiesEditor';

const authOptions: Array<{ label: string; value: AuthType }> = [
  { label: 'None', value: 'none' },
  { label: 'Bearer token', value: 'bearer' },
  { label: 'API key header', value: 'apiKey' },
  { label: 'Basic', value: 'basic' },
];

/** Secret names the authentication type needs, with defaults. */
function authDefaults(type: AuthType): { auth: Authentication; secrets: Secret[] } {
  switch (type) {
    case 'bearer':
      return {
        auth: { type, credentialRef: 'token' },
        secrets: [{ name: 'token', title: 'API token', required: true }],
      };
    case 'apiKey':
      return {
        auth: { type, credentialRef: 'apiKey', header: 'X-API-Key' },
        secrets: [{ name: 'apiKey', title: 'API key', required: true }],
      };
    case 'basic':
      return {
        auth: { type, usernameRef: 'username', passwordRef: 'password' },
        secrets: [
          { name: 'username', title: 'Username', required: true },
          { name: 'password', title: 'Password', required: true },
        ],
      };
  }
  return { auth: { type: 'none' }, secrets: [] };
}

export function ConnectionTab() {
  const { draft, setDraft, canEdit, diagnostics, settings } = useEditor();
  const conn = draft.connection;
  const auth = conn.authentication;
  const secrets = conn.secrets ?? [];
  const setConn = (patch: Partial<typeof conn>) => setDraft({ ...draft, connection: { ...conn, ...patch } });
  const setAuth = (patch: Partial<Authentication>) => setConn({ authentication: { ...auth, ...patch } });
  const secretOptions = secrets.map((s) => ({ value: s.name, label: s.title || s.name }));
  const capabilityOptions = draft.capabilities.filter((c) => !c.disabled).map((c) => ({ value: c.id, label: c.name }));
  const healthMode = conn.healthCheck?.capability ? 'capability' : conn.healthCheck?.path ? 'path' : 'none';

  const changeAuthType = (type: AuthType) => {
    const d = authDefaults(type);
    // Keep secrets the user declared; add the ones the new type needs.
    const known = new Set(secrets.map((s) => s.name));
    setConn({ authentication: d.auth, secrets: [...secrets, ...d.secrets.filter((s) => !known.has(s.name))] });
  };

  const setSecret = (i: number, patch: Partial<Secret>) =>
    setConn({ secrets: secrets.map((s, j) => (i === j ? { ...s, ...patch } : s)) });

  return (
    <Stack direction="column" gap={2}>
      <DiagnosticsList diagnostics={diagnosticsAt(diagnostics, 'connection')} />
      <FieldSet label="Settings" disabled={!canEdit}>
        <Text color="secondary" element="p">
          Fields that every data source using this connector fills in. <code>baseURL</code> is always required; requests
          can only go to that host and to the allowed hosts below.
        </Text>
        <PropertiesEditor
          idPrefix="config"
          schema={conn.configuration}
          locked={['baseURL']}
          disabled={!canEdit}
          addLabel="Add setting"
          onChange={(configuration) => setConn({ configuration })}
        />
        <Field
          label="Additional allowed hosts"
          description="Hosts (with optional port) that redirects and pagination links may reach besides the base URL host."
        >
          <TagsInput
            tags={conn.allowedHosts ?? []}
            onChange={(allowedHosts) => setConn({ allowedHosts })}
            width={60}
            disabled={!canEdit}
          />
        </Field>
      </FieldSet>

      <FieldSet label="Authentication" disabled={!canEdit}>
        <Field label="Type">
          <RadioButtonGroup options={authOptions} value={auth.type} onChange={changeAuthType} disabled={!canEdit} />
        </Field>
        {(auth.type === 'bearer' || auth.type === 'apiKey') && (
          <Stack direction="row" gap={2} wrap="wrap">
            <Field label="Credential" description="The secret that holds the token or key.">
              <Combobox
                id="auth-credential"
                options={secretOptions}
                value={auth.credentialRef ?? null}
                width={30}
                onChange={(o) => setAuth({ credentialRef: o.value })}
              />
            </Field>
            {auth.type === 'apiKey' && (
              <Field label="Header">
                <Input
                  id="auth-header"
                  width={24}
                  value={auth.header ?? ''}
                  onChange={(e) => setAuth({ header: e.currentTarget.value })}
                />
              </Field>
            )}
            <Field label="Value prefix" description={auth.type === 'bearer' ? 'Defaults to "Bearer".' : 'Optional.'}>
              <Input
                id="auth-prefix"
                width={16}
                value={auth.prefix ?? ''}
                onChange={(e) => setAuth({ prefix: e.currentTarget.value || undefined })}
              />
            </Field>
          </Stack>
        )}
        {auth.type === 'basic' && (
          <Stack direction="row" gap={2}>
            <Field label="Username secret">
              <Combobox
                id="auth-username"
                options={secretOptions}
                value={auth.usernameRef ?? null}
                width={30}
                onChange={(o) => setAuth({ usernameRef: o.value })}
              />
            </Field>
            <Field label="Password secret">
              <Combobox
                id="auth-password"
                options={secretOptions}
                value={auth.passwordRef ?? null}
                width={30}
                onChange={(o) => setAuth({ passwordRef: o.value })}
              />
            </Field>
          </Stack>
        )}
        <Text weight="medium">Secrets</Text>
        <Text color="secondary" element="p">
          Secrets are entered on each data source and stored encrypted by Grafana. Connector definitions only name them.
        </Text>
        {secrets.map((s, i) => (
          <Stack key={i} direction="row" gap={1} alignItems="center">
            <Input
              aria-label="Secret name"
              width={20}
              value={s.name}
              onChange={(e) => setSecret(i, { name: e.currentTarget.value })}
            />
            <Input
              aria-label="Secret label"
              width={30}
              placeholder="Label"
              value={s.title ?? ''}
              onChange={(e) => setSecret(i, { title: e.currentTarget.value || undefined })}
            />
            <Stack direction="row" gap={0.5} alignItems="center">
              <Switch
                aria-label="Secret required"
                value={Boolean(s.required)}
                onChange={(e) => setSecret(i, { required: e.currentTarget.checked })}
              />
              <Text color="secondary">Required</Text>
            </Stack>
            {canEdit && (
              <IconButton
                name="trash-alt"
                tooltip="Remove secret"
                onClick={() => setConn({ secrets: secrets.filter((_, j) => j !== i) })}
              />
            )}
          </Stack>
        ))}
        {canEdit && (
          <div>
            <Button
              size="sm"
              variant="secondary"
              icon="plus"
              onClick={() => setConn({ secrets: [...secrets, { name: `secret${secrets.length + 1}` }] })}
            >
              Add secret
            </Button>
          </div>
        )}
      </FieldSet>

      <FieldSet label="Health check" disabled={!canEdit}>
        <Text color="secondary" element="p">
          Used by “Save &amp; test” on data sources. A capability check runs that operation with its defaults; a path
          check sends one GET request and expects a 2xx response.
        </Text>
        <RadioButtonGroup
          disabled={!canEdit}
          options={[
            { label: 'Connection only', value: 'none' },
            { label: 'Run a capability', value: 'capability' },
            { label: 'Request a path', value: 'path' },
          ]}
          value={healthMode}
          onChange={(m) =>
            setConn({
              healthCheck:
                m === 'none'
                  ? undefined
                  : m === 'capability'
                    ? { capability: capabilityOptions[0]?.value }
                    : { path: '/health' },
            })
          }
        />
        {healthMode === 'capability' && (
          <Field label="Capability">
            <Combobox
              id="health-capability"
              options={capabilityOptions}
              value={conn.healthCheck?.capability ?? null}
              width={40}
              onChange={(o) => setConn({ healthCheck: { capability: o.value } })}
            />
          </Field>
        )}
        {healthMode === 'path' && (
          <Field label="Path">
            <Input
              id="health-path"
              width={40}
              value={conn.healthCheck?.path ?? ''}
              onChange={(e) => setConn({ healthCheck: { path: e.currentTarget.value } })}
            />
          </Field>
        )}
      </FieldSet>

      {settings && (
        <FieldSet label="Network policy">
          <Text color="secondary" element="p">
            Set by the Grafana operator and enforced on every request. Plain HTTP:{' '}
            {settings.network.allowHttp ? 'allowed' : 'blocked'}. Private networks:{' '}
            {settings.network.allowPrivateNetworks ? 'allowed' : 'blocked'}
            {settings.network.allowedPrivateHosts?.length
              ? ` (except ${settings.network.allowedPrivateHosts.join(', ')})`
              : ''}
            . Cloud metadata addresses are always blocked.
          </Text>
        </FieldSet>
      )}
    </Stack>
  );
}
