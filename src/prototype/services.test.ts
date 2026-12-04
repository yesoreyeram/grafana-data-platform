import { describe, expect, it } from 'vitest';
import { createServices, evaluateFunction } from './services';

describe('mock workspace', () => {
  it('persists mapped connectors and connected queries without network services', async () => {
    const memory = new Map<string, string>();
    const storage = {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => {
        memory.set(key, value);
      },
    };
    const service = createServices(storage, 0);
    const original = service.state().connectors[0]!;
    const connector = await service.connectors.duplicate(original.id);
    const published = await service.connectors.publish(connector.id);
    const connection = await service.connections.save({
      ...service.state().connections[0]!,
      id: 'custom',
      connectorId: published.id,
      version: published.version,
    });
    const query = await service.queries.save({
      id: 'check',
      connectionId: connection.id,
      capabilityId: 'orders',
      name: 'EU failed',
      values: { status: 'Failed', region: 'EU' },
      range: 'Last 24 hours',
    });
    expect((await service.queries.run(query)).rows.map((row) => row.id)).toEqual(['ORD-1042']);
    const reloaded = createServices(storage, 0);
    expect(reloaded.state().queries[0]?.id).toBe('check');
    expect(reloaded.state().connectors.some((item) => item.id === connector.id)).toBe(true);
  });

  it('joins fixture sources and reports invalid graph connections', async () => {
    const service = createServices(undefined, 0);
    for (const pipeline of service.state().pipelines) {
      const output = await service.pipelines.run(pipeline);
      expect(output.outcome).toBe('Success');
      expect(output.rows).toHaveLength(3);
      expect(output.steps?.joined).toHaveLength(3);
    }
    const pipeline = service.state().pipelines[0]!;
    const invalid = await service.pipelines.run({
      ...pipeline,
      nodes: [{ id: 'cycle', inputs: ['cycle'], config: '', type: 'Join' }],
    });
    expect(invalid.outcome).toBe('Failed');
    expect(invalid.error).toContain('cycle');
  });

  it('rejects write operations on discovery and simulates fixing response drift', async () => {
    const service = createServices(undefined, 0);
    const discovered = await service.discovery.discover(
      'orders',
      'OpenAPI / Swagger',
      'paths:\n  /orders:\n    get: {}\n    post: {}'
    );
    expect(discovered.map(({ enabled }) => enabled)).toEqual([true, false]);
    expect((await service.tests.run('API schema change', 'orders', 'API schema change')).outcome).toBe(
      'Failed'
    );
    await service.connectors.save({ ...service.state().connectors[0]!, mapping: 'state' });
    expect((await service.tests.run('API schema change', 'orders', 'API schema change')).rows[0]?.state).toBe(
      'Failed'
    );
  });

  it('publishes immutable snapshots and enforces simulated permissions', async () => {
    const service = createServices(undefined, 0);
    const first = service.state().products[0]!;
    await service.publishing.publish({ ...first, access: 'Publisher', rows: [{ id: 'new version' }] }, true);
    expect((await service.publishing.invoke(first.id, {}, 'Viewer', 'None')).outcome).toBe('Failed');
    await service.publishing.rollback(first.id);
    const execution = await service.publishing.invoke(first.id, {}, 'Viewer', 'None');
    expect(execution.outcome).toBe('Success');
    expect(execution.rows).toEqual(first.rows);
  });

  it('evaluates the documented arithmetic grammar without evaluating code', () => {
    expect(evaluateFunction('100 - input * 5', 2)).toBe(90);
    expect(() => evaluateFunction('input / 0', 2)).toThrow('finite');
    expect(() => evaluateFunction('input ** 2', 2)).toThrow('Use input');
  });
});
