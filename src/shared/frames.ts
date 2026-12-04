import { DataFrame, FieldType, getDefaultTimeRange, LoadingState, PanelData, toDataFrame } from '@grafana/data';

import { FieldType as SpecFieldType, PreviewResult } from './types';

const fieldType: Record<SpecFieldType, FieldType> = {
  string: FieldType.string,
  boolean: FieldType.boolean,
  int64: FieldType.number,
  float64: FieldType.number,
  time: FieldType.time,
};

/** Converts a preview result into a Grafana data frame for panel rendering. */
export function previewToFrame(result: PreviewResult, name = 'preview'): DataFrame {
  return toDataFrame({
    name,
    fields: result.columns.map((c) => ({
      name: c.name,
      type: fieldType[c.type] ?? FieldType.other,
      config: c.unit ? { unit: c.unit } : {},
      values: c.type === 'time' ? c.values.map((v) => (v == null ? null : new Date(v as string).getTime())) : c.values,
    })),
  });
}

export function panelData(frames: DataFrame[]): PanelData {
  return { series: frames, state: LoadingState.Done, timeRange: getDefaultTimeRange() };
}
