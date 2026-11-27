import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { logger } from '../lib/logger.ts';
import { ApiError } from './bridge.ts';
import { catalogTools } from './tools/catalog.ts';
import { contentTools } from './tools/content.ts';
import { Blocks, type ContentBlock, type ToolContext, type ToolDef } from './tools/define.ts';
import { marketingTools } from './tools/marketing.ts';
import { orderTools } from './tools/orders.ts';
import { productTools } from './tools/products.ts';

export const ALL_TOOLS: ToolDef[] = [...contentTools, ...catalogTools, ...productTools, ...orderTools, ...marketingTools];

/** Read by the model when it connects: the rules that hold across every tool. */
const INSTRUCTIONS = `These tools run the Adlouni online clothing store: the same actions as its staff dashboard, with the same rules and permissions. Every change is recorded in the store's activity log as made by the assistant on behalf of the signed-in staff member.

- Money is always an integer number of cents in USD: $45.00 is 4500. Say amounts to the person in dollars.
- Dates and times you send are ISO 8601. Times you receive are UTC; report days are in the store time zone.
- Work with ids, not names: look things up first (get_overview, list_catalog, find_products, find_orders) and when a name matches more than one record, ask which one is meant.
- Before a change that is hard to reverse or reaches customers (changing an order's status, issuing campaign codes, deleting, publishing, changing prices or stock for many products) say what you are about to do and wait for a yes. Use dryRun where a tool offers it.
- When a tool returns an error, its message says what the store refused and why; fix the request or tell the person, and do not retry unchanged.
- Photos cannot travel from the chat into the store. To add product photos use create_photo_upload_link (or add_product_photos_from_urls when the photos are already online), and for a home slide's picture (or a new slide) create_slide_upload_link; give the person the link.
- New products are drafts until their status is set to published.`;

type ToolResult = { content: ContentBlock[]; isError?: boolean };

async function runTool(tool: ToolDef, args: unknown, ctx: ToolContext): Promise<ToolResult> {
  try {
    const out = await tool.run(args as never, ctx);
    if (out instanceof Blocks) return { content: out.content };
    return { content: [{ type: 'text', text: JSON.stringify(out ?? { ok: true }) }] };
  } catch (e) {
    if (e instanceof ApiError) {
      const error = { code: e.code, message: e.message, ...(e.details !== undefined ? { details: e.details } : {}) };
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error }) }] };
    }
    logger.error({ err: e, tool: tool.name }, 'mcp tool failed');
    return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'tool_failed', message: 'The tool could not finish. Nothing more is known; check the store before trying again.' } }) }] };
  }
}

export function toolsFor(ctx: Pick<ToolContext, 'localFiles'>): ToolDef[] {
  return ALL_TOOLS.filter((t) => !t.localOnly || ctx.localFiles);
}

/** One server per request: it holds nothing between calls, so any number of clients can connect. */
export function buildMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: 'adlouni-store', title: 'Adlouni store', version: '1.0.0' }, { instructions: INSTRUCTIONS });
  for (const tool of toolsFor(ctx)) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: {
          title: tool.title,
          readOnlyHint: Boolean(tool.readOnly),
          destructiveHint: Boolean(tool.destructive),
          idempotentHint: Boolean(tool.readOnly),
          openWorldHint: false,
        },
      },
      (args: unknown) => runTool(tool, args, ctx),
    );
  }
  return server;
}
