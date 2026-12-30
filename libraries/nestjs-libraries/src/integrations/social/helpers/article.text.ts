import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';

// Services that publish an article or a forum topic. In Markdown a single line break does not start a new
// paragraph, so on these the lines of a post need an empty line between them. Chat apps keep single line breaks.
const ARTICLES = new Set([
  'hatena', 'livedoor', 'whitewind', 'leaflet', 'blogger', 'buttondown', 'devto', 'discourse', 'ghost',
  'github-pages', 'gitlab-pages', 'codeberg-pages', 'zenn', 'github-discussions', 'hashnode', 'hive', 'steem', 'blurt',
  'livejournal', 'dreamwidth', 'mataroa', 'mcp-site', 'medium', 'cnblogs', 'fc2', 'seesaa', 'metaweblog', 'nostr-longform',
  'paragraph', 'qiita', 'telegraph', 'wordpress-com', 'writeas',
]);

const isHtml = (content: string) => /<\/?[a-z][\s\S]*>/i.test(content);
// lines that belong together: a list, a quote, a table, or something indented
const kind = (line: string) =>
  /^\s*([-*+]|\d+[.)])\s/.test(line) ? 'list' : /^\s*>/.test(line) ? 'quote' : /^\s*\|/.test(line) ? 'table' : /^( {4}|\t)/.test(line) ? 'code' : '';

const spaceLines = (markdown: string) => {
  const lines = markdown.split('\n');
  const out: string[] = [];
  let fence = false;
  lines.forEach((line, i) => {
    const marks = /^\s*(```|~~~)/.test(line);
    if (marks) fence = !fence;
    out.push(line);
    const next = lines[i + 1];
    if (fence || next === undefined || !line.trim() || !next.trim()) return;
    if (kind(line) && kind(line) === kind(next)) return;
    out.push('');
  });
  return out.join('\n').trim();
};

// The text of a post as its service takes it. Posts are stored as HTML with one <p> for each line.
export const postText = (
  provider: { identifier: string; editor: any; mentionFormat?: any },
  content: string,
  inlineImages = false
) => {
  const html = isHtml(content);
  const article = html && provider.editor === 'markdown' && ARTICLES.has(provider.identifier);
  const value = article
    ? // one line for each list item, whether or not it holds a paragraph
      content.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, item) => `<li>${item.replace(/<\/?p[^>]*>/gi, '')}</li>\n`)
    : content;
  const text = stripHtmlValidation(provider.editor, value, true, false, !html, provider.mentionFormat, inlineImages);
  return article ? spaceLines(text) : text;
};
