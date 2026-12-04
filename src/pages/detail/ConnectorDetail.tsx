import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2, urlUtil } from '@grafana/data';
import { locationService } from '@grafana/runtime';
import {
  Alert,
  Badge,
  Button,
  LoadingPlaceholder,
  Stack,
  Tab,
  TabContent,
  TabsBar,
  Text,
  useStyles2,
} from '@grafana/ui';
import { useLocation } from 'react-router-dom';

import { ApiError, api } from '../../api/client';
import { hasRole, useLoader, useStudioSettings } from '../../shared/hooks';
import { Connector, ConnectorDetail as Detail, Diagnostic } from '../../shared/types';
import { StatusBadge } from '../connectors/StatusBadge';
import { CapabilitiesTab } from './CapabilitiesTab';
import { ConnectionTab } from './ConnectionTab';
import { EditorContext, EditorContextValue } from './context';
import { DefinitionTab } from './DefinitionTab';
import { OverviewTab } from './OverviewTab';
import { PreviewTab } from './PreviewTab';
import { PublishTab } from './PublishTab';

const tabs = [
  { id: 'overview', label: 'Overview', icon: 'info-circle' },
  { id: 'connection', label: 'Connection', icon: 'link' },
  { id: 'capabilities', label: 'Capabilities', icon: 'list-ul' },
  { id: 'preview', label: 'Test', icon: 'play' },
  { id: 'definition', label: 'Definition', icon: 'brackets-curly' },
  { id: 'publish', label: 'Publish', icon: 'rocket' },
] as const;

type TabId = (typeof tabs)[number]['id'];

export function ConnectorDetail({ id, onTitle }: { id: string; onTitle?: (title: string) => void }) {
  const styles = useStyles2(getStyles);
  const settings = useStudioSettings();
  const loaded = useLoader(() => api.getConnector(id), [id]);
  const location = useLocation();
  const tab = (new URLSearchParams(location.search).get('tab') as TabId) || 'overview';

  const [detail, setDetail] = useState<Detail>();
  const [draft, setDraftState] = useState<Connector>();
  const [dirty, setDirty] = useState(false);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; conflict: boolean }>();

  const adopt = useCallback((d: Detail) => {
    setDetail(d);
    setDraftState(d.draft);
    setDiagnostics(d.diagnostics ?? []);
    setDirty(false);
  }, []);

  // Adopt each freshly loaded detail (adjusting state during render, not in an effect).
  const [adopted, setAdopted] = useState<Detail>();
  if (loaded.value && loaded.value !== adopted) {
    setAdopted(loaded.value);
    adopt(loaded.value);
  }

  // Validate the working copy as it changes, without saving it.
  useEffect(() => {
    if (!dirty || !draft) {
      return;
    }
    const t = setTimeout(() => {
      api.validateDocument({ definition: draft }).then(
        (r) => setDiagnostics(r.diagnostics),
        () => undefined
      );
    }, 400);
    return () => clearTimeout(t);
  }, [draft, dirty]);

  const savedName = detail?.draft.metadata.name;
  useEffect(() => {
    if (savedName) {
      onTitle?.(savedName);
    }
  }, [savedName, onTitle]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) {
      return;
    }
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const save = useCallback(async () => {
    if (!detail || !draft) {
      return false;
    }
    setSaving(true);
    setError(undefined);
    try {
      adopt(await api.updateDraft(detail.id, draft, detail.draftRevision));
      return true;
    } catch (e) {
      const conflict = e instanceof ApiError && e.status === 409;
      setError({
        message: conflict
          ? 'Someone else changed this connector. Reload to see their changes; your edits will be lost.'
          : (e as Error).message,
        conflict,
      });
      return false;
    } finally {
      setSaving(false);
    }
  }, [detail, draft, adopt]);

  const ctx = useMemo<EditorContextValue | undefined>(
    () =>
      detail && draft
        ? {
            detail,
            draft,
            setDraft: (next) => {
              setDraftState(next);
              setDirty(true);
            },
            diagnostics,
            dirty,
            canEdit: hasRole(settings, 'Editor'),
            canAdmin: hasRole(settings, 'Admin'),
            settings,
            save,
            refresh: () => api.getConnector(detail.id).then(adopt),
          }
        : undefined,
    [detail, draft, diagnostics, dirty, settings, save, adopt]
  );

  if (loaded.error) {
    return (
      <Alert severity="error" title="Could not load the connector">
        {loaded.error.message}
      </Alert>
    );
  }
  if (!ctx) {
    return <LoadingPlaceholder text="Loading connector…" />;
  }

  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const goTo = (t: TabId) => locationService.push(urlUtil.renderUrl(location.pathname, { tab: t }));

  return (
    <EditorContext.Provider value={ctx}>
      <Stack direction="column" gap={2}>
        <div className={styles.header}>
          <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
            <Text color="secondary">
              <code>{ctx.detail.id}</code>
            </Text>
            <StatusBadge status={ctx.detail.status} />
            {ctx.detail.latestVersion && <Badge color="green" text={`v${ctx.detail.latestVersion}`} />}
            {errors > 0 ? (
              <Badge color="red" icon="exclamation-circle" text={`${errors} error${errors === 1 ? '' : 's'}`} />
            ) : (
              <Badge color="green" icon="check" text="Valid" />
            )}
            {dirty && <Badge color="orange" icon="pen" text="Unsaved changes" />}
          </Stack>
          {ctx.canEdit && (
            <Stack direction="row" gap={1}>
              <Button variant="secondary" disabled={!dirty || saving} onClick={() => adopt(ctx.detail)}>
                Discard
              </Button>
              <Button icon={saving ? 'spinner' : 'save'} disabled={!dirty || saving} onClick={save}>
                Save draft
              </Button>
            </Stack>
          )}
        </div>
        {error && (
          <Alert
            severity="error"
            title={error.conflict ? 'Edit conflict' : 'Could not save'}
            buttonContent={error.conflict ? 'Reload' : undefined}
            onRemove={error.conflict ? () => loaded.reload() : () => setError(undefined)}
          >
            {error.message}
          </Alert>
        )}
        <TabsBar>
          {tabs.map((t) => (
            <Tab
              key={t.id}
              label={t.label}
              icon={t.icon}
              active={tab === t.id}
              onChangeTab={() => goTo(t.id)}
              counter={t.id === 'capabilities' ? ctx.draft.capabilities.filter((c) => !c.disabled).length : undefined}
            />
          ))}
        </TabsBar>
        <TabContent>
          {tab === 'overview' && <OverviewTab />}
          {tab === 'connection' && <ConnectionTab />}
          {tab === 'capabilities' && <CapabilitiesTab />}
          {tab === 'preview' && <PreviewTab />}
          {tab === 'definition' && <DefinitionTab />}
          {tab === 'publish' && <PublishTab />}
        </TabContent>
      </Stack>
    </EditorContext.Provider>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  header: css({
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing(2),
    flexWrap: 'wrap',
    position: 'sticky',
    top: 0,
    zIndex: 1,
    background: theme.colors.background.canvas,
    padding: theme.spacing(1, 0),
  }),
});
