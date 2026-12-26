import { Injectable } from '@nestjs/common';
import { textAi } from '@gitroom/nestjs-libraries/openai/ai.config';
import { BrandService } from '@gitroom/nestjs-libraries/database/prisma/brand/brand.service';

export const NO_KEY = 'AI key not set, add ANTHROPIC_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY to the backend settings';
const LIMITS: Record<string, number> = { x: 280, bluesky: 300, mastodon: 500, threads: 500, linkedin: 3000, instagram: 2200, facebook: 5000, tiktok: 2200, youtube: 5000, pinterest: 500 };
const MODES: Record<string, string> = {
  write: 'Write a post from the notes or topic given.',
  repurpose: 'Rewrite the text as a fresh post for the target platform, keeping the facts and dropping anything that does not fit the platform.',
  shorten: 'Shorten the text. Keep the meaning and the brand voice.',
  tone: 'Rewrite the text in the brand voice and tone rules.',
  reply: 'Draft a reply to the message given in the text. Be helpful and brief. Do not promise anything the brand documents do not support.',
};

// Calls Anthropic or OpenAI when a key is in the environment. With no key it says so and invents nothing.
@Injectable()
export class AiService {
  constructor(private _brand: BrandService) {}

  enabled() {
    return !!(process.env.ANTHROPIC_API_KEY || textAi());
  }

  async assist(org: string, b: { text?: string; mode?: string; platform?: string; context?: string }) {
    if (!this.enabled()) return { ok: false as const, error: NO_KEY };
    const mode = MODES[b.mode || ''] ? (b.mode as string) : 'write';
    const text = String(b.text || '').slice(0, 8000);
    if (!text.trim()) return { ok: false as const, error: 'Write or select some text first.' };
    const platform = (b.platform || '').toLowerCase().replace(/[^a-z-]/g, '').slice(0, 40) || undefined;
    const rules = await this._brand.rules(org, platform);
    const docs = await this._brand.search(org, `${b.context || ''} ${text}`.slice(0, 400), 3).catch(() => []);
    const limit = platform ? LIMITS[platform] : undefined;
    const system = [
      'You help a social media team. Reply with only the finished text, no preface, no quotes, no markdown fences.',
      MODES[mode],
      platform ? `Target platform: ${platform}.${limit ? ` Stay under ${limit} characters.` : ''}` : '',
      rules.length ? 'Brand rules:\n' + rules.map((r: any) => `- ${r.kind}${r.platform ? ` (${r.platform})` : ''}: ${r.text}`).join('\n') : '',
      docs.length ? 'Brand documents (facts you may rely on):\n' + docs.map((d: any) => `## ${d.title}\n${d.excerpt}`).join('\n\n') : '',
      'Never invent facts, prices, dates or links that are not in the text or the brand documents.',
    ].filter(Boolean).join('\n\n');
    const user = mode === 'reply' && b.context ? `Original post or thread: ${b.context}\n\nMessage to answer:\n${text}` : text;
    try {
      const out = process.env.ANTHROPIC_API_KEY ? await this.anthropic(system, user) : await this.openai(system, user);
      const result = limit && out.length > limit ? out.slice(0, limit) : out;
      return { ok: true as const, text: result, mode, platform, trimmed: result.length !== out.length };
    } catch (e: any) {
      return { ok: false as const, error: 'The AI provider failed: ' + String(e?.message || e).slice(0, 200) };
    }
  }

  private async anthropic(system: string, user: string) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5', max_tokens: 1200, system, messages: [{ role: 'user', content: user }] }),
    });
    if (!r.ok) throw new Error(`Anthropic said ${r.status}: ${(await r.text()).slice(0, 150)}`);
    const j: any = await r.json();
    return String((j.content || []).map((c: any) => c.text || '').join('')).trim();
  }

  // OpenAI, Gemini or any service with the same format
  private async openai(system: string, user: string) {
    const config = textAi()!;
    const base = (config.baseURL || 'https://api.openai.com/v1').replace(/\/$/, '');
    const model = process.env.OPENAI_MODEL && config.provider === 'openai' ? process.env.OPENAI_MODEL : config.model;
    const r = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${config.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    });
    if (!r.ok) throw new Error(`The AI service said ${r.status}: ${(await r.text()).slice(0, 150)}`);
    const j: any = await r.json();
    return String(j.choices?.[0]?.message?.content || '').trim();
  }
}
