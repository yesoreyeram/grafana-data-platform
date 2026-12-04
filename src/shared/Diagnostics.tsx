import React from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Alert, Icon, IconName, Stack, Text, useStyles2 } from '@grafana/ui';

import { Diagnostic } from './types';

const icon: Record<Diagnostic['severity'], IconName> = {
  error: 'exclamation-circle',
  warning: 'exclamation-triangle',
  info: 'info-circle',
};

/** A compact, severity-ordered list of diagnostics with their JSON paths. */
export function DiagnosticsList({ diagnostics, title }: { diagnostics?: Diagnostic[]; title?: string }) {
  const styles = useStyles2(getStyles);
  if (!diagnostics?.length) {
    return null;
  }
  const order = { error: 0, warning: 1, info: 2 };
  const sorted = [...diagnostics].sort((a, b) => order[a.severity] - order[b.severity]);
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  return (
    <Alert
      severity={errors > 0 ? 'error' : sorted[0].severity === 'warning' ? 'warning' : 'info'}
      title={title ?? (errors > 0 ? `${errors} error${errors === 1 ? '' : 's'} to fix` : 'Review these notes')}
    >
      <ul className={styles.list} aria-label="Diagnostics">
        {sorted.map((d, i) => (
          <li key={i}>
            <Stack direction="row" gap={1} alignItems="baseline">
              <Icon name={icon[d.severity]} className={styles[d.severity]} />
              {d.path && <code className={styles.path}>{d.path}</code>}
              <Text>{d.message}</Text>
            </Stack>
          </li>
        ))}
      </ul>
    </Alert>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  list: css({ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: theme.spacing(0.5) }),
  path: css({ fontSize: theme.typography.sm.fontSize }),
  error: css({ color: theme.colors.error.text }),
  warning: css({ color: theme.colors.warning.text }),
  info: css({ color: theme.colors.info.text }),
});
