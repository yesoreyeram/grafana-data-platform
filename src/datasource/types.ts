import { DataSourceJsonData } from '@grafana/data';
import { DataQuery } from '@grafana/schema';

import { Connector } from '../shared/types';

/** A saved query: a stable capability id plus parameters. Never credentials. */
export interface StudioQuery extends DataQuery {
  operation?: string;
  parameters?: Record<string, unknown>;
}

/** Non-secret data source settings (jsonData). */
export interface StudioOptions extends DataSourceJsonData {
  connector?: Connector;
  connectorChecksum?: string;
  previousConnector?: Connector;
  config?: Record<string, unknown>;
  timeout?: string;
  maxRows?: number;
  requestsPerSecond?: number;
}

/** Secret settings are keyed by the connector's declared secret names. */
export type StudioSecureOptions = Record<string, string>;
