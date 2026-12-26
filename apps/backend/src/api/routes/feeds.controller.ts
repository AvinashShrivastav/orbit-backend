import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { FeedsService } from '@gitroom/nestjs-libraries/database/prisma/feeds/feeds.service';

let started = false;

// RSS and Atom feeds followed in Ideas
@ApiTags('Feeds')
@Controller('/feeds')
export class FeedsController {
  constructor(private _feeds: FeedsService) {
    // fetch new feed entries every 30 minutes while the backend runs (set FEEDS_AUTOREFRESH=off to stop)
    if (!started && process.env.FEEDS_AUTOREFRESH !== 'off') {
      started = true;
      const tick = async () => {
        try { await this._feeds.refreshDue(); } catch (e) { console.log('Feeds refresh failed', e); }
      };
      setTimeout(tick, 60000);
      setInterval(tick, 30 * 60 * 1000);
    }
  }
  @Get('/') list(@GetOrgFromRequest() o: Organization) { return this._feeds.feeds(o.id); }
  @Post('/') add(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._feeds.add(o.id, b || {}); }
  @Post('/opml') opml(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._feeds.importOpml(o.id, b || {}); }
  @Get('/collections') collections(@GetOrgFromRequest() o: Organization) { return this._feeds.collections(o.id); }
  @Post('/collections') addCollection(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._feeds.addCollection(o.id, b || {}); }
  @Delete('/collections/:name') delCollection(@GetOrgFromRequest() o: Organization, @Param('name') name: string) { return this._feeds.removeCollection(o.id, name); }
  @Get('/items') items(@GetOrgFromRequest() o: Organization, @Query('collection') collection?: string, @Query('feedId') feedId?: string, @Query('limit') limit?: string) { return this._feeds.items(o.id, { collection, feedId, limit: Number(limit) || undefined }); }
  @Post('/refresh') refresh(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._feeds.refresh(o.id, b?.feedId); }
  @Put('/:id') set(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._feeds.setFeed(o.id, id, b || {}); }
  @Delete('/:id') del(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._feeds.remove(o.id, id); }
}
