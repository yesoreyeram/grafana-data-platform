import { parse, stringify } from 'yaml';

/** Parses a JSON or YAML document. */
export function parseDocument<T = unknown>(text: string): T {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('The document is empty');
  }
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed) as T;
  }
  return parse(trimmed, { maxAliasCount: 0 }) as T;
}

export function toYAML(value: unknown): string {
  return stringify(value, { lineWidth: 0 });
}

export function toJSON(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/** Triggers a browser download of text content. */
export function download(filename: string, content: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatBytes(n: number): string {
  if (n < 1024) {
    return `${n} B`;
  }
  if (n < 1024 * 1024) {
    return `${(n / 1024).toFixed(1)} KB`;
  }
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDuration(ns: number): string {
  const ms = ns / 1e6;
  return ms < 1 ? `${ms.toFixed(2)} ms` : `${Math.round(ms)} ms`;
}
