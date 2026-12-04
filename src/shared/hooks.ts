import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '../api/client';
import { StudioSettings } from './types';

export interface AsyncState<T> {
  value?: T;
  error?: Error;
  loading: boolean;
  reload: () => void;
}

/** Runs an async loader on mount and whenever deps change; ignores stale results. */
export function useLoader<T>(load: () => Promise<T>, deps: unknown[] = []): AsyncState<T> {
  const [state, setState] = useState<{ value?: T; error?: Error; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const id = ++seq.current;
    load().then(
      (value) => id === seq.current && setState({ value, loading: false }),
      (error: Error) => id === seq.current && setState({ error, loading: false })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const reload = useCallback(() => {
    setState((s) => ({ ...s, loading: true }));
    setTick((t) => t + 1);
  }, []);
  return { ...state, reload };
}

let settingsPromise: Promise<StudioSettings> | undefined;

/** Plugin settings (the caller's role, network policy and limits), fetched once. */
export function useStudioSettings(): StudioSettings | undefined {
  const [settings, setSettings] = useState<StudioSettings>();
  useEffect(() => {
    settingsPromise ??= api.settings().catch((e) => {
      settingsPromise = undefined;
      throw e;
    });
    settingsPromise.then(setSettings, () => undefined);
  }, []);
  return settings;
}

const rank: Record<string, number> = { Viewer: 1, Editor: 2, Admin: 3 };

/** Whether the caller's role meets `min`. Unknown roles are treated as Viewer. */
export function hasRole(settings: StudioSettings | undefined, min: 'Viewer' | 'Editor' | 'Admin'): boolean {
  return (rank[settings?.role ?? 'Viewer'] ?? 1) >= rank[min];
}
