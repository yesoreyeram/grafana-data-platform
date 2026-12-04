import { createContext, useContext } from 'react';

import { Connector, ConnectorDetail, Diagnostic, StudioSettings } from '../../shared/types';

export interface EditorContextValue {
  detail: ConnectorDetail;
  draft: Connector;
  /** Replaces the working copy; changes are saved explicitly. */
  setDraft: (next: Connector) => void;
  /** Diagnostics for the working copy, from the last validation. */
  diagnostics: Diagnostic[];
  dirty: boolean;
  canEdit: boolean;
  canAdmin: boolean;
  settings?: StudioSettings;
  /** Saves pending changes; resolves to false if saving failed. */
  save: () => Promise<boolean>;
  refresh: () => void;
}

export const EditorContext = createContext<EditorContextValue | undefined>(undefined);

export function useEditor(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) {
    throw new Error('useEditor must be used inside the connector editor');
  }
  return ctx;
}

/** Diagnostics whose path starts with `prefix`. */
export function diagnosticsAt(diags: Diagnostic[], prefix: string): Diagnostic[] {
  return diags.filter((d) => d.path === prefix || d.path?.startsWith(`${prefix}.`) || d.path?.startsWith(`${prefix}[`));
}
