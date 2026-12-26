import slugify from 'slugify';

export type FrontMatterStyle = 'jekyll' | 'plain' | 'zenn';

export interface GitArticle {
  title: string;
  body: string;
  description?: string;
  tags?: string[];
  image?: string;
  slug?: string;
  draft?: boolean;
  emoji?: string; // Zenn
  zennType?: 'tech' | 'idea'; // Zenn
  now?: Date;
}

const yamlStr = (s: string) => JSON.stringify(String(s)); // JSON strings are valid YAML

export function articleSlug(a: Pick<GitArticle, 'title' | 'slug' | 'now'>, style: FrontMatterStyle) {
  const base = a.slug || slugify(a.title, { lower: true, strict: true }).slice(0, 60) || 'post';
  if (style === 'zenn') {
    // Zenn: 12-50 chars of a-z 0-9 - _ ; pad short slugs with a time suffix
    let s = base.replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 50);
    if (s.length < 12) s = `${s}-${(a.now ?? new Date()).getTime().toString(36)}`.slice(0, 50);
    return s.padEnd(12, '0');
  }
  return base;
}

export function articleFilename(a: GitArticle, style: FrontMatterStyle) {
  const slug = articleSlug(a, style);
  if (style === 'jekyll') {
    const d = (a.now ?? new Date()).toISOString().slice(0, 10);
    return `${d}-${slug}.md`;
  }
  return `${slug}.md`;
}

export function buildMarkdown(a: GitArticle, style: FrontMatterStyle) {
  const now = a.now ?? new Date();
  const tags = (a.tags || []).filter(Boolean);
  const lines: string[] = ['---', `title: ${yamlStr(a.title)}`];
  if (style === 'zenn') {
    lines.push(`emoji: ${yamlStr(a.emoji || '📝')}`);
    lines.push(`type: ${a.zennType || 'tech'}`);
    lines.push(`topics: [${tags.slice(0, 5).map((t) => yamlStr(t.toLowerCase().replace(/[^a-z0-9]/g, ''))).filter((t) => t !== '""').join(', ')}]`);
    lines.push(`published: ${a.draft ? 'false' : 'true'}`);
  } else {
    lines.push(`date: ${now.toISOString()}`);
    if (a.description) lines.push(`description: ${yamlStr(a.description)}`);
    if (tags.length) lines.push(`tags: [${tags.map(yamlStr).join(', ')}]`);
    if (a.image) lines.push(`image: ${yamlStr(a.image)}`);
    lines.push(`draft: ${a.draft ? 'true' : 'false'}`);
    if (style === 'jekyll') lines.push('layout: post');
  }
  lines.push('---', '');
  return `${lines.join('\n')}\n${a.body.trim()}\n`;
}

export const joinPath = (...parts: string[]) =>
  parts
    .map((p) => (p || '').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
