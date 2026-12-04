import React from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Alert, Badge, Stack, Text, useStyles2 } from '@grafana/ui';

import { formatBytes } from '../../shared/documents';
import { ExecutionPlan } from '../../shared/types';

/** Shows what an execution would do, with credentials redacted by the server. */
export function PlanView({ plan }: { plan: ExecutionPlan }) {
  const styles = useStyles2(getStyles);
  const allowed = plan.networkPolicy === 'allowed';
  const rows: Array<[string, React.ReactNode]> = [
    [
      'Request',
      <code key="r" className={styles.url}>
        {plan.method} {plan.url}
      </code>,
    ],
    [
      'Headers',
      plan.headers.length === 0 ? (
        <Text color="secondary">None</Text>
      ) : (
        <code key="h" className={styles.url}>
          {plan.headers.map((h) => `${h.name}: ${h.value}`).join('\n')}
        </code>
      ),
    ],
    [
      'Authentication',
      `${plan.authentication.type}${plan.authentication.tokenURL ? ` · token from ${plan.authentication.tokenURL}` : ''}${
        plan.authentication.scopes?.length ? ` · scopes ${plan.authentication.scopes.join(' ')}` : ''
      }${plan.authentication.secrets?.length ? ` · uses ${plan.authentication.secrets.join(', ')}` : ''}`,
    ],
    ['Pagination', plan.pagination ? `${plan.pagination.type}, up to ${plan.maxRequests} requests` : 'Single request'],
    ['Records', <code key="e">{plan.extraction}</code>],
    ['Fields', plan.fields.length ? plan.fields.join(', ') : <Text color="secondary">Inferred from the response</Text>],
    [
      'Limits',
      `timeout ${plan.timeout} · ${plan.maxRows} rows · ${formatBytes(plan.maxResponseBytes)} per response · ${
        plan.maxRetries
      } retr${plan.maxRetries === 1 ? 'y' : 'ies'}${
        plan.rateLimit ? ` · ${plan.rateLimit.requestsPerSecond} requests/s` : ''
      }${plan.cacheTTL ? ` · cached for ${plan.cacheTTL}` : ''}`,
    ],
    ['Allowed hosts', plan.allowedHosts.join(', ')],
  ];
  return (
    <Stack direction="column" gap={1}>
      <Stack direction="row" gap={1} alignItems="center">
        {allowed ? (
          <Badge color="green" icon="check" text="Allowed by the network policy" />
        ) : (
          <Badge color="red" icon="ban" text="Blocked by the network policy" />
        )}
        <Text color="secondary">Nothing was sent. Credentials are not shown.</Text>
      </Stack>
      {!allowed && <Alert severity="error" title={plan.networkPolicy} />}
      {plan.notices?.map((n) => (
        <Alert key={n} severity="warning" title={n} />
      ))}
      <table className={styles.table} aria-label="Execution plan">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <th>{k}</th>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Stack>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  url: css({ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }),
  table: css({
    borderCollapse: 'collapse',
    'th, td': {
      padding: theme.spacing(0.5, 1),
      textAlign: 'left',
      verticalAlign: 'top',
      borderBottom: `1px solid ${theme.colors.border.weak}`,
    },
    th: { color: theme.colors.text.secondary, fontWeight: theme.typography.fontWeightMedium, whiteSpace: 'nowrap' },
  }),
});
