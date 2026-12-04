import pluginJson from './plugin.json';

export const PLUGIN_ID = pluginJson.id;
export const DATASOURCE_PLUGIN_ID = 'yesoreyeram-datastudio-datasource';
export const PLUGIN_BASE_URL = `/a/${PLUGIN_ID}`;
export const RESOURCES_URL = `/api/plugins/${PLUGIN_ID}/resources`;

export enum ROUTES {
  Connectors = 'connectors',
  NewConnector = 'connectors/new',
  Connections = 'connections',
  Explore = 'explore',
  Activity = 'activity',
}

export const prefixRoute = (route: string) => `${PLUGIN_BASE_URL}/${route}`;
export const connectorUrl = (id: string) => prefixRoute(`${ROUTES.Connectors}/${encodeURIComponent(id)}`);
