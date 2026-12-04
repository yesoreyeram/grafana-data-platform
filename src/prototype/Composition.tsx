import React, { useState } from 'react';
import { Button, Checkbox, Field, Input } from '@grafana/ui';
import { PageProps } from './context';
import { datasets } from './fixtures';
import {
  Entity,
  Execution,
  Failure,
  FunctionDefinition,
  NodeType,
  Pipeline,
  PipelineNode,
  Row,
  nodeTypes,
} from './model';
import { newId } from './services';
import {
  Code,
  FailurePicker,
  Feedback,
  Panel,
  Result,
  SelectField,
  Status,
  TraceView,
  useAction,
  useStudioStyles,
} from './ui';

const nodeHelp: Record<NodeType, string> = {
  'Data source query': 'Fixture name',
  'HTTP request': 'Fixture name',
  Function: 'function-id=numeric-field',
  Filter: 'field=value',
  Join: 'Shared key, for example service',
  Union: 'Combines rows from all linked inputs',
  Aggregation: 'Numeric field to sum. Leave blank to count rows.',
  'Field mapping': 'source=output',
  Condition: 'field=value',
  Assertion: 'field=value. Leave blank to require at least one row.',
  'Output dataset': 'Output dataset name',
};

export function PipelinePage({ state, services, focus, go }: PageProps) {
  const styles = useStudioStyles();
  const action = useAction();
  const [pipeline, setPipeline] = useState<Pipeline>(
    () =>
      state.pipelines.find((item) => item.id === focus) ??
      state.pipelines.find((item) => item.scenario === state.scenario) ??
      state.pipelines[0] ?? { id: newId('pipeline'), name: '', scenario: state.scenario, nodes: [] }
  );
  const [nodeId, setNodeId] = useState('');
  const [nodeType, setNodeType] = useState<NodeType>('Data source query');
  const [failure, setFailure] = useState<Failure>('None');
  const [result, setResult] = useState<Execution>();
  const node = pipeline.nodes.find((item) => item.id === nodeId);
  const patchNode = (fields: Partial<PipelineNode>) =>
    setPipeline((value) => ({
      ...value,
      nodes: value.nodes.map((item) => (item.id === nodeId ? { ...item, ...fields } : item)),
    }));
  function addNode() {
    const id = newId(nodeType);
    const config =
      nodeType === 'Join'
        ? 'service'
        : ['Data source query', 'HTTP request'].includes(nodeType)
          ? (Object.keys(datasets)[0] ?? '')
          : '';
    setPipeline({ ...pipeline, nodes: [...pipeline.nodes, { id, type: nodeType, config, inputs: [] }] });
    setNodeId(id);
  }
  return (
    <div className={styles.stack}>
      <div className={styles.controls}>
        <SelectField
          label="Saved pipeline"
          value={state.pipelines.some((p) => p.id === pipeline.id) ? pipeline.id : ''}
          placeholder="Choose a pipeline"
          options={state.pipelines.map((item) => ({ value: item.id, label: item.name }))}
          onChange={(id) => {
            const item = state.pipelines.find((entry) => entry.id === id);
            if (item) {
              setPipeline(item);
              setNodeId('');
              setResult(undefined);
            }
          }}
        />
        <Field label="Pipeline name" htmlFor="pipeline-name">
          <Input
            id="pipeline-name"
            value={pipeline.name}
            onChange={(event) => setPipeline({ ...pipeline, name: event.currentTarget.value })}
          />
        </Field>
        <Button
          variant="secondary"
          onClick={() => {
            setPipeline({ id: newId('pipeline'), scenario: state.scenario, name: '', nodes: [] });
            setNodeId('');
            setResult(undefined);
          }}
        >
          New pipeline
        </Button>
      </div>
      <Panel title="Pipeline graph">
        <div className={styles.controls}>
          <SelectField<NodeType>
            label="Node type"
            value={nodeType}
            options={[...nodeTypes]}
            onChange={setNodeType}
          />
          <Button onClick={addNode} icon="plus">
            Add node
          </Button>
        </div>
        <Graph nodes={pipeline.nodes} selected={nodeId} select={setNodeId} runs={result?.steps} />
      </Panel>
      <div className={styles.two}>
        <div className={styles.stack}>
          {node && (
            <Panel title={`Configure ${node.type.toLowerCase()}`}>
              {['Data source query', 'HTTP request'].includes(node.type) ? (
                <SelectField
                  label="Fixture source"
                  value={node.config}
                  options={Object.keys(datasets)}
                  onChange={(config) => patchNode({ config })}
                />
              ) : (
                <Field label="Node configuration" description={nodeHelp[node.type]} htmlFor="node-config">
                  <Input
                    id="node-config"
                    value={node.config}
                    onChange={(event) => patchNode({ config: event.currentTarget.value })}
                  />
                </Field>
              )}
              {node.type === 'Function' && (
                <p>Function IDs · {state.functions.map((item) => item.id).join(', ')}</p>
              )}
              {!['Data source query', 'HTTP request'].includes(node.type) && (
                <fieldset>
                  <legend>Connect inputs</legend>
                  {pipeline.nodes
                    .filter((item) => item.id !== node.id)
                    .map((item) => (
                      <Checkbox
                        key={item.id}
                        label={`${item.type}: ${item.config || item.id}`}
                        value={node.inputs.includes(item.id)}
                        onChange={(event) =>
                          patchNode({
                            inputs: event.currentTarget.checked
                              ? [...node.inputs, item.id]
                              : node.inputs.filter((id) => id !== item.id),
                          })
                        }
                      />
                    ))}
                </fieldset>
              )}
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  setPipeline({
                    ...pipeline,
                    nodes: pipeline.nodes
                      .filter((item) => item.id !== node.id)
                      .map((item) => ({ ...item, inputs: item.inputs.filter((id) => id !== node.id) })),
                  });
                  setNodeId('');
                }}
              >
                Remove node
              </Button>
            </Panel>
          )}
          <Panel title="Simulate and publish">
            <FailurePicker failure={failure} setFailure={setFailure} />
            <div className={styles.row}>
              <Button
                disabled={!pipeline.nodes.length || action.busy}
                onClick={async () => {
                  const execution = await action.run(() => services.pipelines.run(pipeline, failure));
                  if (execution) {
                    setResult(execution);
                  }
                }}
              >
                Run pipeline
              </Button>
              <Button
                variant="secondary"
                disabled={action.busy}
                onClick={() => action.run(() => services.pipelines.save(pipeline), 'Pipeline saved')}
              >
                Save pipeline
              </Button>
              <Button
                variant="secondary"
                disabled={!pipeline.nodes.length || action.busy}
                onClick={async () => {
                  const saved = await action.run(() => services.pipelines.save(pipeline));
                  if (saved) {
                    go('Publishing Studio', `Pipeline:${saved.id}`);
                  }
                }}
              >
                Publish as virtual datasource
              </Button>
            </div>
          </Panel>
          <Feedback action={action} />
        </div>
        <div className={styles.stack}>
          {result ? (
            <Panel
              title={
                node && result.steps?.[node.id] ? `${node.type} · intermediate result` : 'Pipeline output'
              }
            >
              <TraceView execution={result} />
              <Result rows={node ? (result.steps?.[node.id] ?? result.rows) : result.rows} />
              <Button size="sm" variant="secondary" onClick={() => go('Execution Inspector', result.id)}>
                Inspect execution
              </Button>
            </Panel>
          ) : (
            <Panel title="Pipeline output">
              <p>Run the graph to view the output. Select a node to inspect its intermediate rows.</p>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

function Graph({
  nodes,
  selected,
  select,
  runs,
}: {
  nodes: PipelineNode[];
  selected: string;
  select(value: string): void;
  runs?: Record<string, Row[]>;
}) {
  const styles = useStudioStyles();
  if (!nodes.length) {
    return <p>Add a node to begin composing a pipeline.</p>;
  }
  const columns: Record<string, number> = {};
  for (let level = 0; level < nodes.length; level++) {
    nodes.forEach((node) => {
      if (!(node.id in columns) && node.inputs.every((id) => id in columns)) {
        columns[node.id] = Math.max(-1, ...node.inputs.map((id) => columns[id] ?? 0)) + 1;
      }
    });
  }
  const counts: Record<number, number> = {};
  const points = nodes.map((node) => {
    const col = columns[node.id] ?? 0;
    const row = counts[col] ?? 0;
    counts[col] = row + 1;
    return { node, x: 15 + 210 * col, y: 16 + 92 * row };
  });
  const width = Math.max(...points.map((point) => point.x)) + 172;
  const height = Math.max(...points.map((point) => point.y)) + 78;
  return (
    <div className={styles.graph} role="group" aria-label="Pipeline graph">
      <div style={{ position: 'relative', width, height }}>
        <svg
          width={width}
          height={height}
          aria-hidden="true"
          style={{ position: 'absolute', inset: 0, opacity: 0.58 }}
        >
          {points.flatMap((point) =>
            point.node.inputs.map((id) => {
              const source = points.find((entry) => entry.node.id === id);
              if (!source) {
                return null;
              }
              const middle = (source.x + 168 + point.x) / 2;
              return (
                <g key={`${id}-${point.node.id}`}>
                  <path
                    d={`M${source.x + 168},${source.y + 30} C${middle},${source.y + 30} ${middle},${point.y + 30} ${point.x - 3},${point.y + 30}`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                  <path d={`m${point.x - 8},${point.y + 26} 5,4 -5,4`} fill="none" stroke="currentColor" />
                </g>
              );
            })
          )}
        </svg>
        {points.map(({ node, x, y }) => (
          <button
            type="button"
            key={node.id}
            className={styles.node}
            aria-pressed={selected === node.id}
            style={{ position: 'absolute', left: x, top: y, width: 168 }}
            onClick={() => select(node.id)}
          >
            {node.type}
            <small>
              {node.config || node.id}
              {runs?.[node.id] && ` · ${runs[node.id]?.length} rows`}
            </small>
          </button>
        ))}
      </div>
    </div>
  );
}

function newFunction(): FunctionDefinition {
  return {
    id: newId('function'),
    name: '',
    expression: 'input * 2',
    parameter: 'input',
    output: 'score',
    version: 1,
    sample: 2,
    expected: 4,
    dependencies: [],
  };
}

export function FunctionsPage({ state, services, focus, go }: PageProps) {
  const styles = useStudioStyles();
  const action = useAction();
  const [draft, setDraft] = useState<FunctionDefinition>(
    () => state.functions.find((item) => item.id === focus) ?? state.functions[0] ?? newFunction()
  );
  const [result, setResult] = useState<Row>();
  const patch = (fields: Partial<FunctionDefinition>) => setDraft((value) => ({ ...value, ...fields }));
  async function invoke(test: boolean) {
    const row = await action.run(
      async () => {
        const output = await services.functions.invoke(draft, draft.sample);
        if (test && output[draft.output] !== draft.expected) {
          throw new Error(`Expected ${draft.expected}; received ${output[draft.output]}.`);
        }
        return output;
      },
      test ? 'Function test passed' : undefined
    );
    setResult(row);
  }
  return (
    <div className={styles.two}>
      <div className={styles.stack}>
        <Panel title="Functions">
          {state.functions.map((item) => (
            <div key={item.id} className={styles.row}>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setDraft(item);
                  setResult(undefined);
                }}
              >
                {item.name}
              </Button>
              <Status value={`v${item.version}`} />
            </div>
          ))}
          <Button
            icon="plus"
            onClick={() => {
              setDraft(newFunction());
              setResult(undefined);
            }}
          >
            New function
          </Button>
        </Panel>
        <Panel title="Schema and dependencies">
          <Code
            value={{
              input: { [draft.parameter]: 'number' },
              output: { [draft.output]: 'number' },
              usedBy: draft.dependencies,
            }}
          />
          {result && <Result rows={[result]} />}
        </Panel>
      </div>
      <div className={styles.stack}>
        <Panel title="Function editor">
          <Field label="Function name" htmlFor="function-name">
            <Input
              id="function-name"
              value={draft.name}
              onChange={(event) => patch({ name: event.currentTarget.value })}
            />
          </Field>
          <div className={styles.two}>
            <Field label="Input field" htmlFor="function-input">
              <Input
                id="function-input"
                value={draft.parameter}
                onChange={(event) => patch({ parameter: event.currentTarget.value })}
              />
            </Field>
            <Field label="Output field" htmlFor="function-output">
              <Input
                id="function-output"
                value={draft.output}
                onChange={(event) => patch({ output: event.currentTarget.value })}
              />
            </Field>
          </div>
          <Field
            label="Expression"
            htmlFor="function-expression"
            description="Use input and numeric arithmetic, for example 100 - input * 5."
          >
            <Input
              id="function-expression"
              value={draft.expression}
              onChange={(event) => patch({ expression: event.currentTarget.value })}
            />
          </Field>
          <div className={styles.two}>
            <Field label="Sample input" htmlFor="function-sample">
              <Input
                id="function-sample"
                type="number"
                value={draft.sample}
                onChange={(event) => patch({ sample: Number(event.currentTarget.value) })}
              />
            </Field>
            <Field label="Expected output" htmlFor="function-expected">
              <Input
                id="function-expected"
                type="number"
                value={draft.expected}
                onChange={(event) => patch({ expected: Number(event.currentTarget.value) })}
              />
            </Field>
          </div>
          <div className={styles.row}>
            <Button disabled={action.busy} onClick={() => invoke(false)}>
              Invoke
            </Button>
            <Button variant="secondary" disabled={action.busy} onClick={() => invoke(true)}>
              Run test case
            </Button>
            <Button
              variant="secondary"
              disabled={action.busy}
              onClick={() => action.run(() => services.functions.save(draft), 'Function saved')}
            >
              Save function
            </Button>
            <Button
              variant="secondary"
              disabled={action.busy}
              onClick={async () => {
                const next = await action.run(
                  () => services.functions.save({ ...draft, version: draft.version + 1 }),
                  'Function version saved'
                );
                if (next) {
                  setDraft(next);
                }
              }}
            >
              Create next version
            </Button>
            <Button
              variant="secondary"
              disabled={action.busy}
              onClick={async () => {
                const next = await action.run(() => services.functions.save(draft));
                if (next) {
                  go('Publishing Studio', `Function:${next.id}`);
                }
              }}
            >
              Publish function
            </Button>
          </div>
        </Panel>
        <Feedback action={action} />
      </div>
    </div>
  );
}

function newEntity(): Entity {
  return { id: newId('entity'), name: '', identity: 'service', mappings: [], relationships: [] };
}

export function SemanticPage({ state, services, focus }: PageProps) {
  const styles = useStudioStyles();
  const action = useAction();
  const [entity, setEntity] = useState<Entity>(
    () => state.entities.find((item) => item.id === focus) ?? state.entities[0] ?? newEntity()
  );
  const [rows, setRows] = useState<Row[]>([]);
  const patch = (fields: Partial<Entity>) => setEntity((value) => ({ ...value, ...fields }));
  return (
    <div className={styles.two}>
      <div className={styles.stack}>
        <Panel title="Canonical entity">
          <SelectField
            label="Entity"
            value={state.entities.some((item) => item.id === entity.id) ? entity.id : ''}
            placeholder="Choose a saved entity"
            options={state.entities.map((item) => ({ value: item.id, label: item.name }))}
            onChange={(id) => {
              const next = state.entities.find((item) => item.id === id);
              if (next) {
                setEntity(next);
                setRows([]);
              }
            }}
          />
          <Field label="Entity name" htmlFor="entity-name">
            <Input
              id="entity-name"
              value={entity.name}
              onChange={(event) => patch({ name: event.currentTarget.value })}
            />
          </Field>
          <Field label="Identity field" htmlFor="entity-key">
            <Input
              id="entity-key"
              value={entity.identity}
              onChange={(event) => patch({ identity: event.currentTarget.value })}
            />
          </Field>
          <Field label="Related entities or data products" htmlFor="entity-rel">
            <Input
              id="entity-rel"
              value={entity.relationships.join(',')}
              onChange={(event) => patch({ relationships: event.currentTarget.value.split(',') })}
            />
          </Field>
          <div className={styles.row}>
            <Button onClick={() => action.run(() => services.semantic.save(entity), 'Entity saved')}>
              Save entity
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setEntity(newEntity());
                setRows([]);
              }}
            >
              New entity
            </Button>
          </div>
        </Panel>
        <Panel title="Field mappings">
          {entity.mappings.map((mapping, index) => (
            <div key={index} className={styles.controls}>
              <Field label={`Source ${index + 1}`}>
                <Input
                  aria-label={`Source ${index + 1}`}
                  value={mapping.source}
                  onChange={(event) =>
                    patch({
                      mappings: entity.mappings.map((item, i) =>
                        i === index ? { ...item, source: event.currentTarget.value } : item
                      ),
                    })
                  }
                />
              </Field>
              <Field label={`Field ${index + 1}`}>
                <Input
                  aria-label={`Field ${index + 1}`}
                  value={mapping.field}
                  onChange={(event) =>
                    patch({
                      mappings: entity.mappings.map((item, i) =>
                        i === index ? { ...item, field: event.currentTarget.value } : item
                      ),
                    })
                  }
                />
              </Field>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => patch({ mappings: entity.mappings.filter((_, i) => i !== index) })}
              >
                Remove
              </Button>
            </div>
          ))}
          <Button
            variant="secondary"
            onClick={() => patch({ mappings: [...entity.mappings, { source: '', field: '' }] })}
          >
            Add mapping
          </Button>
        </Panel>
        <Feedback action={action} />
      </div>
      <div className={styles.stack}>
        <Panel title="Entity graph">
          {entity.mappings.map((mapping, index) => (
            <div className={styles.row} key={index}>
              <Status value={`${mapping.source}.${mapping.field}`} />
              <span className={styles.edge}>→</span>
              <Status value={`${entity.name || 'Entity'}.${entity.identity}`} />
            </div>
          ))}
          {entity.relationships.filter(Boolean).map((name, index) => (
            <div className={styles.row} key={index}>
              <Status value={entity.name || 'Entity'} />
              <span className={styles.edge}>→</span>
              <Status value={name} />
            </div>
          ))}
        </Panel>
        <Panel title="Identity resolution preview">
          <Button
            disabled={action.busy}
            onClick={async () => {
              const result = await action.run(() => services.semantic.resolve(entity));
              if (result) {
                setRows(result);
              }
            }}
          >
            Resolve identities
          </Button>
          <Result rows={rows} />
        </Panel>
      </div>
    </div>
  );
}
