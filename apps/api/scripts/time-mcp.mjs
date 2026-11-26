// Times the read-only MCP tools against the 100 ms target, the way time-store.mjs does for the store.
// Connects as Claude would (a real MCP client), reports the first (cold) call and the median of
// 9 warm calls, and exits 1 if a median is >= 100 ms. Only reads, so it is safe on any database.
// The first line is a public store request timed the same way, to show how busy the machine is.
//   node scripts/time-mcp.mjs [http://127.0.0.1:4000]
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const origin = process.argv[2] ?? 'http://127.0.0.1:4000';
const env = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '.env'), 'utf8');
const token = env.match(/^MCP_DEV_TOKEN=(.*)$/m)?.[1]?.trim();
if (!token) {
  console.error('MCP_DEV_TOKEN is not in apps/api/.env: run `npm run mcp:setup` first.');
  process.exit(1);
}

const client = new Client({ name: 'time-mcp', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));

async function tool(name, args = {}) {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content.find((c) => c.type === 'text')?.text;
  if (r.isError) throw new Error(`${name}: ${text}`);
  return JSON.parse(text);
}

const product = (await tool('find_products', { limit: 1 })).items[0];
const order = (await tool('find_orders', { limit: 1 })).items[0];
const customer = (await tool('find_customers', { limit: 1 })).items[0];

const calls = [
  ['get_overview', {}],
  ['list_catalog', {}],
  ['find_products', { limit: 25 }],
  ['find_products', { q: 'a', lowStock: true }],
  ...(product ? [['get_product', { productId: product.id }]] : []),
  ['find_orders', {}],
  ...(order ? [['get_order', { orderId: order.id }]] : []),
  ['find_customers', {}],
  ...(customer ? [['find_customers', { customerId: customer.id }]] : []),
  ['list_promotions', {}],
  ['find_codes', {}],
  ['list_loyalty', {}],
  ['list_content', {}],
  ['list_activity', {}],
  ['get_report', { report: 'overview' }],
  ['get_report', { report: 'sales' }],
  ['get_report', { report: 'by-product' }],
];

const time = async (fn) => {
  const t0 = performance.now();
  await fn();
  return performance.now() - t0;
};
async function measure(fn) {
  const cold = await time(fn);
  const warm = [];
  for (let i = 0; i < 9; i++) warm.push(await time(fn));
  warm.sort((a, b) => a - b);
  return { coldMs: Math.round(cold), medianMs: Math.round(warm[4]), slowestMs: Math.round(warm[8]) };
}

const rows = [{ call: 'baseline: GET /api/v1/products (store, no MCP)', ...(await measure(() => fetch(`${origin}/api/v1/products?limit=24`).then((r) => r.text()))) }];
for (const [name, args] of calls) rows.push({ call: `${name} ${JSON.stringify(args)}`, ...(await measure(() => tool(name, args))) });
if (product) rows.push({ call: 'get_product with photos (not held to the target)', ...(await measure(() => client.callTool({ name: 'get_product', arguments: { productId: product.id, showPhotos: true } }))) });
console.table(rows);
await client.close();

const slow = rows.filter((r) => !r.call.includes('not held') && r.medianMs >= 100);
if (slow.length) {
  console.error(`${slow.length} call(s) at or over 100 ms (median): ${slow.map((r) => r.call).join('; ')}`);
  process.exit(1);
}
console.log('Every call is under 100 ms (median of 9 warm calls).');
