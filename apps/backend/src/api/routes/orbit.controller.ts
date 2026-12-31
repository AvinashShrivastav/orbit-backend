import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { Organization, User } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { OrbitService, HOOK_EVENTS } from '@gitroom/nestjs-libraries/database/prisma/orbit/orbit.service';
import { CoverService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/cover.service';
import { AiService } from '@gitroom/nestjs-libraries/database/prisma/orbit/ai.service';

let started = false;

// Ideas, templates, saved replies, comment insights, notes, history snapshots, outgoing webhooks and AI assist.
@ApiTags('Orbit')
@Controller('/')
export class OrbitController {
  constructor(private _o: OrbitService, private _ai: AiService, private _cover: CoverService) {
    if (!started && process.env.ORBIT_TIMERS !== 'off') {
      started = true;
      const snap = async () => { try { await this._o.snapshotAllIfDue(); } catch (e) { console.log('Snapshot failed', e); } };
      const hooks = async () => { try { await this._o.fireDueEvents(); } catch (e) { console.log('Webhook scan failed', e); } };
      setTimeout(snap, 60000);
      setInterval(snap, 6 * 3600e3);
      setTimeout(hooks, 45000);
      setInterval(hooks, 60000);
      const plans = async () => { try { await this._cover.tick(); } catch (e) { console.log('Plan check failed', e); } };
      setTimeout(plans, 30000);
      setInterval(plans, 3600e3);
    }
  }

  // ideas
  @Get('/ideas') ideas(@GetOrgFromRequest() o: Organization) { return this._o.ideas(o.id); }
  @Post('/ideas') addIdea(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._o.saveIdea(o.id, b || {}); }
  @Put('/ideas/:id') setIdea(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._o.saveIdea(o.id, { ...(b || {}), id }); }
  @Delete('/ideas/:id') delIdea(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._o.removeIdea(o.id, id); }

  // templates
  @Get('/templates') templates(@GetOrgFromRequest() o: Organization) { return this._o.templates(o.id); }
  @Post('/templates') addTemplate(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._o.saveTemplate(o.id, b || {}); }
  @Put('/templates/:id') setTemplate(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._o.saveTemplate(o.id, { ...(b || {}), id }); }
  @Delete('/templates/:id') delTemplate(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._o.removeTemplate(o.id, id); }

  // saved replies and comment insights
  @Get('/saved-replies') replies(@GetOrgFromRequest() o: Organization) { return this._o.savedReplies(o.id); }
  @Post('/saved-replies') addReply(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._o.saveReply(o.id, b || {}); }
  @Put('/saved-replies/:id') setReply(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._o.saveReply(o.id, { ...(b || {}), id }); }
  @Delete('/saved-replies/:id') delReply(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._o.removeReply(o.id, id); }
  @Get('/comment-insights') insights(@GetOrgFromRequest() o: Organization) { return this._o.commentInsights(o.id); }

  // notes on a post or approval request
  @Get('/notes/counts') noteCounts(@GetOrgFromRequest() o: Organization, @Query('ids') ids = '') { return this._o.noteCounts(o.id, ids.split(',').filter(Boolean)); }
  @Get('/notes/:postId') notes(@GetOrgFromRequest() o: Organization, @Param('postId') id: string) { return this._o.notes(o.id, id); }
  @Post('/notes/:postId') addNote(@GetOrgFromRequest() o: Organization, @GetUserFromRequest() u: User, @Param('postId') id: string, @Body() b: any) {
    return this._o.addNote(o.id, id, b?.text, { id: u?.id, name: [u?.name, u?.lastName].filter(Boolean).join(' ') || u?.email });
  }
  @Delete('/notes/item/:id') delNote(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._o.removeNote(o.id, id); }

  // history
  @Get('/history') history(@GetOrgFromRequest() o: Organization, @Query('days') days?: string, @Query('integrationId') integrationId?: string) { return this._o.history(o.id, { days: Number(days), integrationId }); }
  @Get('/followers') followers(@GetOrgFromRequest() o: Organization, @Query('now') now?: string) { return this._o.followers(o.id, now === 'true'); }
  @Post('/history/snapshot') snapshot(@GetOrgFromRequest() o: Organization) { return this._o.snapshotOrg(o.id); }

  // outgoing webhooks
  @Get('/hooks') hooks(@GetOrgFromRequest() o: Organization) { return this._o.hooks(o.id).then((hs) => ({ events: HOOK_EVENTS, hooks: hs })); }
  @Post('/hooks') addHook(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._o.saveHook(o.id, b || {}); }
  @Put('/hooks/:id') setHook(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._o.saveHook(o.id, { ...(b || {}), id }); }
  @Delete('/hooks/:id') delHook(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._o.removeHook(o.id, id); }
  @Post('/hooks/:id/test') testHook(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._o.testHook(o.id, id); }

  // AI
  @Get('/ai/status') aiStatus() { return { enabled: this._ai.enabled() }; }
  @Post('/ai/assist') assist(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._ai.assist(o.id, { text: b?.text, mode: b?.mode, platform: b?.platform, context: b?.context }); }
  @Post('/ai/reply-draft') async replyDraft(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._ai.assist(o.id, { text: b?.text, mode: 'reply', platform: b?.platform, context: b?.context }); }
}
