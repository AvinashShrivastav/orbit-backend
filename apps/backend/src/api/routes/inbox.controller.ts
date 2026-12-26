import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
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
  @Get('/metrics') metrics(@GetOrgFromRequest() o: Organization) { return this._inbox.metrics(o.id); }
  @Post('/sync') sync(@GetOrgFromRequest() o: Organization) { return this._inbox.sync(o.id); }
  @Post('/:id/read') read(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._inbox.markRead(o.id, id, b?.read !== false); }
  @Post('/:id/reply') reply(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._inbox.reply(o.id, id, String(b?.text || '')); }
}
