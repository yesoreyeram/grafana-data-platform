import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import Ajv2020 from 'ajv/dist/2020';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

import { blankConnector } from './connector';

const root = join(__dirname, '..', '..');
const schema = JSON.parse(readFileSync(join(root, 'schemas', 'connector.schema.json'), 'utf8'));
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);

const examples = readdirSync(join(root, 'examples'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => join(root, 'examples', d.name, 'connector.yaml'));

describe('connector JSON Schema', () => {
  it.each(examples)('accepts %s', (file) => {
    const ok = validate(parse(readFileSync(file, 'utf8')));
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it('accepts the blank connector created by the UI', () => {
    expect(validate(blankConnector('demo', 'Demo'))).toBe(true);
  });

  it('rejects write methods and unknown fields', () => {
    const c = blankConnector('demo', 'Demo') as unknown as {
      capabilities: Array<{ execution: { method: string } }>;
      extra?: boolean;
    };
    c.capabilities[0].execution.method = 'POST';
    c.extra = true;
    expect(validate(c)).toBe(false);
    const messages = (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`);
    expect(messages).toContain('/capabilities/0/execution/method must be equal to constant');
    expect(messages).toContain(' must NOT have additional properties');
  });

  it('accepts OAuth 2.0, rate limits and retries, and requires the OAuth fields', () => {
    const c = blankConnector('demo', 'Demo');
    c.connection.secrets = [{ name: 'clientId' }, { name: 'clientSecret' }];
    c.connection.authentication = {
      type: 'oauth2ClientCredentials',
      tokenURL: '/oauth/token',
      clientIdRef: 'clientId',
      clientSecretRef: 'clientSecret',
      scopes: ['items.read'],
    };
    c.connection.rateLimit = { requestsPerSecond: 0.5, burst: 2 };
    c.capabilities[0].policy = { readOnly: true, retry: { maxRetries: 1 } };
    expect(validate(c)).toBe(true);

    c.connection.authentication = { type: 'oauth2ClientCredentials', clientIdRef: 'clientId' };
    expect(validate(c)).toBe(false);
  });
});
