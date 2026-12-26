export type GitKind = 'github' | 'gitlab' | 'forgejo';

export interface GitTarget {
  kind: GitKind;
  base: string; // site root, e.g. https://github.com, https://gitlab.com, https://codeberg.org
  repo: string; // owner/name (or group/sub/name on GitLab)
  branch: string;
  token: string;
}

export type Http = (url: string, init?: RequestInit) => Promise<Response>;

const API: Record<GitKind, (base: string) => string> = {
  github: (b) => (b.replace(/\/+$/, '') === 'https://github.com' ? 'https://api.github.com' : `${b}/api/v3`),
  gitlab: (b) => `${b}/api/v4`,
  forgejo: (b) => `${b}/api/v1`,
};

const headers = (t: GitTarget): Record<string, string> => {
  if (t.kind === 'github')
    return {
      Authorization: `Bearer ${t.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'orbit-git-publish',
      'Content-Type': 'application/json',
    };
  if (t.kind === 'gitlab') return { 'PRIVATE-TOKEN': t.token, 'Content-Type': 'application/json' };
  return { Authorization: `token ${t.token}`, 'Content-Type': 'application/json' };
};

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

export type RepoCheck =
  | { ok: true; defaultBranch: string; webUrl: string; owner: string }
  | { ok: false; reason: string };

export async function checkRepo(http: Http, t: GitTarget): Promise<RepoCheck> {
  const api = API[t.kind](t.base);
  const url =
    t.kind === 'gitlab'
      ? `${api}/projects/${encodeURIComponent(t.repo)}`
      : `${api}/repos/${t.repo.split('/').map(encodeURIComponent).join('/')}`;
  const res = await http(url, { headers: headers(t) });
  if (res.status === 401) return { ok: false, reason: 'The host rejected the access token' };
  if (res.status === 404) return { ok: false, reason: 'Repository not found, or the token cannot see it' };
  if (!res.ok) return { ok: false, reason: `Could not read the repository (HTTP ${res.status})` };
  const r: any = await res.json();
  const canPush =
    t.kind === 'github'
      ? r.permissions?.push !== false
      : t.kind === 'gitlab'
        ? (r.permissions?.project_access?.access_level ?? r.permissions?.group_access?.access_level ?? 30) >= 30
        : r.permissions?.push !== false;
  if (!canPush) return { ok: false, reason: 'The token cannot push to this repository (needs write access)' };
  return {
    ok: true,
    defaultBranch: r.default_branch || 'main',
    webUrl: r.html_url || r.web_url || `${t.base}/${t.repo}`,
    owner: String(r.owner?.login || r.namespace?.full_path || t.repo.split('/')[0]),
  };
}

export interface CommitResult {
  url: string;
  path: string;
  created: boolean;
}

export async function putFile(
  http: Http,
  t: GitTarget,
  path: string,
  content: string,
  message: string,
  webUrl: string
): Promise<CommitResult> {
  const api = API[t.kind](t.base);
  const h = headers(t);
  const repoPath = t.repo.split('/').map(encodeURIComponent).join('/');

  if (t.kind === 'gitlab') {
    const file = `${api}/projects/${encodeURIComponent(t.repo)}/repository/files/${encodeURIComponent(path)}`;
    const exists = (await http(`${file}?ref=${encodeURIComponent(t.branch)}`, { headers: h })).ok;
    const res = await http(file, {
      method: exists ? 'PUT' : 'POST',
      headers: h,
      body: JSON.stringify({ branch: t.branch, content, encoding: 'text', commit_message: message }),
    });
    if (!res.ok) throw new Error(`GitLab: ${await errText(res)}`);
    return { url: `${webUrl.replace(/\/$/, '')}/-/blob/${t.branch}/${enc(path)}`, path, created: !exists };
  }

  // GitHub and Forgejo/Gitea/Codeberg share the contents API shape
  const file = `${api}/repos/${repoPath}/contents/${enc(path)}`;
  const probe = await http(`${file}?ref=${encodeURIComponent(t.branch)}`, { headers: h });
  const sha = probe.ok ? ((await probe.json()) as any)?.sha : undefined;
  const body = { message, content: b64(content), branch: t.branch, ...(sha ? { sha } : {}) };
  const res = await http(file, {
    method: t.kind === 'github' || sha ? 'PUT' : 'POST', // GitHub always PUTs; Forgejo POSTs to create and PUTs to update
    headers: h,
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${t.kind === 'github' ? 'GitHub' : 'Git host'}: ${await errText(res)}`);
  const out: any = await res.json();
  return { url: out?.content?.html_url || `${webUrl.replace(/\/$/, '')}/blob/${t.branch}/${enc(path)}`, path, created: !sha };
}

async function errText(res: Response) {
  try {
    const j: any = await res.json();
    return String(j?.message || j?.error || JSON.stringify(j)).slice(0, 200);
  } catch {
    return `HTTP ${res.status}`;
  }
}
