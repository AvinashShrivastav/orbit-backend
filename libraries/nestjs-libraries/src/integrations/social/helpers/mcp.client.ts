import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { UnauthorizedError, OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { getSsrfSafeFetch } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';

// Talking to another MCP server (a website's blog tools, Higgsfield...). Used by
// the workspace's connections and by the "Website via MCP" destination.
export interface McpTarget {
  url: string;
  headers?: Record<string, string>;
  authProvider?: OAuthClientProvider;
}

// image and video tools can take a while to answer
export const MCP_CALL_TIMEOUT = 180_000;
const MAX_TEXT = 100_000;

export { UnauthorizedError };

export async function openMcp(target: McpTarget): Promise<Client> {
  const options = {
    requestInit: target.headers ? { headers: target.headers } : undefined,
    authProvider: target.authProvider,
    fetch: getSsrfSafeFetch() as any,
  };
  const make = () => new Client({ name: 'orbit', version: '1.0.0' });
  const first = make();
  try {
    await first.connect(new StreamableHTTPClientTransport(new URL(target.url), options));
    return first;
  } catch (e) {
    await first.close().catch(() => undefined);
    // a sign-in problem is not fixed by another transport
    if (e instanceof UnauthorizedError) throw e;
    // older servers speak server-sent events only
    const second = make();
    try {
      await second.connect(new SSEClientTransport(new URL(target.url), options));
      return second;
    } catch {
      await second.close().catch(() => undefined);
      throw e;
    }
  }
}

export async function withMcp<T>(target: McpTarget, run: (client: Client) => Promise<T>): Promise<T> {
  const client = await openMcp(target);
  try {
    return await run(client);
  } finally {
    await client.close().catch(() => undefined);
  }
}

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: any;
}

export async function listAllTools(client: Client): Promise<McpToolInfo[]> {
  const tools: McpToolInfo[] = [];
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined);
    for (const t of page.tools) tools.push({ name: t.name, description: t.description, inputSchema: t.inputSchema });
    cursor = page.nextCursor;
  } while (cursor && tools.length < 500);
  return tools;
}

// the text an agent can read, with pictures and files reduced to a note
export async function callToolText(client: Client, name: string, args: Record<string, unknown>) {
  const res: any = await client.callTool({ name, arguments: args }, undefined, { timeout: MCP_CALL_TIMEOUT });
  const parts: string[] = [];
  for (const c of res.content || []) {
    if (c.type === 'text') parts.push(c.text);
    else if (c.type === 'image') parts.push(`[image ${c.mimeType || ''}]`);
    else if (c.type === 'audio') parts.push(`[audio ${c.mimeType || ''}]`);
    else if (c.type === 'resource') parts.push(c.resource?.text || `[resource ${c.resource?.uri || ''}]`);
    else if (c.type === 'resource_link') parts.push(`${c.name || 'link'}: ${c.uri}`);
  }
  let text = parts.join('\n');
  if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT) + '\n[output cut]';
  return { isError: !!res.isError, text, structured: res.structuredContent };
}
