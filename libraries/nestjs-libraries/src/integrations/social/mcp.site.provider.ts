import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import dayjs from 'dayjs';
import { createHash } from 'node:crypto';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { McpSiteSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/mcp.site.settings.dto';
import { callToolText, listAllTools, withMcp } from '@gitroom/nestjs-libraries/integrations/social/helpers/mcp.client';
import { isSafePublicHttpsUrl } from '@gitroom/nestjs-libraries/dtos/webhooks/webhook.url.validator';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { markdownToHtml } from '@gitroom/nestjs-libraries/integrations/social/helpers/markdown.to.html';

// What a post sends when no template is given
const DEFAULT_TEMPLATE = '{"title":"{{title}}","content":"{{content}}","status":"{{status}}"}';

// {{name}} inside any string of the template is replaced; a string that is only
// {{tags_list}} or {{media_list}} becomes the list itself
const fill = (node: any, v: Record<string, any>): any => {
  if (typeof node === 'string') {
    const whole = node.match(/^\{\{(\w+)\}\}$/);
    if (whole && Array.isArray(v[whole[1]])) return v[whole[1]];
    return node.replace(/\{\{(\w+)\}\}/g, (_, k) => (v[k] === undefined ? '' : Array.isArray(v[k]) ? v[k].join(',') : String(v[k])));
  }
  if (Array.isArray(node)) return node.map((x) => fill(x, v));
  if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, x]) => [k, fill(x, v)]));
  return node;
};

// A website that offers its blog tools over MCP becomes a place to publish to
export class McpSiteProvider extends SocialAbstract implements SocialProvider {
  identifier = 'mcp-site';
  name = 'Website via MCP';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = McpSiteSettingsDto;
  maxLength() {
    return 200000;
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    return { url: state, codeVerifier: makeSecureId(10), state };
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  async customFields() {
    return [
      { key: 'url', label: 'MCP server address (https://…)', validation: `/^https:\\/\\/.{4,}$/`, type: 'text' as const },
      { key: 'headerName', label: 'Header that carries the key', defaultValue: 'Authorization', validation: `/^[A-Za-z0-9-]{1,60}$/`, type: 'text' as const },
      { key: 'headerValue', label: 'Key or token (leave empty if none)', validation: `/^.{0,2000}$/`, type: 'password' as const },
      { key: 'tool', label: 'Tool that creates a post (for example create_post)', validation: `/^[A-Za-z0-9_.-]{1,100}$/`, type: 'text' as const },
      { key: 'template', label: 'Arguments as JSON (optional). Use {{title}} {{content}} {{html}} {{slug}} {{tags_list}} {{media_list}} {{image}} {{status}}', defaultValue: DEFAULT_TEMPLATE, validation: `/^.{0,3000}$/`, type: 'text' as const },
    ];
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    let body: any;
    try {
      body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    } catch {
      return 'The form could not be read, try again';
    }
    const url = String(body.url || '').trim();
    if (process.env.DISABLE_SSRF_PROTECTION !== 'true' && !(await isSafePublicHttpsUrl(url))) return 'The address must be a public https:// URL';
    const template = String(body.template || '').trim();
    if (template) {
      try {
        JSON.parse(template);
      } catch {
        return 'The arguments are not valid JSON';
      }
    }
    try {
      const headers = body.headerValue?.trim() ? { [String(body.headerName || 'Authorization').trim()]: String(body.headerValue).trim() } : undefined;
      const tools = await withMcp({ url, headers }, (c) => listAllTools(c));
      if (!tools.some((t) => t.name === body.tool)) {
        return `The server has no tool called ${body.tool}. It offers: ${tools.map((t) => t.name).slice(0, 25).join(', ') || 'no tools'}`;
      }
      const host = new URL(url).hostname;
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: 'mcp',
        id: createHash('sha1').update(`${url}|${body.tool}`).digest('hex').slice(0, 20),
        name: host,
        picture: '',
        username: host,
      };
    } catch (e: any) {
      return `Could not use that MCP server: ${String(e?.message || e).slice(0, 160)}`;
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[], integration: any): Promise<PostResponse[]> {
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as McpSiteSettingsDto;
    const cfg = JSON.parse(AuthService.fixedDecryption(integration.customInstanceDetails));
    const media = (first.media || []).map((m) => m.path);
    const tags = String(s.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
    const markdown = String(first.message || '');
    const values = { title: s.title, slug: s.slug || '', content: markdown, html: markdownToHtml(markdown), status: s.status || 'published', tags_list: tags, tags: tags.join(','), media_list: media, image: media[0] || '' };
    const args = fill(JSON.parse(String(cfg.template || '').trim() || DEFAULT_TEMPLATE), values);
    const headers = cfg.headerValue?.trim() ? { [String(cfg.headerName || 'Authorization').trim()]: String(cfg.headerValue).trim() } : undefined;
    const res = await withMcp({ url: cfg.url, headers }, (c) => callToolText(c, cfg.tool, args));
    if (res.isError) throw new Error(`${new URL(cfg.url).hostname}: ${res.text.slice(0, 300) || 'the tool reported an error'}`);
    const link = res.text.match(/https?:\/\/[^\s"'<>)]+/)?.[0] || '';
    const found = res.structured?.id ?? res.text.match(/"id"\s*:\s*"?([\w-]+)"?/)?.[1];
    return [{ id: first.id, status: 'completed', postId: String(found || `mcp-${Date.now()}`), releaseURL: link }];
  }
}
