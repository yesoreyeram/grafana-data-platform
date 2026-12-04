import { DataSourcePlugin } from '@grafana/data';

import { ConfigEditor } from './components/ConfigEditor';
import { QueryEditor } from './components/QueryEditor';
import { DataSource } from './datasource';
import { StudioOptions, StudioQuery, StudioSecureOptions } from './types';

export const plugin = new DataSourcePlugin<DataSource, StudioQuery, StudioOptions, StudioSecureOptions>(DataSource)
  .setConfigEditor(ConfigEditor)
  .setQueryEditor(QueryEditor);
