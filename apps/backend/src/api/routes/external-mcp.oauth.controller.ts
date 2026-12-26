import { Controller, Get, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { ExternalMcpService } from '@gitroom/nestjs-libraries/database/prisma/external-mcp/external-mcp.service';

// The browser lands here after signing in at the other service. The state it carries
// (stored when the sign-in started) says which connection this is.
@ApiTags('External MCP')
@Controller('/external-mcp/oauth')
export class ExternalMcpOauthController {
  constructor(private _mcp: ExternalMcpService) {}
  @Get('/callback')
  async callback(@Query('code') code: string, @Query('state') state: string, @Query('error') error: string, @Res() res: Response) {
    const home = `${String(process.env.FRONTEND_URL || '').replace(/\/$/, '')}/#/connections`;
    if (error) return res.redirect(`${home}?error=${encodeURIComponent(String(error).slice(0, 120))}`);
    try {
      const id = await this._mcp.finishOauth(code, state);
      return res.redirect(`${home}?connected=${encodeURIComponent(id)}`);
    } catch (e: any) {
      return res.redirect(`${home}?error=${encodeURIComponent(String(e?.message || 'Sign-in failed').slice(0, 120))}`);
    }
  }
}
