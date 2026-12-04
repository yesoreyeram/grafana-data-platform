import React, { useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Card, Icon, IconButton, LinkButton, Stack, Text, useStyles2 } from '@grafana/ui';

import { grafana } from '../../api/client';
import { connectorUrl, prefixRoute, ROUTES } from '../../constants';
import { useLoader } from '../../shared/hooks';
import { ConnectorSummary } from '../../shared/types';

export const GETTING_STARTED_DISMISSED_KEY = 'yesoreyeram-datastudio-app.gettingStarted.dismissed';

export interface ChecklistStep {
  id: string;
  title: string;
  description: string;
  done: boolean;
  href?: string;
  action?: string;
}

/** Works out the onboarding steps from what exists already (FR-008). */
export function checklistSteps(connectors: ConnectorSummary[], dataSources: number): ChecklistStep[] {
  const first = connectors[0];
  const published = connectors.find((c) => c.latestVersion);
  return [
    {
      id: 'create',
      title: 'Create a connector',
      description: 'Import an OpenAPI document, from a file, a URL or an example.',
      done: connectors.length > 0,
      href: prefixRoute(ROUTES.NewConnector),
      action: 'New connector',
    },
    {
      id: 'test',
      title: 'Test it with live data',
      description: 'Enter a base URL and credentials on the Test tab and run an operation.',
      done: !!published,
      href: first ? `${connectorUrl(first.id)}?tab=preview` : undefined,
      action: 'Open Test tab',
    },
    {
      id: 'publish',
      title: 'Publish a version',
      description: 'Data sources pin a published, immutable version.',
      done: !!published,
      href: first ? `${connectorUrl(first.id)}?tab=publish` : undefined,
      action: 'Publish',
    },
    {
      id: 'datasource',
      title: 'Create a data source',
      description: 'Add a connection with its own URL and credentials.',
      done: dataSources > 0,
      href: published ? `${connectorUrl(published.id)}?tab=publish` : undefined,
      action: 'Create data source',
    },
    {
      id: 'query',
      title: 'Query it',
      description: 'Use the data source in Explore or on a dashboard.',
      done: false,
      href: dataSources > 0 ? prefixRoute(ROUTES.Explore) : undefined,
      action: 'Open Explore',
    },
  ];
}

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(GETTING_STARTED_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function GettingStarted({ connectors }: { connectors: ConnectorSummary[] }) {
  const styles = useStyles2(getStyles);
  const [dismissed, setDismissed] = useState(readDismissed);
  const dataSources = useLoader(() => grafana.listStudioDataSources().catch(() => []));
  if (dismissed || dataSources.loading) {
    return null;
  }
  const steps = checklistSteps(connectors, dataSources.value?.length ?? 0);
  // The last step cannot be detected; once a data source exists, onboarding is done.
  if (steps.slice(0, -1).every((s) => s.done)) {
    return null;
  }
  const next = steps.find((s) => !s.done);
  const dismiss = () => {
    try {
      window.localStorage.setItem(GETTING_STARTED_DISMISSED_KEY, 'true');
    } catch {
      // Storage may be unavailable; hide it for this visit only.
    }
    setDismissed(true);
  };
  return (
    <Card noMargin>
      <Card.Heading>Getting started</Card.Heading>
      <Card.Description>
        <ol className={styles.list} aria-label="Getting started">
          {steps.map((s) => (
            <li key={s.id} className={styles.step}>
              <Icon
                name={s.done ? 'check-circle' : 'circle'}
                className={s.done ? styles.done : undefined}
                aria-label={s.done ? 'Done' : 'To do'}
              />
              <Stack direction="column" gap={0}>
                <Text weight={s === next ? 'medium' : 'regular'}>{s.title}</Text>
                <Text color="secondary" variant="bodySmall">
                  {s.description}
                </Text>
              </Stack>
              {s === next && s.href && (
                <LinkButton size="sm" variant="secondary" href={s.href}>
                  {s.action}
                </LinkButton>
              )}
            </li>
          ))}
        </ol>
      </Card.Description>
      <Card.SecondaryActions>
        <IconButton name="times" tooltip="Hide the checklist" onClick={dismiss} />
      </Card.SecondaryActions>
    </Card>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  list: css({ listStyle: 'none', display: 'grid', gap: theme.spacing(1), marginTop: theme.spacing(1) }),
  step: css({ display: 'flex', alignItems: 'center', gap: theme.spacing(1.5) }),
  done: css({ color: theme.colors.success.text }),
});
