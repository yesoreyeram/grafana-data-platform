import React, { useState } from 'react';
import { dateTimeFormat } from '@grafana/data';
import { locationService } from '@grafana/runtime';
import {
  Alert,
  Button,
  ConfirmModal,
  Field,
  FieldSet,
  Input,
  Modal,
  Stack,
  TagsInput,
  Text,
  TextArea,
} from '@grafana/ui';

import { api } from '../../api/client';
import { connectorUrl, prefixRoute, ROUTES } from '../../constants';
import { slugify } from '../../shared/connector';
import { DiagnosticsList } from '../../shared/Diagnostics';
import { download } from '../../shared/documents';
import { ApiChanges } from './ApiChanges';
import { useEditor } from './context';

export function OverviewTab() {
  const { draft, setDraft, detail, canEdit, canAdmin, diagnostics, refresh } = useEditor();
  const [duplicating, setDuplicating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string>();
  const meta = draft.metadata;
  const setMeta = (patch: Partial<typeof meta>) => setDraft({ ...draft, metadata: { ...meta, ...patch } });

  const exportDraft = async (format: 'json' | 'yaml') => {
    const res = await api.exportConnector(detail.id, format);
    download(res.filename, res.content, format === 'json' ? 'application/json' : 'application/yaml');
  };

  const lifecycle = async (action: 'deprecate' | 'archive' | 'restore') => {
    setError(undefined);
    try {
      await api.lifecycle(detail.id, action);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Stack direction="column" gap={2}>
      <DiagnosticsList diagnostics={diagnostics} />
      {error && <Alert severity="error" title={error} onRemove={() => setError(undefined)} />}
      <FieldSet label="Details" disabled={!canEdit}>
        <Field label="Identifier" description="Used by data sources to find upgrades. It cannot be changed.">
          <Input id="meta-id" value={meta.id} width={50} disabled />
        </Field>
        <Field label="Name" required>
          <Input
            id="meta-name"
            value={meta.name}
            width={50}
            onChange={(e) => setMeta({ name: e.currentTarget.value })}
          />
        </Field>
        <Field label="Description">
          <TextArea
            id="meta-description"
            rows={3}
            value={meta.description ?? ''}
            onChange={(e) => setMeta({ description: e.currentTarget.value })}
          />
        </Field>
        <Stack direction="row" gap={2} wrap="wrap">
          <Field label="Owner">
            <Input
              id="meta-owner"
              width={30}
              value={meta.owner ?? ''}
              onChange={(e) => setMeta({ owner: e.currentTarget.value || undefined })}
            />
          </Field>
          <Field label="Documentation URL">
            <Input
              id="meta-docs"
              width={50}
              value={meta.documentation ?? ''}
              onChange={(e) => setMeta({ documentation: e.currentTarget.value || undefined })}
            />
          </Field>
        </Stack>
        <Field label="Tags">
          <TagsInput tags={meta.tags ?? []} onChange={(tags) => setMeta({ tags })} width={50} />
        </Field>
      </FieldSet>

      <ApiChanges />

      <FieldSet label="Lifecycle">
        <Text color="secondary" element="p">
          Created {dateTimeFormat(detail.createdAt)}. Last changed {dateTimeFormat(detail.updatedAt)}
          {detail.updatedBy ? ` by ${detail.updatedBy}` : ''}. Published versions: {detail.versions.length || 'none'}.
        </Text>
        <Stack direction="row" gap={1} wrap="wrap">
          <Button variant="secondary" icon="download-alt" onClick={() => exportDraft('json')}>
            Export JSON
          </Button>
          <Button variant="secondary" icon="download-alt" onClick={() => exportDraft('yaml')}>
            Export YAML
          </Button>
          {canEdit && (
            <Button variant="secondary" icon="copy" onClick={() => setDuplicating(true)}>
              Duplicate
            </Button>
          )}
          {canAdmin && detail.status === 'published' && (
            <Button variant="secondary" icon="exclamation-triangle" onClick={() => lifecycle('deprecate')}>
              Deprecate
            </Button>
          )}
          {canAdmin && (detail.status === 'published' || detail.status === 'deprecated') && (
            <Button variant="secondary" icon="archive-alt" onClick={() => lifecycle('archive')}>
              Archive
            </Button>
          )}
          {canAdmin && (detail.status === 'deprecated' || detail.status === 'archived') && (
            <Button variant="secondary" icon="history" onClick={() => lifecycle('restore')}>
              Restore
            </Button>
          )}
          {canAdmin && detail.versions.length === 0 && (
            <Button variant="destructive" icon="trash-alt" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          )}
        </Stack>
        {detail.status === 'deprecated' && (
          <Alert severity="warning" title="Deprecated">
            Existing data sources keep working, but new data sources should use another connector.
          </Alert>
        )}
      </FieldSet>

      <DuplicateModal
        isOpen={duplicating}
        onDismiss={() => setDuplicating(false)}
        sourceId={detail.id}
        sourceName={meta.name}
      />
      <ConfirmModal
        isOpen={deleting}
        title="Delete connector"
        body={`Delete the draft connector “${meta.name}”? This cannot be undone.`}
        confirmText="Delete"
        onDismiss={() => setDeleting(false)}
        onConfirm={async () => {
          try {
            await api.deleteConnector(detail.id);
            locationService.push(prefixRoute(ROUTES.Connectors));
          } catch (e) {
            setError((e as Error).message);
            setDeleting(false);
          }
        }}
      />
    </Stack>
  );
}

function DuplicateModal({
  isOpen,
  onDismiss,
  sourceId,
  sourceName,
}: {
  isOpen: boolean;
  onDismiss: () => void;
  sourceId: string;
  sourceName: string;
}) {
  const [name, setName] = useState(`${sourceName} (copy)`);
  const [error, setError] = useState<string>();
  const id = slugify(name);
  return (
    <Modal title="Duplicate connector" isOpen={isOpen} onDismiss={onDismiss}>
      <Field label="Name" description={`Identifier: ${id}`}>
        <Input id="duplicate-name" value={name} onChange={(e) => setName(e.currentTarget.value)} />
      </Field>
      {error && <Alert severity="error" title={error} />}
      <Modal.ButtonRow>
        <Button variant="secondary" onClick={onDismiss}>
          Cancel
        </Button>
        <Button
          disabled={!id}
          onClick={async () => {
            try {
              const d = await api.duplicateConnector(sourceId, id, name);
              onDismiss();
              locationService.push(connectorUrl(d.id));
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Duplicate
        </Button>
      </Modal.ButtonRow>
    </Modal>
  );
}
