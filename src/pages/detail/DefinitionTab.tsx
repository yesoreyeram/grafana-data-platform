import React, { useState } from 'react';
import { Alert, Button, CodeEditor, RadioButtonGroup, Stack, Text } from '@grafana/ui';

import { api } from '../../api/client';
import { DiagnosticsList } from '../../shared/Diagnostics';
import { parseDocument, toJSON, toYAML } from '../../shared/documents';
import { Connector } from '../../shared/types';
import { useEditor } from './context';

/** The canonical definition, editable as JSON or YAML. */
export function DefinitionTab() {
  const { draft, setDraft, canEdit, diagnostics } = useEditor();
  const [format, setFormat] = useState<'json' | 'yaml'>('yaml');
  const [error, setError] = useState<string>();
  // While unedited, the text follows the working copy; once edited it is local until applied.
  const [editedText, setEditedText] = useState<string>();
  const edited = editedText !== undefined;
  const text = editedText ?? (format === 'json' ? toJSON(draft) : toYAML(draft));
  const setText = (v: string) => setEditedText(v);
  const setEdited = (v: boolean) => !v && setEditedText(undefined);

  const apply = async () => {
    setError(undefined);
    try {
      const parsed = parseDocument<Connector>(text);
      if (parsed?.metadata?.id !== draft.metadata.id) {
        setError(`metadata.id must stay “${draft.metadata.id}”. Duplicate the connector to change its identifier.`);
        return;
      }
      // The server checks structure and unknown fields before we accept it.
      const res = await api.validateDocument({ content: text });
      setDraft(res.definition ?? parsed);
      setEdited(false);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Stack direction="column" gap={2}>
      <Stack direction="row" gap={2} alignItems="center" justifyContent="space-between">
        <Text color="secondary">
          The connector definition is the source of truth. Changes here apply to the working copy.
        </Text>
        <RadioButtonGroup
          options={[
            { label: 'YAML', value: 'yaml' },
            { label: 'JSON', value: 'json' },
          ]}
          value={format}
          disabled={edited}
          onChange={setFormat}
        />
      </Stack>
      <DiagnosticsList diagnostics={diagnostics} />
      <CodeEditor
        language={format}
        value={text}
        height={560}
        readOnly={!canEdit}
        showLineNumbers
        showMiniMap={false}
        onChange={setText}
        onBlur={(v) => v !== text && setText(v)}
      />
      {error && (
        <Alert severity="error" title="The definition could not be applied">
          {error}
        </Alert>
      )}
      {canEdit && (
        <Stack direction="row" gap={1}>
          <Button icon="check" disabled={!edited} onClick={apply}>
            Apply changes
          </Button>
          <Button variant="secondary" disabled={!edited} onClick={() => setEdited(false)}>
            Revert
          </Button>
        </Stack>
      )}
    </Stack>
  );
}
