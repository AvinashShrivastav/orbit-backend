import { URL, Video, VideoAbstract } from '@gitroom/nestjs-libraries/videos/video.interface';
import { FalService } from '@gitroom/nestjs-libraries/openai/fal.service';
import { JSONSchema } from 'class-validator-jsonschema';
import { IsString } from 'class-validator';

class PromptVideoParams {
  @JSONSchema({ description: 'What happens in the video, as plain text' })
  @IsString()
  prompt: string;
}

@Video({
  identifier: 'gemini-video',
  title: 'Gemini video',
  description: 'Make a short video with sound from a description, using Google Gemini. About 10 seconds.',
  placement: 'text-to-image',
  dto: PromptVideoParams,
  tools: [],
  trial: false,
  available: !!process.env.GEMINI_API_KEY,
})
export class GeminiVideo extends VideoAbstract<PromptVideoParams> {
  override dto = PromptVideoParams;
  async process(output: 'vertical' | 'horizontal', params: PromptVideoParams): Promise<URL> {
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY! },
      body: JSON.stringify({
        model: process.env.GEMINI_VIDEO_MODEL || 'gemini-omni-1.2-flash',
        input: params.prompt,
        response_format: { type: 'video', aspect_ratio: output === 'vertical' ? '9:16' : '16:9' },
      }),
      signal: AbortSignal.timeout(15 * 60 * 1000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Gemini ${response.status}: ${text.slice(0, 300)}`);
    }
    const video = (JSON.parse(text).steps || [])
      .filter((s: any) => s.type === 'model_output')
      .flatMap((s: any) => s.content || [])
      .find((c: any) => c.type === 'video' && c.data);
    if (!video) {
      throw new Error('Gemini finished without a video');
    }
    return `data:${video.mime_type || 'video/mp4'};base64,${video.data}`;
  }
}

@Video({
  identifier: 'fal-video',
  title: 'fal video',
  description: 'Make a short video from a description with the fal model chosen for this Orbit.',
  placement: 'text-to-image',
  dto: PromptVideoParams,
  tools: [],
  trial: false,
  available: !!process.env.FAL_KEY && !!process.env.FAL_VIDEO_MODEL,
})
export class FalVideo extends VideoAbstract<PromptVideoParams> {
  override dto = PromptVideoParams;
  constructor(private _fal: FalService) {
    super();
  }
  process(output: 'vertical' | 'horizontal', params: PromptVideoParams): Promise<URL> {
    return this._fal.generateImageFromText(process.env.FAL_VIDEO_MODEL!, params.prompt, output === 'vertical');
  }
}
