import React, { useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { dateTimeFormatTimeAgo, GrafanaTheme2 } from '@grafana/data';
import {
  Alert,
  Card,
  EmptyState,
  FilterInput,
  LinkButton,
  LoadingPlaceholder,
  RadioButtonGroup,
  Stack,
  TagList,
  Text,
  useStyles2,
} from '@grafana/ui';

import { api } from '../../api/client';
import { connectorUrl, prefixRoute, ROUTES } from '../../constants';
import { hasRole, useLoader, useStudioSettings } from '../../shared/hooks';
import { ConnectorSummary } from '../../shared/types';
import { GettingStarted } from './GettingStarted';
import { StatusBadge } from './StatusBadge';

type Filter = 'all' | 'draft' | 'published' | 'retired';

const filterOptions: Array<{ label: string; value: Filter }> = [
  { label: 'All', value: 'all' },
  { label: 'Drafts', value: 'draft' },
  { label: 'Published', value: 'published' },
  { label: 'Deprecated / archived', value: 'retired' },
];

/** Capabilities whose id, name or tags contain the query. */
export function matchingCapabilities(c: ConnectorSummary, query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [];
  }
  return (c.capabilityIndex ?? [])
    .filter((cap) => [cap.id, cap.name, ...(cap.tags ?? [])].some((s) => s.toLowerCase().includes(q)))
    .map((cap) => cap.name || cap.id);
}

export function matches(c: ConnectorSummary, query: string, filter: Filter): boolean {
  const q = query.trim().toLowerCase();
  if (
    q &&
    ![c.id, c.name, c.description ?? '', ...(c.tags ?? [])].some((s) => s.toLowerCase().includes(q)) &&
    matchingCapabilities(c, q).length === 0
  ) {
    return false;
  }
  switch (filter) {
    case 'draft':
      return c.status === 'draft' || c.status === 'validated';
    case 'published':
      return c.status === 'published';
    case 'retired':
      return c.status === 'deprecated' || c.status === 'archived';
  }
  return true;
}

export function ConnectorsList() {
  const styles = useStyles2(getStyles);
  const settings = useStudioSettings();
  const connectors = useLoader(() => api.listConnectors());
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const visible = useMemo(
    () => (connectors.value ?? []).filter((c) => matches(c, query, filter)),
    [connectors.value, query, filter]
  );
  const canEdit = hasRole(settings, 'Editor');

  if (connectors.loading && !connectors.value) {
    return <LoadingPlaceholder text="Loading connectors…" />;
  }
  if (connectors.error) {
    return (
      <Alert severity="error" title="Could not load connectors">
        {connectors.error.message}
      </Alert>
    );
  }
  if ((connectors.value ?? []).length === 0) {
    return (
      <EmptyState
        variant="call-to-action"
        message="Connect Grafana to an API in minutes"
        button={
          canEdit ? (
            <LinkButton icon="plus" href={prefixRoute(ROUTES.NewConnector)}>
              Create your first connector
            </LinkButton>
          ) : undefined
        }
      >
        Import an OpenAPI document or start from an example. Data Studio generates the connection settings, the query
        editor and the result mapping; you test them with live data and publish a version your data sources can pin.
      </EmptyState>
    );
  }

  return (
    <Stack direction="column" gap={2}>
      {canEdit && <GettingStarted connectors={connectors.value ?? []} />}
      <Stack direction="row" gap={2} alignItems="center" wrap="wrap">
        <div className={styles.search}>
          <FilterInput placeholder="Search connectors, operations or tags" value={query} onChange={setQuery} />
        </div>
        <RadioButtonGroup options={filterOptions} value={filter} onChange={setFilter} />
        <div className={styles.grow} />
        {canEdit && (
          <LinkButton icon="plus" href={prefixRoute(ROUTES.NewConnector)}>
            New connector
          </LinkButton>
        )}
      </Stack>
      {visible.length === 0 && <Text color="secondary">No connectors match your search.</Text>}
      <ul className={styles.list} aria-label="Connectors">
        {visible.map((c) => (
          <li key={c.id}>
            <Card href={connectorUrl(c.id)} noMargin>
              <Card.Heading>{c.name}</Card.Heading>
              <Card.Description>
                {c.description}
                {matchingCapabilities(c, query).length > 0 && (
                  <div className={styles.hits}>
                    <Text color="secondary" variant="bodySmall">
                      Matching operations: {matchingCapabilities(c, query).slice(0, 5).join(', ')}
                      {matchingCapabilities(c, query).length > 5 && '…'}
                    </Text>
                  </div>
                )}
              </Card.Description>
              <Card.Meta>
                {[
                  <code key="id">{c.id}</code>,
                  `${c.capabilities} capabilities`,
                  c.latestVersion ? `Latest v${c.latestVersion}` : 'Not published',
                  `Updated ${dateTimeFormatTimeAgo(c.updatedAt)}${c.updatedBy ? ` by ${c.updatedBy}` : ''}`,
                ]}
              </Card.Meta>
              <Card.Tags>
                <Stack direction="row" gap={1} alignItems="center">
                  {!c.valid && <Text color="error">Has errors</Text>}
                  <StatusBadge status={c.status} />
                  {c.tags && <TagList tags={c.tags} />}
                </Stack>
              </Card.Tags>
            </Card>
          </li>
        ))}
      </ul>
    </Stack>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  search: css({ width: 360 }),
  grow: css({ flex: 1 }),
  hits: css({ marginTop: theme.spacing(0.5) }),
  list: css({ listStyle: 'none', display: 'grid', gap: theme.spacing(1) }),
});
