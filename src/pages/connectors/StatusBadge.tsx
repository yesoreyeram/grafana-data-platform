import React from 'react';
import { Badge, BadgeColor, IconName } from '@grafana/ui';

import { LifecycleStatus } from '../../shared/types';

const look: Record<LifecycleStatus, { color: BadgeColor; icon: IconName; text: string }> = {
  draft: { color: 'darkgrey', icon: 'pen', text: 'Draft' },
  validated: { color: 'blue', icon: 'check', text: 'Validated' },
  published: { color: 'green', icon: 'check-circle', text: 'Published' },
  deprecated: { color: 'orange', icon: 'exclamation-triangle', text: 'Deprecated' },
  archived: { color: 'darkgrey', icon: 'archive-alt', text: 'Archived' },
};

export function StatusBadge({ status }: { status: LifecycleStatus }) {
  const l = look[status] ?? look.draft;
  return <Badge color={l.color} icon={l.icon} text={l.text} />;
}
