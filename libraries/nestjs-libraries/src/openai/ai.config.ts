// One place that decides which AI service answers. OpenAI, Gemini, or any service that speaks the
// OpenAI format (OpenRouter, Groq, Together, a local model...):
//   OPENAI_API_KEY                              OpenAI
//   GEMINI_API_KEY                              Google Gemini
//   AI_BASE_URL + AI_API_KEY + AI_TEXT_MODEL    anything else
// AI_PROVIDER / AI_IMAGE_PROVIDER (openai, gemini, custom) choose when several keys are set.
// AI_TEXT_MODEL / AI_IMAGE_MODEL replace the default model.
export type AiProviderName = 'openai' | 'gemini' | 'custom';
export interface AiConfig {
  provider: AiProviderName;
  apiKey: string;
  baseURL?: string;
  model: string;
}

const env = (name: string) => (process.env[name] || '').trim();
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/';
const DEFAULTS = {
  openai: { text: 'gpt-6.2-sol', image: 'gpt-image-2.6-sunburst' },
  // the lite model answers in about a second, the larger ones took 20 to 45
  gemini: { text: 'gemini-3.5-flash-lite', image: 'gemini-3.1-flash-image' },
};

const pick = (use: 'text' | 'image'): AiConfig | null => {
  const chosen = env(use === 'image' ? 'AI_IMAGE_MODEL' : 'AI_TEXT_MODEL');
  const all: Record<AiProviderName, () => AiConfig | null> = {
    // a custom service has no default model to guess
    custom: () =>
      env('AI_BASE_URL') && env('AI_API_KEY') && chosen
        ? { provider: 'custom', apiKey: env('AI_API_KEY'), baseURL: env('AI_BASE_URL'), model: chosen }
        : null,
    openai: () =>
      env('OPENAI_API_KEY')
        ? { provider: 'openai', apiKey: env('OPENAI_API_KEY'), model: chosen || DEFAULTS.openai[use] }
        : null,
    gemini: () =>
      env('GEMINI_API_KEY')
        ? { provider: 'gemini', apiKey: env('GEMINI_API_KEY'), baseURL: GEMINI_URL, model: chosen || DEFAULTS.gemini[use] }
        : null,
  };
  const wanted = ((use === 'image' && env('AI_IMAGE_PROVIDER')) || env('AI_PROVIDER')).toLowerCase() as AiProviderName;
  if (wanted) {
    return all[wanted]?.() || null;
  }
  return all.custom() || all.openai() || all.gemini();
};

export const textAi = () => pick('text');
export const imageAi = () => pick('image');

// clients are created when the app loads, before anyone knows if AI is used
const or = (config: AiConfig | null): AiConfig => config || { provider: 'openai', apiKey: 'not-set', model: DEFAULTS.openai.text };

export const openAiOptions = (config: AiConfig | null) => {
  const { apiKey, baseURL } = or(config);
  return { apiKey, ...(baseURL ? { baseURL } : {}) };
};

export const textModel = () => or(textAi()).model;

// other services do not all know this parameter
export const lowEffort = () => (or(textAi()).provider === 'custom' ? {} : { reasoning_effort: 'low' as const });

export const chatModelOptions = () => {
  const { apiKey, baseURL, model } = or(textAi());
  return { apiKey, model, ...(baseURL ? { configuration: { baseURL } } : {}) };
};
