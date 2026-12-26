import { Controller, ForbiddenException, Get, Headers, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { WhatsappService } from '@gitroom/nestjs-libraries/database/prisma/whatsapp/whatsapp.service';

// Called by Meta, not by a signed-in person: the verify token (once) and the
// body signature (every time) are what authorise it
@ApiTags('WhatsApp')
@Controller('/whatsapp-webhook')
export class WhatsappWebhookController {
  constructor(private _whatsapp: WhatsappService) {}

  @Get('/')
  async verify(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string, @Res() res: Response) {
    const ok = await this._whatsapp.handshake(mode, token, challenge);
    if (ok === undefined) throw new ForbiddenException();
    res.type('text/plain').send(ok);
  }

  @Post('/')
  @HttpCode(200)
  async receive(@Req() req: Request & { rawBody?: Buffer }, @Headers('x-hub-signature-256') signature?: string) {
    if (Buffer.isBuffer(req.rawBody)) await this._whatsapp.ingest(req.rawBody, signature);
    return { ok: true };
  }
}
