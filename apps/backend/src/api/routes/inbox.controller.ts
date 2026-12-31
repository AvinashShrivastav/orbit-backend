import { Body, Controller, Get, HttpException, Param, Post, Query } from '@nestjs/common';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { InboxService } from '@gitroom/nestjs-libraries/database/prisma/inbox/inbox.service';

let started = false;

@ApiTags('Inbox')
@Controller('/inbox')
export class InboxController {
  constructor(private _inbox: InboxService) {
    // pull new messages every 5 minutes while the backend runs (set INBOX_AUTOSYNC=off to stop)
    if (!started && process.env.INBOX_AUTOSYNC !== 'off') {
      started = true;
      const tick = async () => {
        try { for (const org of await this._inbox.orgsToSync()) await this._inbox.sync(org); } catch (e) { console.log('Inbox sync failed', e); }
      };
      setTimeout(tick, 30000);
      setInterval(tick, 5 * 60 * 1000);
    }
  }
  @Get('/') list(@GetOrgFromRequest() o: Organization, @Query('kind') kind?: string, @Query('unread') unread?: string) { return this._inbox.list(o.id, { kind, unread }); }
  @Get('/counts') counts(@GetOrgFromRequest() o: Organization) { return this._inbox.counts(o.id); }
  @Get('/conversations') conversations(@GetOrgFromRequest() o: Organization) { return this._inbox.conversations(o.id); }
  @Get('/:id/thread') async thread(@GetOrgFromRequest() o: Organization, @Param('id') id: string) {
    try { return await this._inbox.thread(o.id, id); } catch (e: any) { if (e?.constructor === Error) throw new HttpException({ message: e.message }, 404); throw e; }
  }
  @Get('/metrics') metrics(@GetOrgFromRequest() o: Organization) { return this._inbox.metrics(o.id); }
  @Post('/sync') sync(@GetOrgFromRequest() o: Organization) { return this._inbox.sync(o.id, true); }
  @Post('/:id/read') read(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._inbox.markRead(o.id, id, b?.read !== false); }
  @Post('/:id/done') done(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this.told(() => this._inbox.done(o.id, id, b?.on !== false, !!b?.all)); }
  @Post('/:id/like') like(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this.told(() => this._inbox.like(o.id, id, b?.on !== false, !!b?.post)); }
  @Post('/:id/comment') comment(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this.told(() => this._inbox.comment(o.id, id, String(b?.text || ''))); }
  // the reasons written for people are plain Errors; anything else is a fault of ours, so its text stays in the log
  private async told<T>(run: () => Promise<T>) {
    try { return await run(); }
    catch (e: any) {
      if (e?.constructor?.name === 'NotAllowed') throw new HttpException({ message: 'This account has not allowed Orbit to do this. Connect it again in Destinations and allow every permission.' }, 400);
      if (e?.constructor === Error) throw new HttpException({ message: e.message }, 400);
      console.log('Inbox action failed', e); throw e;
    }
  }
  @Post('/:id/reply') async reply(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) {
    try { return await this._inbox.reply(o.id, id, String(b?.text || '')); }
    catch (e: any) {
      // the reasons written for people are plain Errors; anything else is a fault of ours, so its text stays in the log
      if (e?.constructor?.name === 'NotAllowed') throw new HttpException({ message: 'This account has not allowed Orbit to answer here. Reconnect it in Destinations and allow every permission.' }, 400);
      if (e?.constructor === Error) throw new HttpException({ message: e.message }, 400);
      console.log('Inbox reply failed', e); throw e;
    }
  }
}
