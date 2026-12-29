import { HttpException, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { auth, OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { isSafePublicHttpsUrl } from '@gitroom/nestjs-libraries/dtos/webhooks/webhook.url.validator';
import { getSsrfSafeFetch } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { callToolText, listAllTools, McpTarget, McpToolInfo, UnauthorizedError, withMcp } from '@gitroom/nestjs-libraries/integrations/social/helpers/mcp.client';

const bad = (message: string, status = 400) => new HttpException(message, status);

type Secret = { headers?: Record<string, string>; oauth?: { clientInfo?: any; tokens?: any; verifier?: string } };

// Services that only accept a registered app: one app for this whole Orbit, from the server's settings, so people
// just sign in with their own account. Matched on the exact address, the secret must never go to another server.
const CANVA_MCP = 'https://api.canva.com/connect/v1/mcp';
const CANVA_MCP_OLD = 'https://mcp.canva.com/mcp'; // lets clients register themselves, then refuses their return address
const sharedApp = (url: string): { client_id: string; client_secret: string } | undefined => {
  const id = process.env.CANVA_MCP_CLIENT_ID?.trim();
  const secret = process.env.CANVA_MCP_CLIENT_SECRET?.trim();
  return url === CANVA_MCP && id && secret ? { client_id: id, client_secret: secret } : undefined;
};

// keeps the OAuth client, its tokens and the PKCE verifier in the server's encrypted secret,
// the SDK refreshes the tokens through it
class StoredOAuth implements OAuthClientProvider {
  captured?: URL;
  constructor(private _secret: Secret, private _save: () => Promise<void>, private _redirect: string, private _state: string, private _shared?: { client_id: string; client_secret: string }) {
    this._secret.oauth = this._secret.oauth || {};
  }
  get redirectUrl() { return this._redirect; }
  get clientMetadata() {
    return { client_name: 'Orbit', redirect_uris: [this._redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' };
  }
  state() { return this._state; }
  // an app the person brought themselves comes first; the shared one is never written into the row
  clientInformation() { return this._secret.oauth!.clientInfo || this._shared; }
  async saveClientInformation(info: any) { this._secret.oauth!.clientInfo = info; await this._save(); }
  tokens() { return this._secret.oauth!.tokens; }
  async saveTokens(tokens: any) { this._secret.oauth!.tokens = tokens; await this._save(); }
  async redirectToAuthorization(url: URL) { this.captured = url; }
  async saveCodeVerifier(v: string) { this._secret.oauth!.verifier = v; await this._save(); }
  codeVerifier() { return this._secret.oauth!.verifier || ''; }
  async invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier') {
    const o = this._secret.oauth!;
    if (scope === 'all' || scope === 'client') delete o.clientInfo;
    if (scope === 'all' || scope === 'tokens') delete o.tokens;
    if (scope === 'all' || scope === 'verifier') delete o.verifier;
    await this._save();
  }
}

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'server';

@Injectable()
export class ExternalMcpService {
  constructor(private _servers: PrismaRepository<'externalMcpServer'>) {}

  private get db() { return this._servers.model.externalMcpServer; }

  private redirect() {
    const base = String(process.env.PUBLIC_API_URL || process.env.NEXT_PUBLIC_BACKEND_URL || '').replace(/\/$/, '');
    return `${base}/external-mcp/oauth/callback`;
  }
  private readSecret(row: { secret: string | null }): Secret {
    try { return row.secret ? JSON.parse(AuthService.fixedDecryption(row.secret)) : {}; } catch { return {}; }
  }
  // the connection of a stored server: headers or the OAuth provider that keeps its tokens fresh
  private target(row: any, state = ''): { target: McpTarget; provider?: StoredOAuth } {
    const secret = this.readSecret(row);
    if (row.authType === 'oauth') {
      const provider = new StoredOAuth(secret, async () => { await this.db.update({ where: { id: row.id }, data: { secret: AuthService.fixedEncryption(JSON.stringify(secret)) }, select: { id: true } }); }, this.redirect(), state || randomBytes(16).toString('hex'), sharedApp(row.url));
      return { target: { url: row.url, authProvider: provider }, provider };
    }
    return { target: { url: row.url, headers: secret.headers } };
  }
  private async row(org: string, id: string) {
    const r = await this.db.findFirst({ where: { organizationId: org, deletedAt: null, OR: [{ id }, { slug: id }] } });
    if (!r) throw bad('Connection not found', 404);
    return r;
  }
  // never hands out the secret
  private view(r: any) {
    const tools: McpToolInfo[] = r.toolsCache ? JSON.parse(r.toolsCache) : [];
    return { id: r.id, name: r.name, slug: r.slug, url: r.url, authType: r.authType, status: r.status, lastError: r.lastError, enabled: r.enabled, checkedAt: r.toolsCheckedAt, toolCount: tools.length, tools: tools.map((t) => ({ name: t.name, description: (t.description || '').split('\n')[0].slice(0, 200) })) };
  }

  async list(org: string) {
    const rows = await this.db.findMany({ where: { organizationId: org, deletedAt: null }, orderBy: { createdAt: 'asc' } });
    return rows.map((r) => this.view(r));
  }

  // the address the other service sends the browser back to; it must be registered there when the person brings their own OAuth app
  redirectUrl() {
    return this.redirect();
  }

  async add(org: string, b: { name: string; url: string; authType?: string; headerName?: string; headerValue?: string; clientId?: string; clientSecret?: string }) {
    const name = String(b.name || '').trim();
    const given = String(b.url || '').trim();
    const url = given === CANVA_MCP_OLD ? CANVA_MCP : given;
    if (!name) throw bad('Give the connection a name');
    if (process.env.DISABLE_SSRF_PROTECTION !== 'true' && !(await isSafePublicHttpsUrl(url))) throw bad('The address must be a public https:// URL');
    const authType = ['none', 'header', 'oauth'].includes(String(b.authType)) ? String(b.authType) : 'none';
    const secret: Secret = {};
    if (authType === 'header') {
      if (!b.headerValue?.trim()) throw bad('Paste the key or token to send');
      secret.headers = { [(b.headerName || 'Authorization').trim()]: b.headerValue.trim() };
    }
    // some services (Canva with a Developer Portal app) give a client id and secret instead of letting Orbit register itself
    if (authType === 'oauth' && b.clientId?.trim()) {
      secret.oauth = { clientInfo: { client_id: b.clientId.trim(), ...(b.clientSecret?.trim() ? { client_secret: b.clientSecret.trim() } : {}) } };
    }
    if (authType === 'oauth' && url === CANVA_MCP && !secret.oauth && !sharedApp(url)) throw bad('Canva is not set up on this Orbit yet');
    const taken = new Set((await this.db.findMany({ where: { organizationId: org, deletedAt: null }, select: { slug: true } })).map((x) => x.slug));
    let slug = slugify(name);
    for (let n = 2; taken.has(slug); n++) slug = `${slugify(name)}-${n}`;
    // a removed connection still holds its short name (it is unique per workspace), so free it before using it again
    const removed = await this.db.findFirst({ where: { organizationId: org, slug, deletedAt: { not: null } }, select: { id: true } });
    if (removed) await this.db.update({ where: { id: removed.id }, data: { slug: `${slug}~${removed.id}` }, select: { id: true } });
    const row = await this.db.create({ data: { organizationId: org, name, slug, url, authType, secret: Object.keys(secret).length ? AuthService.fixedEncryption(JSON.stringify(secret)) : null, status: authType === 'oauth' ? 'needs_auth' : 'new' } });
    return authType === 'oauth' ? this.view(row) : this.refresh(org, row.id);
  }

  // reads the tools again, the status says whether the sign-in still works
  async refresh(org: string, id: string) {
    const row = await this.row(org, id);
    const { target } = this.target(row);
    try {
      const tools = await withMcp(target, (c) => listAllTools(c));
      const r = await this.db.update({ where: { id: row.id }, data: { status: 'connected', lastError: null, toolsCache: JSON.stringify(tools), toolsCheckedAt: new Date() } });
      return this.view(r);
    } catch (e: any) {
      const needsAuth = e instanceof UnauthorizedError || /401|unauthori[sz]ed/i.test(String(e?.message));
      const r = await this.db.update({ where: { id: row.id }, data: { status: needsAuth ? 'needs_auth' : 'error', lastError: needsAuth ? 'Sign in again' : String(e?.message || e).slice(0, 300) } });
      return this.view(r);
    }
  }

  async remove(org: string, id: string) {
    const row = await this.row(org, id);
    await this.db.update({ where: { id: row.id }, data: { deletedAt: new Date(), enabled: false, oauthState: null, secret: null }, select: { id: true } });
    return { deleted: true };
  }
  async setEnabled(org: string, id: string, enabled: boolean) {
    const row = await this.row(org, id);
    return this.view(await this.db.update({ where: { id: row.id }, data: { enabled } }));
  }

  // ---- sign in with the other service (Higgsfield and others use OAuth) ----
  async startOauth(org: string, id: string) {
    let row = await this.row(org, id);
    if (row.authType !== 'oauth') throw bad('This connection does not use sign-in');
    // connections made with Canva's old address move to the one that works; what they stored belonged to the old one
    if (row.url === CANVA_MCP_OLD && sharedApp(CANVA_MCP)) row = await this.db.update({ where: { id: row.id }, data: { url: CANVA_MCP, secret: null } });
    const state = randomBytes(24).toString('hex');
    const { provider } = this.target(row, state);
    try {
      const result = await auth(provider!, { serverUrl: row.url, fetchFn: getSsrfSafeFetch() as any });
      if (result === 'AUTHORIZED') return { connected: await this.refresh(org, row.id) };
    } catch (e: any) {
      throw bad(`The service did not accept the sign-in request: ${String(e?.message || e).slice(0, 200)}`);
    }
    if (!provider!.captured) throw bad('The service did not give a sign-in address');
    await this.db.update({ where: { id: row.id }, data: { oauthState: state }, select: { id: true } });
    return { url: provider!.captured.toString() };
  }

  // the browser comes back from the other service with a code
  async finishOauth(code: string, state: string) {
    if (!code || !state) throw bad('The sign-in did not return a code');
    const row = await this.db.findFirst({ where: { oauthState: state, deletedAt: null } });
    if (!row) throw bad('This sign-in link expired, start again from Connections', 404);
    const { provider } = this.target(row, state);
    await auth(provider!, { serverUrl: row.url, authorizationCode: code, fetchFn: getSsrfSafeFetch() as any });
    await this.db.update({ where: { id: row.id }, data: { oauthState: null }, select: { id: true } });
    await this.refresh(row.organizationId, row.id);
    return row.id;
  }

  // ---- what agents use ----
  async toolsFor(org: string, slug?: string) {
    const rows = await this.db.findMany({ where: { organizationId: org, deletedAt: null, enabled: true, ...(slug ? { OR: [{ slug }, { id: slug }] } : {}) } });
    return rows.map((r) => ({ server: r.slug, name: r.name, status: r.status, tools: (r.toolsCache ? JSON.parse(r.toolsCache) : []) as McpToolInfo[] }));
  }

  async call(org: string, server: string, tool: string, args: Record<string, unknown>) {
    const row = await this.row(org, server);
    if (!row.enabled) throw bad('This connection is switched off');
    let tools: McpToolInfo[] = row.toolsCache ? JSON.parse(row.toolsCache) : [];
    if (!tools.length) {
      await this.refresh(org, row.id);
      const fresh = await this.db.findUnique({ where: { id: row.id } });
      tools = fresh?.toolsCache ? JSON.parse(fresh.toolsCache) : [];
    }
    if (!tools.some((t) => t.name === tool)) throw bad(`${row.name} has no tool called ${tool}. Available: ${tools.map((t) => t.name).slice(0, 40).join(', ')}`);
    const { target } = this.target(row);
    try {
      return { server: row.slug, tool, ...(await withMcp(target, (c) => callToolText(c, tool, args || {}))) };
    } catch (e: any) {
      if (e instanceof UnauthorizedError) {
        await this.db.update({ where: { id: row.id }, data: { status: 'needs_auth', lastError: 'Sign in again' }, select: { id: true } });
        throw bad(`${row.name} needs you to sign in again (Connections page)`, 401);
      }
      throw bad(`${row.name}: ${String(e?.message || e).slice(0, 300)}`);
    }
  }
}
