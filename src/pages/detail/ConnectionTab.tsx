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
  { label: 'OAuth 2.0 client credentials', value: 'oauth2ClientCredentials' },
];

const clientAuthOptions: Array<{ label: string; value: 'basic' | 'body' }> = [
  { label: 'HTTP Basic', value: 'basic' },
  { label: 'Form body', value: 'body' },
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
    case 'oauth2ClientCredentials':
      return {
        auth: {
          type,
          tokenURL: '',
          clientIdRef: 'clientId',
          clientSecretRef: 'clientSecret',
          clientAuthentication: 'basic',
        },
        secrets: [
          { name: 'clientId', title: 'Client ID', required: true },
          { name: 'clientSecret', title: 'Client secret', required: true },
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
        {auth.type === 'oauth2ClientCredentials' && (
          <Stack direction="column" gap={0}>
            <Field
              label="Token URL"
              required
              description="The token endpoint: an absolute https URL, or a path relative to the base URL such as /oauth/token."
            >
              <Input
                id="auth-token-url"
                width={60}
                value={auth.tokenURL ?? ''}
                placeholder="https://login.example.com/oauth/token"
                onChange={(e) => setAuth({ tokenURL: e.currentTarget.value })}
              />
            </Field>
            <Stack direction="row" gap={2} wrap="wrap">
              <Field label="Client ID secret">
                <Combobox
                  id="auth-client-id"
                  options={secretOptions}
                  value={auth.clientIdRef ?? null}
                  width={30}
                  onChange={(o) => setAuth({ clientIdRef: o.value })}
                />
              </Field>
              <Field label="Client secret">
                <Combobox
                  id="auth-client-secret"
                  options={secretOptions}
                  value={auth.clientSecretRef ?? null}
                  width={30}
                  onChange={(o) => setAuth({ clientSecretRef: o.value })}
                />
              </Field>
            </Stack>
            <Field label="Scopes" description="Requested scopes. Press Enter after each one.">
              <TagsInput
                id="auth-scopes"
                tags={auth.scopes ?? []}
                width={60}
                disabled={!canEdit}
                onChange={(scopes) => setAuth({ scopes: scopes.length ? scopes : undefined })}
              />
            </Field>
            <Field
              label="Audience"
              description="Optional. Sent as the audience parameter, which some providers require."
            >
              <Input
                id="auth-audience"
                width={60}
                value={auth.audience ?? ''}
                onChange={(e) => setAuth({ audience: e.currentTarget.value || undefined })}
              />
            </Field>
            <Field
              label="Client authentication"
              description="How the client ID and secret are sent to the token endpoint."
            >
              <RadioButtonGroup
                disabled={!canEdit}
                options={clientAuthOptions}
                value={auth.clientAuthentication ?? 'basic'}
                onChange={(clientAuthentication) => setAuth({ clientAuthentication })}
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

      <FieldSet label="Rate limit" disabled={!canEdit}>
        <Text color="secondary" element="p">
          Optional. Each data source waits rather than exceed this rate; a request that cannot be sent before its
          deadline fails with a rate limit error. Data sources can set a lower rate.
        </Text>
        <Stack direction="row" gap={2}>
          <Field label="Requests per second" description="Fractions are allowed, for example 0.5.">
            <Input
              id="rate-limit-rps"
              type="number"
              min={0}
              step="any"
              width={20}
              value={conn.rateLimit?.requestsPerSecond ?? ''}
              placeholder="Unlimited"
              onChange={(e) => {
                const v = e.currentTarget.valueAsNumber;
                setConn({
                  rateLimit:
                    Number.isFinite(v) && v > 0 ? { burst: 1, ...conn.rateLimit, requestsPerSecond: v } : undefined,
                });
              }}
            />
          </Field>
          <Field label="Burst" description="Requests that may be sent at once.">
            <Input
              id="rate-limit-burst"
              type="number"
              min={1}
              width={12}
              disabled={!conn.rateLimit}
              value={conn.rateLimit?.burst ?? 1}
              onChange={(e) =>
                conn.rateLimit &&
                setConn({ rateLimit: { ...conn.rateLimit, burst: Math.max(1, e.currentTarget.valueAsNumber || 1) } })
              }
            />
          </Field>
        </Stack>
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
