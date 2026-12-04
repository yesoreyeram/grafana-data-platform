import { CustomVariableSupport, DataQueryRequest, DataQueryResponse } from '@grafana/data';
import { Observable } from 'rxjs';

import { QueryEditor } from './components/QueryEditor';
import type { DataSource } from './datasource';
import { StudioQuery } from './types';

/**
 * Template variables reuse the generated query editor. Values come from the
 * first field of the result (and labels from a field named "text" if present).
 */
export class StudioVariableSupport extends CustomVariableSupport<DataSource, StudioQuery> {
  editor = QueryEditor;

  constructor(private readonly datasource: DataSource) {
    super();
  }

  query(request: DataQueryRequest<StudioQuery>): Observable<DataQueryResponse> {
    return this.datasource.query(request);
  }
}
