import {
  Capability,
  Connection,
  Connector,
  Entity,
  FunctionDefinition,
  Pipeline,
  Row,
  ScenarioId,
  State,
  consumers,
} from './model';

const orders: Row[] = [
  {
    id: 'ORD-1042',
    status: 'Failed',
    region: 'EU',
    amount: 287,
    customer: 'Northstar Logistics',
    createdAt: '2026-12-01T11:55:00Z',
  },
  {
    id: 'ORD-1043',
    status: 'Paid',
    region: 'US',
    amount: 1280,
    customer: 'Cedar Health',
    createdAt: '2026-12-01T11:30:00Z',
  },
  {
    id: 'ORD-1044',
    status: 'Failed',
    region: 'US',
    amount: 595,
    customer: 'Harbor Labs',
    createdAt: '2026-12-01T10:00:00Z',
  },
  {
    id: 'ORD-1045',
    status: 'Pending',
    region: 'EU',
    amount: 86,
    customer: 'Northstar Logistics',
    createdAt: '2026-11-30T04:00:00Z',
  },
];

export const datasets: Record<string, Row[]> = {
  Orders: orders,
  GitHub: [
    { service: 'checkout', release: 'v2.8.4', deployments: 12 },
    { service: 'catalog', release: 'v1.18.0', deployments: 5 },
    { service: 'identity', release: 'v3.2.1', deployments: 8 },
  ],
  Prometheus: [
    { service: 'checkout', errorRate: 4.1, availability: 98.2 },
    { service: 'catalog', errorRate: 0.4, availability: 99.9 },
    { service: 'identity', errorRate: 1.1, availability: 99.3 },
  ],
  Kubernetes: [
    { service: 'checkout', ready: false, replicas: 2 },
    { service: 'catalog', ready: true, replicas: 5 },
    { service: 'identity', ready: true, replicas: 4 },
  ],
  Salesforce: [
    { service: 'checkout', customer: 'Northstar Logistics', tier: 'Enterprise' },
    { service: 'catalog', customer: 'Cedar Health', tier: 'Growth' },
    { service: 'identity', customer: 'Harbor Labs', tier: 'Enterprise' },
  ],
  Stripe: [
    { service: 'checkout', mrr: 9400, invoicesOpen: 2 },
    { service: 'catalog', mrr: 4200, invoicesOpen: 0 },
    { service: 'identity', mrr: 7200, invoicesOpen: 1 },
  ],
  Usage: [
    { service: 'checkout', gigabytes: 1540, series: 1290000 },
    { service: 'catalog', gigabytes: 284, series: 76000 },
    { service: 'identity', gigabytes: 634, series: 382000 },
  ],
  Billing: [
    { service: 'checkout', monthlyCost: 1921, dailyCost: 64 },
    { service: 'catalog', monthlyCost: 254, dailyCost: 8 },
    { service: 'identity', monthlyCost: 701, dailyCost: 23 },
  ],
  Dashboards: [
    { service: 'checkout', dependentDashboards: 3, topLabel: 'session_id' },
    { service: 'catalog', dependentDashboards: 17, topLabel: 'region' },
    { service: 'identity', dependentDashboards: 8, topLabel: 'client_id' },
  ],
};

function operation(
  id: string,
  name: string,
  path: string,
  records: Row[],
  parameters: Capability['parameters'] = [],
  kind: Capability['kind'] = 'Query'
): Capability {
  return {
    id,
    name,
    path,
    records,
    parameters,
    kind,
    enabled: true,
    provenance: 'Declared',
    fields: Object.keys(records[0] ?? {}),
  };
}

export function template(scenario: ScenarioId): Capability[] {
  if (scenario === 'orders' || scenario === 'maintenance') {
    return [
      operation('orders', 'List orders', '/orders', orders, [
        {
          name: 'status',
          label: 'Order status',
          type: 'string',
          options: ['All', 'Failed', 'Paid', 'Pending'],
          default: 'Failed',
        },
        { name: 'region', label: 'Region', type: 'string', options: ['All', 'EU', 'US'], default: 'All' },
        { name: 'limit', label: 'Maximum orders', type: 'number', default: 10 },
      ]),
      operation(
        'order-details',
        'Order details',
        '/orders/{id}',
        orders,
        [
          {
            name: 'id',
            label: 'Order ID',
            type: 'string',
            options: orders.map((row) => String(row.id)),
            required: true,
          },
        ],
        'Resource'
      ),
      { ...operation('refund', 'Refund payment', '/orders/{id}/refund', [], [], 'Action'), enabled: false },
    ];
  }
  if (scenario === 'customers') {
    return [
      operation('accounts', 'Customer accounts', '/accounts', datasets.Salesforce ?? [], [
        {
          name: 'tier',
          label: 'Account tier',
          type: 'string',
          options: ['All', 'Enterprise', 'Growth'],
          default: 'All',
        },
      ]),
      operation('subscriptions', 'Subscription billing', '/subscriptions', datasets.Stripe ?? []),
    ];
  }
  if (scenario === 'telemetry') {
    return [
      operation('usage', 'Telemetry usage', '/usage', datasets.Usage ?? [], [
        {
          name: 'service',
          label: 'Service',
          type: 'string',
          options: ['All', 'checkout', 'catalog', 'identity'],
        },
      ]),
      operation('billing', 'Monthly billing', '/billing', datasets.Billing ?? []),
    ];
  }
  return [
    operation('deployments', 'List deployments', '/deployments', datasets.GitHub ?? [], [
      { name: 'team', label: 'Team', type: 'string', options: ['Commerce', 'Platform'], default: 'Commerce' },
      {
        name: 'service',
        label: 'Service',
        type: 'string',
        dependsOn: 'team',
        choices: { Commerce: ['All', 'checkout', 'catalog'], Platform: ['All', 'identity'] },
        default: 'All',
      },
      { name: 'includeMetrics', label: 'Include metrics', type: 'boolean', default: true },
    ]),
    {
      ...operation(
        'repositories',
        'Repository inventory',
        '/orgs/{org}/repositories',
        datasets.GitHub ?? [],
        [],
        'Resource'
      ),
      provenance: 'Inferred',
    },
    {
      ...operation(
        'release-event',
        'Release notification',
        '/events/releases',
        datasets.GitHub ?? [],
        [],
        'Event'
      ),
      enabled: false,
    },
    {
      ...operation(
        'deployment-risk',
        'Deployment risk score',
        '/functions/deployment-risk',
        [{ service: 'checkout', risk: 82 }],
        [],
        'Function'
      ),
      provenance: 'Verified',
    },
  ];
}

const functionRows: Array<[string, string, string, number, number]> = [
  ['deployment-risk', 'Calculate deployment risk', 'input * 20', 4.1, 82],
  ['customer-health', 'Calculate customer health', '100 - input * 5', 2, 90],
  ['error-budget', 'Calculate error budget', '100 - input', 98.2, 1.8],
  ['capacity', 'Estimate infrastructure capacity', 'input * 1.25', 200, 250],
  ['cost', 'Calculate telemetry cost', 'input * 0.75', 1540, 1155],
];

function pipeline(id: ScenarioId, name: string, sources: string[]): Pipeline {
  return {
    id,
    name,
    scenario: id,
    nodes: [
      ...sources.map((source, index) => ({
        id: `source-${index}`,
        type: 'Data source query' as const,
        config: source,
        inputs: [],
      })),
      { id: 'joined', type: 'Join', config: 'service', inputs: sources.map((_, index) => `source-${index}`) },
      { id: 'result', type: 'Output dataset', config: name, inputs: ['joined'] },
    ],
  };
}

export function demoState(empty = false): State {
  const connectors: Connector[] = [
    {
      id: 'orders',
      name: 'Order Management',
      endpoint: 'https://orders.example.test',
      auth: 'Bearer reference',
      owner: 'Commerce Platform',
      description: 'Order and payment status for commerce operations.',
      tags: ['commerce', 'payments'],
      scenario: 'orders',
      status: 'Published',
      version: 2,
      operations: template('orders'),
      mapping: 'status',
    },
    {
      id: 'deployments',
      name: 'GitHub Deployments',
      endpoint: 'https://github.example.test',
      auth: 'API key reference',
      owner: 'Release Engineering',
      description: 'Repositories, deployments, release events and calculated risk.',
      tags: ['engineering', 'reliability'],
      scenario: 'deployments',
      status: 'Published',
      version: 1,
      operations: template('deployments'),
      mapping: 'service',
    },
    {
      id: 'customers',
      name: 'Customer Accounts',
      endpoint: 'https://crm.example.test',
      auth: 'OAuth reference',
      owner: 'Customer Success',
      description: 'Account tiers and subscriptions.',
      tags: ['crm', 'billing'],
      scenario: 'customers',
      status: 'Published',
      version: 1,
      operations: template('customers'),
      mapping: 'customer',
    },
    {
      id: 'telemetry',
      name: 'Telemetry Billing',
      endpoint: 'https://telemetry.example.test',
      auth: 'API key reference',
      owner: 'FinOps',
      description: 'Usage, cardinality and billing measurements.',
      tags: ['cost', 'observability'],
      scenario: 'telemetry',
      status: 'Published',
      version: 1,
      operations: template('telemetry'),
      mapping: 'service',
    },
  ];
  const connections: Connection[] = connectors.flatMap((c) =>
    (c.id === 'orders' ? (['Production', 'Staging', 'Development'] as const) : (['Production'] as const)).map(
      (environment, index) => ({
        id: `${c.id}-${environment.toLowerCase()}`,
        connectorId: c.id,
        name: `${c.name} · ${environment}`,
        environment,
        reference: `demo/${c.id}/${environment.toLowerCase()}`,
        status: index === 1 ? 'Degraded' : 'Healthy',
        timeoutSeconds: 10,
        version: c.version,
      })
    )
  );
  const functions: FunctionDefinition[] = functionRows.map(([id, name, expression, sample, expected]) => ({
    id,
    name,
    expression,
    sample,
    expected,
    parameter: 'input',
    output: 'score',
    version: 1,
    dependencies: id === 'deployment-risk' ? ['DeploymentHealth'] : [],
  }));
  const entities: Entity[] = [
    {
      id: 'service',
      name: 'Service',
      identity: 'service',
      relationships: ['DeploymentHealth', 'CustomerHealth'],
      mappings: [
        { source: 'Prometheus', field: 'service_name' },
        { source: 'GitHub', field: 'repository' },
        { source: 'Kubernetes', field: 'deployment' },
        { source: 'Loki', field: 'app' },
      ],
    },
  ];
  const base: State = {
    connectors,
    connections,
    queries: [
      {
        id: 'failed-orders',
        name: 'Failed orders',
        connectionId: 'orders-production',
        capabilityId: 'orders',
        values: { status: 'Failed' },
        range: 'Last 24 hours',
      },
    ],
    pipelines: [
      pipeline('deployments', 'DeploymentHealth', ['GitHub', 'Prometheus', 'Kubernetes']),
      pipeline('customers', 'CustomerHealth', ['Salesforce', 'Stripe', 'Prometheus']),
      pipeline('telemetry', 'TelemetryCost', ['Usage', 'Billing', 'Dashboards']),
    ],
    functions,
    entities,
    products: [
      {
        id: 'failed-orders',
        name: 'Failed orders',
        source: 'Query',
        sourceId: 'failed-orders',
        version: 1,
        history: [1],
        consumers: [...consumers],
        capabilities: ['orders'],
        access: 'Viewer',
        status: 'Published',
        rows: orders.filter((row) => row.status === 'Failed'),
      },
    ],
    executions: [
      {
        id: 'demo-412',
        name: 'Failed orders',
        outcome: 'Success',
        rows: orders.filter((row) => row.status === 'Failed'),
        elapsed: 142,
        requests: 1,
        bytes: 256,
        scenario: 'orders',
        kind: 'Query',
        input: { status: 'Failed' },
        phases: [
          { name: 'Validate', ms: 9, rows: 0 },
          { name: 'Simulated upstream', ms: 112, rows: 2 },
          { name: 'Map response', ms: 21, rows: 2 },
        ],
      },
      {
        id: 'demo-411',
        name: 'Order Management staging',
        outcome: 'Failed',
        rows: [],
        elapsed: 94,
        requests: 1,
        bytes: 0,
        scenario: 'maintenance',
        kind: 'Test',
        input: {},
        error: 'The fixture response removed the configured status field.',
        phases: [
          { name: 'Validate', ms: 8, rows: 0 },
          { name: 'Fixture response', ms: 86, rows: 0 },
        ],
      },
    ],
    governance: {
      role: 'Publisher',
      budget: 100,
      restricted: true,
      approvals: false,
      owner: 'Platform Engineering',
      audit: [
        'Published Failed orders v1',
        'Added the staging order connection',
        'Imported Deployment Tracker',
      ],
    },
    scenario: 'orders',
  };
  return empty
    ? {
        ...base,
        connectors: [],
        connections: [],
        queries: [],
        functions: [],
        pipelines: [],
        entities: [],
        products: [],
        executions: [],
        governance: { ...base.governance, audit: [] },
      }
    : base;
}
