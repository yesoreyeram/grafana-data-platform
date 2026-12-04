import React from 'react';
import { css } from '@emotion/css';
import { dateTimeFormat, dateTimeFormatTimeAgo, GrafanaTheme2 } from '@grafana/data';
import { Alert, EmptyState, LoadingPlaceholder, TextLink, useStyles2 } from '@grafana/ui';

import { api } from '../api/client';
import { connectorUrl } from '../constants';
import { useLoader } from '../shared/hooks';

const labels: Record<string, string> = {
  'connector.created': 'Created',
  'definition.imported': 'Imported',
  'draft.updated': 'Draft saved',
  'connector.duplicated': 'Duplicated',
  'connector.published': 'Published',
  'connector.deprecated': 'Deprecated',
  'connector.archived': 'Archived',
  'connector.restored': 'Restored',
  'connector.deleted': 'Deleted',
};

export function ActivityPage() {
  const styles = useStyles2(getStyles);
  const events = useLoader(() => api.activity(200));
  if (events.loading && !events.value) {
    return <LoadingPlaceholder text="Loading activity…" />;
  }
  if (events.error) {
    return <Alert severity="error" title={events.error.message} />;
  }
  if (!events.value?.length) {
    return <EmptyState variant="not-found" message="No activity yet" />;
  }
  return (
    <table className={styles.table} aria-label="Activity">
      <thead>
        <tr>
          <th>When</th>
          <th>Action</th>
          <th>Connector</th>
          <th>Version</th>
          <th>By</th>
        </tr>
      </thead>
      <tbody>
        {events.value.map((e, i) => (
          <tr key={i}>
            <td title={dateTimeFormat(e.time)}>{dateTimeFormatTimeAgo(e.time)}</td>
            <td>{labels[e.action] ?? e.action}</td>
            <td>
              {e.action === 'connector.deleted' ? (
                e.connector
              ) : (
                <TextLink href={connectorUrl(e.connector)}>{e.connector}</TextLink>
              )}
            </td>
            <td>{e.version ? `v${e.version}` : ''}</td>
            <td>{e.actor ?? ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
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
