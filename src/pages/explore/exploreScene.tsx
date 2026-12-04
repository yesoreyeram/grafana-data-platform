import React, { useEffect, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { getDataSourceSrv } from '@grafana/runtime';
import {
  DataSourceVariable,
  EmbeddedScene,
  PanelBuilders,
  SceneControlsSpacer,
  SceneFlexItem,
  SceneFlexLayout,
  SceneObjectBase,
  SceneComponentProps,
  SceneObjectState,
  SceneQueryRunner,
  SceneRefreshPicker,
  SceneTimePicker,
  SceneTimeRange,
  SceneVariableSet,
  VariableValueSelectors,
  VizPanel,
  sceneGraph,
} from '@grafana/scenes';
import { Alert, LinkButton, LoadingPlaceholder, useStyles2 } from '@grafana/ui';

import { DATASOURCE_PLUGIN_ID, prefixRoute, ROUTES } from '../../constants';
import { QueryEditor } from '../../datasource/components/QueryEditor';
import { DataSource } from '../../datasource/datasource';
import { StudioQuery } from '../../datasource/types';

interface QueryEditorState extends SceneObjectState {
  query: StudioQuery;
  runner: SceneQueryRunner;
  panel: VizPanel;
}

/**
 * Renders the selected Data Studio data source's generated query editor and
 * drives the scene's query runner and visualization type from it.
 */
export class StudioQueryEditorScene extends SceneObjectBase<QueryEditorState> {
  static Component = StudioQueryEditorRenderer;

  run(query: StudioQuery, ds: DataSource) {
    this.setState({ query });
    const cap = ds.capability(query.operation);
    const viz = cap?.output.format === 'timeseries' ? 'timeseries' : 'table';
    if (this.state.panel.state.pluginId !== viz) {
      this.state.panel.changePluginType(viz);
    }
    this.state.runner.setState({ datasource: { uid: ds.uid, type: DATASOURCE_PLUGIN_ID }, queries: [query] });
    this.state.runner.runQueries();
  }
}

function StudioQueryEditorRenderer({ model }: SceneComponentProps<StudioQueryEditorScene>) {
  const styles = useStyles2(getStyles);
  const { query } = model.useState();
  const variable = sceneGraph.lookupVariable('ds', model) as DataSourceVariable | undefined;
  const { value, options } = variable?.useState() ?? { value: undefined, options: [] };
  const [ds, setDs] = useState<DataSource>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!value) {
      return;
    }
    let cancelled = false;
    getDataSourceSrv()
      .get({ uid: String(value), type: DATASOURCE_PLUGIN_ID })
      .then((d) => {
        if (cancelled) {
          return;
        }
        const studio = d as unknown as DataSource;
        setDs(studio);
        setError(undefined);
        // Start with the data source's default operation when switching.
        const q = { refId: 'A', ...studio.getDefaultQuery('explore' as never) } as StudioQuery;
        if (q.operation) {
          model.run(q, studio);
        }
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [value, model]);

  if (variable && options.length === 0 && !variable.state.loading) {
    return (
      <Alert severity="info" title="No Data Studio data sources yet">
        Publish a connector and create a data source from it, then come back to explore it.{' '}
        <LinkButton size="sm" variant="secondary" href={prefixRoute(ROUTES.Connectors)}>
          Go to connectors
        </LinkButton>
      </Alert>
    );
  }
  if (error) {
    return <Alert severity="error" title={error} />;
  }
  if (!ds) {
    return <LoadingPlaceholder text="Loading data source…" />;
  }
  return (
    <div className={styles.editor}>
      <QueryEditor
        datasource={ds}
        query={query}
        onChange={(q) => model.setState({ query: q })}
        onRunQuery={() => model.run(model.state.query, ds)}
      />
    </div>
  );
}

export function getExploreScene(): EmbeddedScene {
  const runner = new SceneQueryRunner({ datasource: { type: DATASOURCE_PLUGIN_ID }, queries: [], maxDataPoints: 1000 });
  const panel = PanelBuilders.table().setTitle('Result').setHoverHeader(false).build();
  const editor = new StudioQueryEditorScene({ query: { refId: 'A' } as StudioQuery, runner, panel });
  return new EmbeddedScene({
    $timeRange: new SceneTimeRange({ from: 'now-6h', to: 'now' }),
    $variables: new SceneVariableSet({
      variables: [new DataSourceVariable({ name: 'ds', label: 'Data source', pluginId: DATASOURCE_PLUGIN_ID })],
    }),
    $data: runner,
    controls: [
      new VariableValueSelectors({}),
      new SceneControlsSpacer(),
      new SceneTimePicker({}),
      new SceneRefreshPicker({}),
    ],
    body: new SceneFlexLayout({
      direction: 'column',
      children: [
        new SceneFlexItem({ height: 'auto', body: editor }),
        new SceneFlexItem({ minHeight: 480, body: panel }),
      ],
    }),
  });
}

const getStyles = (theme: GrafanaTheme2) => ({
  editor: css({
    padding: theme.spacing(2),
    border: `1px solid ${theme.colors.border.weak}`,
    borderRadius: theme.shape.radius.default,
    background: theme.colors.background.primary,
  }),
});
