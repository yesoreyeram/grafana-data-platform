import React from 'react';
import { Alert, Badge, Card, EmptyState, LinkButton, LoadingPlaceholder, Stack, Text } from '@grafana/ui';

import { api, grafana } from '../api/client';
import { connectorUrl, prefixRoute, ROUTES } from '../constants';
import { useLoader } from '../shared/hooks';

/** Data sources that use a connector, with their pinned version and upgrade status. */
export function ConnectionsPage() {
  const state = useLoader(() => Promise.all([grafana.listStudioDataSources(), api.listConnectors().catch(() => [])]));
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
  return (
    <Stack direction="column" gap={1}>
      {sources.map((ds) => {
        const c = ds.jsonData?.connector;
        const entry = connectors.find((x) => x.id === c?.metadata.id);
        const upgrade =
          entry?.latestVersion && c?.metadata.version && entry.latestVersion !== c.metadata.version
            ? entry.latestVersion
            : undefined;
        return (
          <Card key={ds.uid} noMargin href={`/connections/datasources/edit/${ds.uid}`}>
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
              </Stack>
            </Card.Tags>
            <Card.SecondaryActions>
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
        );
      })}
      <Text color="secondary">
        Data sources pin a connector version; upgrades are applied in each data source&apos;s settings.
      </Text>
    </Stack>
  );
}
