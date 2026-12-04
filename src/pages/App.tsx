import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { SceneApp, SceneAppPage, useSceneApp } from '@grafana/scenes';

import { PLUGIN_BASE_URL, ROUTES, prefixRoute } from '../constants';
import { ActivityPage } from './ActivityPage';
import { ConnectionsPage } from './ConnectionsPage';
import { ConnectorsList } from './connectors/ConnectorsList';
import { NewConnector } from './connectors/NewConnector';
import { ConnectorDetail } from './detail/ConnectorDetail';
import { getExploreScene } from './explore/exploreScene';
import { reactScene } from './sceneUtils';

function connectorsPage(): SceneAppPage {
  const page: SceneAppPage = new SceneAppPage({
    title: 'Connectors',
    subTitle: 'Discover, define, test and publish connectors to APIs, without writing plugin code.',
    titleImg: 'public/plugins/yesoreyeram-datastudio-app/img/logo.svg',
    url: prefixRoute(ROUTES.Connectors),
    routePath: `${ROUTES.Connectors}/*`,
    getScene: () => reactScene(ConnectorsList, {}),
    drilldowns: [
      {
        routePath: 'new',
        getPage: (_, parent) =>
          new SceneAppPage({
            title: 'New connector',
            subTitle: 'Start from an OpenAPI document, an example, an exported definition or a blank connector.',
            url: prefixRoute(ROUTES.NewConnector),
            routePath: 'new',
            getParentPage: () => parent,
            getScene: () => reactScene(NewConnector, {}),
          }),
      },
      {
        routePath: ':id/*',
        getPage: (match, parent) => {
          const id = decodeURIComponent(match.params.id ?? '');
          const page: SceneAppPage = new SceneAppPage({
            title: id,
            url: prefixRoute(`${ROUTES.Connectors}/${encodeURIComponent(id)}`),
            routePath: ':id/*',
            getParentPage: () => parent,
            // The page title follows the connector's name once it is loaded.
            getScene: () =>
              reactScene(ConnectorDetail, {
                id,
                onTitle: (title: string) => page.state.title !== title && page.setState({ title }),
              }),
          });
          return page;
        },
      },
    ],
  });
  return page;
}

function getSceneApp() {
  return new SceneApp({
    pages: [
      connectorsPage(),
      new SceneAppPage({
        title: 'Connections',
        subTitle: 'Grafana data sources that use a Data Studio connector.',
        url: prefixRoute(ROUTES.Connections),
        routePath: `${ROUTES.Connections}/*`,
        getScene: () => reactScene(ConnectionsPage, {}),
      }),
      new SceneAppPage({
        title: 'Explore',
        subTitle: 'Run connector operations against a data source and visualize the result.',
        url: prefixRoute(ROUTES.Explore),
        routePath: `${ROUTES.Explore}/*`,
        preserveUrlKeys: ['from', 'to', 'var-ds'],
        getScene: getExploreScene,
      }),
      new SceneAppPage({
        title: 'Activity',
        subTitle: 'Audit trail of connector changes in this organization.',
        url: prefixRoute(ROUTES.Activity),
        routePath: `${ROUTES.Activity}/*`,
        getScene: () => reactScene(ActivityPage, {}),
      }),
    ],
  });
}

export default function App() {
  const scene = useSceneApp(getSceneApp);
  const location = useLocation();
  if (location.pathname.replace(/\/$/, '') === PLUGIN_BASE_URL) {
    return <Navigate to={prefixRoute(ROUTES.Connectors)} replace />;
  }
  return <scene.Component model={scene} />;
}
