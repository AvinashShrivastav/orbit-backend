import { markdownToTelegraph, TgNode } from '@gitroom/nestjs-libraries/integrations/social/helpers/markdown.to.telegraph';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (s: string) => esc(s).replace(/"/g, '&quot;');
const safeUrl = (u: string) => (/^(https?:|mailto:|\/)/i.test(u.trim()) ? u.trim() : '#');
const VOID = new Set(['img', 'hr', 'br']);

function render(n: TgNode): string {
  if (typeof n === 'string') return esc(n);
  const a = n.attrs || {};
  const attrs =
    n.tag === 'a' ? ` href="${attr(safeUrl(a.href || ''))}"` : n.tag === 'img' ? ` src="${attr(safeUrl(a.src || ''))}" alt=""` : '';
  if (VOID.has(n.tag)) return `<${n.tag}${attrs} />`;
  return `<${n.tag}${attrs}>${(n.children || []).map(render).join('')}</${n.tag}>`;
}

// Markdown -> safe HTML, for blog services that take an HTML body
export const markdownToHtml = (md: string) => markdownToTelegraph(md).map(render).join('\n');
