import { Body, Controller, Delete, Get, HttpException, Param, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization } from '@prisma/client';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { NotAllowed } from '@gitroom/nestjs-libraries/database/prisma/inbox/inbox.networks';
import { LivePostsService } from '@gitroom/nestjs-libraries/database/prisma/live-posts/live.posts.service';

// the reasons written for people are plain Errors; anything else is a fault of ours, so its text stays in the log
const said = async <T>(work: Promise<T>, what: string): Promise<T> => {
  try { return await work; } catch (e: any) {
    if (e instanceof NotAllowed) throw new HttpException({ message: `This account has not allowed Orbit to ${what}. Reconnect it and allow everything.` }, 400);
    if (e?.constructor === Error) throw new HttpException({ message: e.message }, 400);
    console.log('Live posts failed', e); throw e;
  }
};

@ApiTags('Live posts')
@Controller('/live-posts')
export class LivePostsController {
  constructor(private _live: LivePostsService) {}
  @Get('/:account') list(@GetOrgFromRequest() o: Organization, @Param('account') account: string, @Query('after') after?: string) { return said(this._live.list(o.id, account, after), 'read its posts'); }
  @Put('/:account/:post') edit(@GetOrgFromRequest() o: Organization, @Param('account') account: string, @Param('post') post: string, @Body() b: any) { return said(this._live.edit(o.id, account, post, b?.text), 'change this post'); }
  @Delete('/:account/:post') remove(@GetOrgFromRequest() o: Organization, @Param('account') account: string, @Param('post') post: string) { return said(this._live.remove(o.id, account, post), 'delete this post'); }
}
