import { Client, PrivateKey } from '@hiveio/dhive';
import slugify from 'slugify';

export type HiveChain = 'hive' | 'steem' | 'blurt';

export interface ChainInfo {
  nodes: string[];
  name: string;
  // front end used for the returned link
  postUrl: (author: string, permlink: string, tag: string) => string;
}

export const CHAINS: Record<HiveChain, ChainInfo> = {
  hive: {
    name: 'Hive',
    nodes: ['https://api.hive.blog', 'https://api.deathwing.me', 'https://anyx.io'],
    postUrl: (a, p) => `https://peakd.com/@${a}/${p}`, // every Hive front end shows the same post
  },
  steem: {
    name: 'Steem',
    nodes: ['https://api.steemit.com'],
    postUrl: (a, p, t) => `https://steemit.com/${t}/@${a}/${p}`,
  },
  blurt: {
    name: 'Blurt',
    nodes: ['https://blurt-rpc.saboin.com'],
    postUrl: (a, p, t) => `https://blurt.blog/${t}/@${a}/${p}`,
  },
};

export interface ChainConfig {
  chainId: string;
  addressPrefix: string;
  node: string;
}
const configCache = new Map<HiveChain, ChainConfig>();

// Chain id and address prefix are read from the node itself, never hardcoded
export async function chainConfig(chain: HiveChain): Promise<ChainConfig> {
  const cached = configCache.get(chain);
  if (cached) return cached;
  const key = chain.toUpperCase();
  let lastErr = '';
  for (const node of CHAINS[chain].nodes) {
    try {
      const res = await fetch(node, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'database_api.get_config', params: {}, id: 1 }),
        signal: AbortSignal.timeout(8000),
      });
      const r = (await res.json())?.result;
      const chainId = r?.[`${key}_CHAIN_ID`];
      const addressPrefix = r?.[`${key}_ADDRESS_PREFIX`];
      if (chainId && addressPrefix) {
        const cfg = { chainId, addressPrefix, node };
        configCache.set(chain, cfg);
        return cfg;
      }
    } catch (e: any) {
      lastErr = String(e?.message || e);
    }
  }
  throw new Error(`${CHAINS[chain].name}: no node reachable (${lastErr})`);
}

export async function clientFor(chain: HiveChain) {
  const cfg = await chainConfig(chain);
  const nodes = [cfg.node, ...CHAINS[chain].nodes.filter((n) => n !== cfg.node)];
  return {
    client: new Client(nodes, { chainId: cfg.chainId, addressPrefix: cfg.addressPrefix, timeout: 15000 }),
    cfg,
  };
}

export type KeyCheck =
  | { ok: true; account: any }
  | { ok: false; reason: string };

// A key is accepted only if it is the account's POSTING key (cannot move funds)
export async function checkPostingKey(chain: HiveChain, accountName: string, wif: string): Promise<KeyCheck> {
  const name = accountName.trim().toLowerCase().replace(/^@/, '');
  if (!/^[a-z][a-z0-9.-]{2,15}$/.test(name)) {
    return { ok: false, reason: 'Account names are 3-16 characters: letters, numbers, dots and dashes' };
  }
  let pub: string;
  try {
    pub = PrivateKey.fromString(wif.trim()).createPublic((await chainConfig(chain)).addressPrefix).toString();
  } catch {
    return { ok: false, reason: 'That is not a valid private key (WIF, starts with 5)' };
  }
  const { client } = await clientFor(chain);
  const [account] = await client.database.getAccounts([name]);
  if (!account) return { ok: false, reason: `Account @${accountName} not found on ${CHAINS[chain].name}` };
  const has = (auth: any) => (auth?.key_auths || []).some((k: any) => String(k[0]) === pub);
  if (has(account.posting)) return { ok: true, account };
  if (has(account.owner) || has(account.active) || String(account.memo_key) === pub) {
    return { ok: false, reason: 'That is an owner, active or memo key. Use the POSTING key: it cannot move funds' };
  }
  return { ok: false, reason: 'That key does not belong to this account' };
}

export interface HivePostInput {
  author: string;
  title: string;
  body: string;
  tags: string[];
  community?: string; // hive-123456
  images?: string[];
  now?: number;
}

export function buildComment(i: HivePostInput) {
  const base = slugify(i.title, { lower: true, strict: true }).slice(0, 80) || 'post';
  const permlink = `${base}-${(i.now ?? Date.now()).toString(36)}`;
  const tags = Array.from(
    new Set(
      [i.community, ...i.tags]
        .filter(Boolean)
        .map((t) => String(t).toLowerCase().trim().replace(/^#/, '').replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, ''))
        .filter(Boolean)
    )
  ).slice(0, 10);
  const category = tags[0] || 'blog';
  return {
    permlink,
    category,
    op: {
      parent_author: '',
      parent_permlink: category, // the first tag (or community) is the category
      author: i.author,
      permlink,
      title: i.title.slice(0, 255),
      body: i.body,
      json_metadata: JSON.stringify({
        tags,
        app: 'orbit/1.0',
        format: 'markdown',
        ...(i.images?.length ? { image: i.images } : {}),
      }),
    },
  };
}
