import React, { useId } from 'react';
import { DataSourceJsonData, DataSourcePlugin, QueryEditorProps } from '@grafana/data';
import { DataQuery } from '@grafana/schema';
import { DataSourceWithBackend } from '@grafana/runtime';
import { Button, Field, Input, Stack } from '@grafana/ui';

interface StudioQuery extends DataQuery {
  textField?: string;
  numberField?: string;
}

class StudioDataSource extends DataSourceWithBackend<StudioQuery, DataSourceJsonData> {}

function QueryEditor({ query, onChange, onRunQuery }: QueryEditorProps<StudioDataSource, StudioQuery>) {
  const textFieldId = useId();
  const numberFieldId = useId();

  return (
    <Stack direction="column" alignItems="flex-start">
      <Field label="Text field" htmlFor={textFieldId} description="Top-level string property in each JSON row">
        <Input
          id={textFieldId}
          value={query.textField ?? ''}
          onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange({ ...query, textField: event.currentTarget.value })}
        />
      </Field>
      <Field label="Number field" htmlFor={numberFieldId} description="Top-level numeric property in each JSON row">
        <Input
          id={numberFieldId}
          value={query.numberField ?? ''}
          onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange({ ...query, numberField: event.currentTarget.value })}
        />
      </Field>
      <Button type="button" onClick={onRunQuery}>Run query</Button>
    </Stack>
  );
}

export const plugin = new DataSourcePlugin(StudioDataSource).setQueryEditor(QueryEditor);
