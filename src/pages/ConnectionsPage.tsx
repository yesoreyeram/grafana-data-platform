import React, { useState } from 'react';
import { Alert, Badge, Button, Card, EmptyState, LinkButton, LoadingPlaceholder, Stack, Text } from '@grafana/ui';

import { api, grafana, HealthResult } from '../api/client';
import { connectorUrl, prefixRoute, ROUTES } from '../constants';
import { useLoader } from '../shared/hooks';

/** Data sources that use a connector, with their pinned version and upgrade status. */
export function ConnectionsPage() {
  const state = useLoader(() => Promise.all([grafana.listStudioDataSources(), api.listConnectors().catch(() => [])]));
  const [health, setHealth] = useState<Record<string, HealthResult | 'checking'>>({});
  const check = async (uids: string[]) => {
    setHealth((h) => ({ ...h, ...Object.fromEntries(uids.map((u) => [u, 'checking' as const])) }));
    // A few at a time: each check calls the upstream API.
    for (let i = 0; i < uids.length; i += 4) {
      await Promise.all(
        uids.slice(i, i + 4).map(async (uid) => {
          const res = await grafana.checkHealth(uid);
          setHealth((h) => ({ ...h, [uid]: res }));
        })
      );
    }
  };
  if (state.loading && !state.value) {
    return <LoadingPlaceholder text="Loading data sources…" />;
  }
  if (state.error) {
    return (
      <Alert severity="error" title="Could not list data sources">
        {state.error.message}
      </Alert>
    );
  }
  const [sources, connectors] = state.value!;
  if (sources.length === 0) {
    return (
      <EmptyState variant="call-to-action" message="No data sources use a connector yet">
        Publish a connector, then use “Create data source” on its Publish tab.
      </EmptyState>
    );
  }
  const checking = Object.values(health).includes('checking');
  return (
    <Stack direction="column" gap={1}>
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Text color="secondary">
          {sources.length} data source{sources.length === 1 ? '' : 's'} use connectors.
        </Text>
        <Button
          size="sm"
          variant="secondary"
          icon={checking ? 'spinner' : 'heart-rate'}
          disabled={checking}
          onClick={() => check(sources.map((ds) => ds.uid))}
        >
          Check health
        </Button>
      </Stack>
      {sources.map((ds) => {
        const h = health[ds.uid];
        const c = ds.jsonData?.connector;
        const entry = connectors.find((x) => x.id === c?.metadata.id);
        const upgrade =
          entry?.latestVersion && c?.metadata.version && entry.latestVersion !== c.metadata.version
            ? entry.latestVersion
            : undefined;
        return (
          <div key={ds.uid} role="group" aria-label={ds.name}>
            <Card noMargin href={`/connections/datasources/edit/${ds.uid}`}>
              <Card.Heading>{ds.name}</Card.Heading>
              <Card.Meta>
                {c
                  ? [
                      `${c.metadata.name} v${c.metadata.version ?? '?'}`,
                      `${c.capabilities.filter((x) => !x.disabled).length} capabilities`,
                    ]
                  : ['No connector configured']}
              </Card.Meta>
              <Card.Tags>
                <Stack direction="row" gap={1}>
                  {upgrade && <Badge color="blue" icon="arrow-up" text={`v${upgrade} available`} />}
                  {entry?.status === 'deprecated' && <Badge color="orange" text="Connector deprecated" />}
                  {c && !entry && <Badge color="darkgrey" text="Imported" />}
                  {h === 'checking' && <Badge color="darkgrey" icon="spinner" text="Checking" />}
                  {h && h !== 'checking' && (
                    <Badge
                      color={h.status === 'OK' ? 'green' : 'red'}
                      icon={h.status === 'OK' ? 'check' : 'exclamation-triangle'}
                      text={h.status === 'OK' ? 'Healthy' : 'Failing'}
                      tooltip={h.message}
                    />
                  )}
                </Stack>
              </Card.Tags>
              {h && h !== 'checking' && h.status !== 'OK' && h.message && (
                <Card.Description>{h.message}</Card.Description>
              )}
              <Card.SecondaryActions>
                <Button
                  size="sm"
                  variant="secondary"
                  icon="heart-rate"
                  disabled={h === 'checking'}
                  onClick={(e) => {
                    e.preventDefault();
                    check([ds.uid]);
                  }}
                >
                  Check
                </Button>
                <LinkButton
                  size="sm"
                  variant="secondary"
                  icon="compass"
                  href={`${prefixRoute(ROUTES.Explore)}?var-ds=${ds.uid}`}
                >
                  Explore
                </LinkButton>
                {entry && (
                  <LinkButton size="sm" variant="secondary" icon="cog" href={connectorUrl(entry.id)}>
                    Connector
                  </LinkButton>
                )}
              </Card.SecondaryActions>
            </Card>
          </div>
        );
      })}
      <Text color="secondary">
        Data sources pin a connector version; upgrades are applied in each data source&apos;s settings.
      </Text>
    </Stack>
  );
}
