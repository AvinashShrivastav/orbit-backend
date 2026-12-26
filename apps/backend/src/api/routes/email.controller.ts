import { Body, Controller, Delete, Get, HttpCode, HttpException, Param, Post, Put, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization } from '@prisma/client';
import { Response } from 'express';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { EmailOutreachService } from '@gitroom/nestjs-libraries/database/prisma/email-outreach/email-outreach.service';

let started = false;
const managers = (org: Organization) => {
  // @ts-ignore the signed-in person's membership
  if (org.users?.[0]?.role === 'USER') throw new HttpException('Only the owner and admins can change the email account', 403);
};

@ApiTags('Email')
@Controller('/email')
export class EmailController {
  constructor(private _email: EmailOutreachService) {
    if (!started && process.env.ORBIT_TIMERS !== 'off') {
      started = true;
      setInterval(() => this._email.work().catch((e) => console.log('Email worker failed', e?.message)), 20000);
    }
  }

  @Get('/') overview(@GetOrgFromRequest() o: Organization) { return this._email.overview(o.id); }
  @Put('/sender') save(@GetOrgFromRequest() o: Organization, @Body() b: any) { managers(o); return this._email.saveSender(o.id, b || {}); }
  @Delete('/sender') remove(@GetOrgFromRequest() o: Organization) { managers(o); return this._email.removeSender(o.id); }
  @Get('/contacts') contacts(@GetOrgFromRequest() o: Organization, @Query() q: any) { return this._email.contacts(o.id, q || {}); }
  @Post('/contacts') add(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._email.addContacts(o.id, b || {}); }
  @Delete('/contacts/:id') removeContact(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._email.removeContact(o.id, id); }
  @Get('/messages') messages(@GetOrgFromRequest() o: Organization) { return this._email.messages(o.id); }
  @Post('/messages') send(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._email.send(o.id, b || {}, 'app'); }
  @Post('/messages/:id/:action') change(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Param('action') action: string) { return this._email.setStatus(o.id, id, action === 'cancel' ? 'cancel' : 'resume'); }
}

const page = (body: string) => `<!doctype html><meta name="viewport" content="width=device-width"><title>Email preferences</title><body style="font:16px/1.6 -apple-system,Segoe UI,Arial,sans-serif;max-width:420px;margin:15vh auto;padding:0 20px;color:#101828">${body}</body>`;

// Opened from an email, by people without an account. Opening the page changes nothing, because mail
// scanners open links too; the button and the mail app's own one-click button do.
@ApiTags('Email')
@Controller('/email-unsubscribe')
export class EmailUnsubscribeController {
  constructor(private _email: EmailOutreachService) {}

  @Get('/:token')
  show(@Param('token') token: string, @Res() res: Response) {
    const who = this._email.readLeave(token);
    res.status(who ? 200 : 404).type('html').send(page(who ? '<h1 style="font-size:24px">Stop these emails?</h1><form method="post"><button style="font:inherit;padding:12px 22px;border:0;border-radius:99px;background:#2f5bea;color:#fff">Unsubscribe</button></form>' : '<p>This link is not valid.</p>'));
  }

  @Post('/:token')
  @HttpCode(200)
  async leave(@Param('token') token: string, @Res() res: Response) {
    const who = this._email.readLeave(token);
    if (who) await this._email.leave(who);
    res.status(who ? 200 : 404).type('html').send(page(who ? '<h1 style="font-size:24px">Done</h1><p>You will not get these emails any more.</p>' : '<p>This link is not valid.</p>'));
  }
}
