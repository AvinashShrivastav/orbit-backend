import { Body, Controller, Get, HttpException, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { AgenciesService } from '@gitroom/nestjs-libraries/database/prisma/agencies/agencies.service';
import { CreateAgencyDto } from '@gitroom/nestjs-libraries/dtos/agencies/create.agency.dto';
import { imageAi, textAi } from '@gitroom/nestjs-libraries/openai/ai.config';
import { billingOn, dodoLive, dodoReady } from '@gitroom/nestjs-libraries/services/payment/billing';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { readTotals } from '@gitroom/nestjs-libraries/telemetry/totals';
import { telemetryEnabled } from '@gitroom/nestjs-libraries/telemetry/telemetry';
import { VideoManager } from '@gitroom/nestjs-libraries/videos/video.manager';

// What each optional feature needs in the backend settings. Only names ever leave the server.
const TEXT = 'GEMINI_API_KEY or OPENAI_API_KEY';
const IMAGE = 'GEMINI_API_KEY or OPENAI_API_KEY ';
const NEEDS: Record<string, string[]> = {
  automations: ['AUTOMATIONS_VERIFY_TOKEN'],
  writer: [TEXT],
  image: [IMAGE],
  geminiVideo: ['GEMINI_API_KEY'],
  falVideo: ['FAL_KEY', 'FAL_VIDEO_MODEL'],
  seedance: ['EVOLINK_API_KEY'],
  slides: ['ELEVENSLABS_API_KEY', TEXT, 'FAL_KEY', 'STORAGE_PROVIDER=cloudflare', 'RUNPOD_API_KEY', 'RUNPOD_ENDPOINT_ID'],
  clipping: ['STORAGE_PROVIDER=cloudflare', 'RUNPOD_API_KEY', 'RUNPOD_INGEST_ENDPOINT_ID', 'RUNPOD_CLIPPER_ENDPOINT_ID', 'DEEPGRAM_API_KEY', TEXT],
  billing: ['DODO_PAYMENTS_API_KEY', 'DODO_PAYMENTS_WEBHOOK_KEY', 'DODO_PRODUCTS', 'BILLING=on'],
};
const isSet = (need: string) => {
  if (need === TEXT) return !!textAi();
  if (need === IMAGE) return !!imageAi();
  const [name, value] = need.split('=');
  return value ? process.env[name] === value : !!process.env[name];
};

@ApiTags('Features')
@Controller('/')
export class FeaturesController {
  constructor(private _agencies: AgenciesService, private _videos: VideoManager) {}

  @Get('/features')
  features() {
    return {
      features: Object.fromEntries(
        Object.entries(NEEDS).map(([key, needs]) => {
          const missing = needs.filter((n) => !isSet(n));
          return [key, { on: !missing.length, missing }];
        })
      ),
      videos: this._videos.getAllVideos().map(({ identifier, title }) => ({ identifier, title })),
      plans: Object.values(pricing).filter((p) => p.name),
      payments: { ready: dodoReady(), test: !dodoLive(), on: billingOn() },
      publicApi: process.env.PUBLIC_API_URL || '',
    };
  }

  // every organization's traffic, so only for this server's owner
  @Get('/telemetry')
  async telemetry(@GetUserFromRequest() user: User, @Query('hours') hours?: string) {
    if (!user.isSuperAdmin) throw new HttpException('Unauthorized', 403);
    const span = Math.min(168, Math.max(1, Number(hours) || 24));
    return { on: telemetryEnabled(), grafana: process.env.GRAFANA_DASHBOARD_URL || '', ...(await readTotals(span)) };
  }

  @Get('/agencies')
  async agencies(@GetUserFromRequest() user: User) {
    const [all, mine, pending] = await Promise.all([
      this._agencies.getAllAgencies(),
      this._agencies.getAgencyByUser(user),
      user.isSuperAdmin ? this._agencies.getPending() : [],
    ]);
    // the listing says who the agency is, never which login owns it
    const show = ({ userId, logoId, ...a }: any) => ({ ...a, logo: a.logo?.path || null, niches: a.niches.map((n: any) => n.niche) });
    return { all: all.map(show), mine: mine ? show(mine) : null, pending: pending.map(show) };
  }

  @Post('/agencies')
  saveAgency(@GetUserFromRequest() user: User, @Body() body: CreateAgencyDto) {
    return this._agencies.createAgency(user, body);
  }

  @Post('/agencies/:id/:action')
  async decide(@GetUserFromRequest() user: User, @Param('id') id: string, @Param('action') action: string) {
    if (!user.isSuperAdmin) throw new HttpException('Unauthorized', 403);
    if (!['approve', 'decline'].includes(action)) throw new HttpException('Unknown action', 400);
    await this._agencies.approveOrDecline(action, id);
    return { done: true };
  }
}
