import { Body, Controller, Delete, Get, Param, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { WhatsappService } from '@gitroom/nestjs-libraries/database/prisma/whatsapp/whatsapp.service';

@ApiTags('WhatsApp')
@Controller('/whatsapp')
export class WhatsappController {
  constructor(private _whatsapp: WhatsappService) {}
  @Get('/accounts') accounts(@GetOrgFromRequest() o: Organization) { return this._whatsapp.accounts(o.id); }
  @Get('/:id/templates') templates(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._whatsapp.templates(o.id, id); }
  @Post('/:id/templates') createTemplate(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._whatsapp.createTemplate(o.id, id, b || {}); }
  @Delete('/:id/templates') deleteTemplate(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Query('name') name: string) { return this._whatsapp.deleteTemplate(o.id, id, String(name || '')); }
  @Post('/:id/send') send(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._whatsapp.sendNow(o.id, id, b || {}); }
  @Get('/:id/conversations') conversations(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._whatsapp.conversations(o.id, id); }
  @Get('/:id/conversations/:number') thread(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Param('number') n: string) { return this._whatsapp.thread(o.id, id, n); }
  @Get('/:id/media/:mediaId') async media(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Param('mediaId') m: string, @Res() res: Response) {
    const f = await this._whatsapp.media(o.id, id, m);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.data);
  }
  @Post('/:id/conversations/:number/reply') reply(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Param('number') n: string, @Body() b: any) { return this._whatsapp.reply(o.id, id, n, String(b?.text || '')); }
}
