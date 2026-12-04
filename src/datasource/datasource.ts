import { CoreApp, DataSourceInstanceSettings, ScopedVars } from '@grafana/data';
import { DataSourceWithBackend, getTemplateSrv } from '@grafana/runtime';
import { ComboboxOption } from '@grafana/ui';

import { lookupParameters } from '../shared/SchemaForm';
import { Capability, Connector, OptionsSource } from '../shared/types';
import { StudioOptions, StudioQuery } from './types';
import { StudioVariableSupport } from './variables';

export class DataSource extends DataSourceWithBackend<StudioQuery, StudioOptions> {
  readonly connector?: Connector;

  constructor(instanceSettings: DataSourceInstanceSettings<StudioOptions>) {
    super(instanceSettings);
    this.connector = instanceSettings.jsonData.connector;
    this.variables = new StudioVariableSupport(this);
  }

  /** Enabled capabilities, in definition order. */
  capabilities(): Capability[] {
    return (this.connector?.capabilities ?? []).filter((c) => !c.disabled);
  }

  capability(id?: string): Capability | undefined {
    return this.connector?.capabilities.find((c) => c.id === id);
  }

  getDefaultQuery(_: CoreApp): Partial<StudioQuery> {
    const first = this.capabilities().find((c) => c.type === 'query') ?? this.capabilities()[0];
    return { operation: first?.id, parameters: {} };
  }

  filterQuery(query: StudioQuery): boolean {
    return !query.hide && Boolean(query.operation);
  }

  /**
   * Interpolates template variables in parameter values before the query is
   * sent. Values are substituted as data, never into URLs or expressions; the
   * backend validates the resulting values against the capability schema.
   */
  applyTemplateVariables(query: StudioQuery, scopedVars: ScopedVars): StudioQuery {
    const srv = getTemplateSrv();
    const cap = this.capability(query.operation);
    const parameters: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(query.parameters ?? {})) {
      const isArray = cap?.inputSchema?.properties?.[name]?.type === 'array';
      if (typeof value === 'string') {
        if (isArray) {
          // Multi-value variables expand to a list.
          parameters[name] = srv
            .replace(value, scopedVars, 'csv')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        } else {
          parameters[name] = srv.replace(value, scopedVars);
        }
      } else if (Array.isArray(value)) {
        parameters[name] = value.flatMap((v) =>
          typeof v === 'string' ? srv.replace(v, scopedVars, 'csv').split(',') : [v]
        );
      } else {
        parameters[name] = value;
      }
    }
    return { ...query, parameters };
  }

  /** Loads dynamic dropdown values through the backend lookup endpoint. */
  async loadOptions(
    source: OptionsSource,
    values: Record<string, unknown> = {}
  ): Promise<Array<ComboboxOption<string>>> {
    const srv = getTemplateSrv();
    const parameters = Object.fromEntries(
      Object.entries(lookupParameters(source, values)).map(([k, v]) => [k, typeof v === 'string' ? srv.replace(v) : v])
    );
    const res = await this.postResource<Array<{ value: string; label: string }>>('options', { ...source, parameters });
    return res.map((o) => ({ value: o.value, label: o.label }));
  }
}
