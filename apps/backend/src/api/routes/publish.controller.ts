import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { PublishService } from '@gitroom/nestjs-libraries/database/prisma/publish/publish.service';

@ApiTags('Publish')
@Controller('/publish')
export class PublishController {
  constructor(private _publish: PublishService) {}

  @Get('/slots') slots(@GetOrgFromRequest() o: Organization, @Query('integrationId') id?: string) { return this._publish.slots(o.id, id); }
  @Put('/slots/:integrationId') setSlots(@GetOrgFromRequest() o: Organization, @Param('integrationId') id: string, @Body() b: any) { return this._publish.setSlots(o.id, id, b?.tz, b?.slots || []); }
  @Post('/queue/next-slots') next(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._publish.nextSlots(o.id, b?.integrationIds || [], b?.after); }
  @Get('/queue') queue(@GetOrgFromRequest() o: Organization) { return this._publish.queue(o.id); }
  @Post('/queue/:integrationId/reorder') reorder(@GetOrgFromRequest() o: Organization, @Param('integrationId') id: string, @Body() b: any) { return this._publish.reorder(o.id, id, b?.order || []); }
  @Post('/queue/:integrationId/shuffle') shuffle(@GetOrgFromRequest() o: Organization, @Param('integrationId') id: string) { return this._publish.shuffle(o.id, id); }
  @Post('/posts/media') media(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._publish.postMedia(o.id, b?.ids || []); }
  @Post('/posts/:id/duplicate') duplicate(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._publish.duplicate(o.id, id); }

  @Get('/tags') tagList(@GetOrgFromRequest() o: Organization) { return this._publish.listTags(o.id); }
  @Put('/posts/:id/tags') postTags(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._publish.setPostTags(o.id, id, b?.tags || []); }
  @Post('/queue/add') add(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._publish.addToQueue(o.id, b); }

  @Get('/channel-groups') cgList(@GetOrgFromRequest() o: Organization) { return this._publish.listChannelGroups(o.id); }
  @Post('/channel-groups') cgSave(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._publish.saveChannelGroup(o.id, b); }
  @Delete('/channel-groups/:id') cgDel(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._publish.deleteChannelGroup(o.id, id); }

  @Get('/hashtag-groups') hgList(@GetOrgFromRequest() o: Organization) { return this._publish.listHashtagGroups(o.id); }
  @Post('/hashtag-groups') hgSave(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._publish.saveHashtagGroup(o.id, b); }
  @Delete('/hashtag-groups/:id') hgDel(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._publish.deleteHashtagGroup(o.id, id); }
}
