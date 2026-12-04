import React from 'react';
import { Button, Combobox, ComboboxOption, IconButton, Input, Stack, Text } from '@grafana/ui';

import { Binding } from '../../shared/types';

interface Props {
  bindings?: Record<string, Binding>;
  onChange: (b: Record<string, Binding> | undefined) => void;
  /** Expressions offered in the source picker. */
  sources: Array<ComboboxOption<string>>;
  /** Names that are fixed (for example path placeholders). */
  fixedNames?: string[];
  disabled?: boolean;
  label: string;
}

const LITERAL = '__literal__';

/**
 * Maps request parameters to values: an input parameter, a connection
 * setting, the dashboard time range, or a constant.
 */
export function BindingsEditor({ bindings = {}, onChange, sources, fixedNames = [], disabled, label }: Props) {
  const names = [...new Set([...fixedNames, ...Object.keys(bindings)])];
  const options = [...sources, { value: LITERAL, label: 'Constant value', description: 'Always send the same value' }];

  const set = (name: string, b: Binding | undefined) => {
    const next = { ...bindings };
    if (b) {
      next[name] = b;
    } else {
      delete next[name];
    }
    onChange(Object.keys(next).length ? next : undefined);
  };

  const rename = (from: string, to: string) => {
    if (!to || to === from || to in bindings) {
      return;
    }
    const next: Record<string, Binding> = {};
    for (const [k, v] of Object.entries(bindings)) {
      next[k === from ? to : k] = v;
    }
    onChange(next);
  };

  return (
    <Stack direction="column" gap={1}>
      {names.length === 0 && <Text color="secondary">No {label.toLowerCase()}.</Text>}
      {names.map((name) => {
        const b = bindings[name];
        const isLiteral = b !== undefined && b.from === undefined;
        const fixed = fixedNames.includes(name);
        return (
          <Stack key={name} direction="row" gap={1} alignItems="center">
            <Input
              aria-label={`${label} name`}
              width={20}
              defaultValue={name}
              disabled={disabled || fixed}
              onBlur={(e) => rename(name, e.currentTarget.value.trim())}
            />
            <Text color="secondary">=</Text>
            <Combobox
              aria-label={`${name} source`}
              width={36}
              options={options}
              createCustomValue
              disabled={disabled}
              value={isLiteral ? LITERAL : (b?.from ?? null)}
              placeholder="Choose a value"
              onChange={(o) => set(name, o.value === LITERAL ? { value: '' } : { from: o.value })}
            />
            {isLiteral && (
              <Input
                aria-label={`${name} constant`}
                width={20}
                value={String(b.value ?? '')}
                disabled={disabled}
                onChange={(e) => set(name, { value: e.currentTarget.value })}
              />
            )}
            {!fixed && !disabled && (
              <IconButton name="trash-alt" tooltip={`Remove ${name}`} onClick={() => set(name, undefined)} />
            )}
          </Stack>
        );
      })}
      {!disabled && (
        <div>
          <Button
            size="sm"
            variant="secondary"
            icon="plus"
            onClick={() => {
              let i = names.length + 1;
              while (`param${i}` in bindings) {
                i++;
              }
              set(`param${i}`, { from: sources[0]?.value ?? 'input.value' });
            }}
          >
            Add {label.toLowerCase().replace(/s$/, '')}
          </Button>
        </div>
      )}
    </Stack>
  );
}
