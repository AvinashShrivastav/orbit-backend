import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { ExternalMcpService } from '@gitroom/nestjs-libraries/database/prisma/external-mcp/external-mcp.service';

@ApiTags('External MCP')
@Controller('/external-mcp')
export class ExternalMcpController {
  constructor(private _mcp: ExternalMcpService) {}
  @Get('/') list(@GetOrgFromRequest() o: Organization) { return this._mcp.list(o.id); }
  @Get('/redirect') redirect() { return { redirectUrl: this._mcp.redirectUrl() }; }
  @Post('/') add(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._mcp.add(o.id, b || {}); }
  @Post('/:id/refresh') refresh(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._mcp.refresh(o.id, id); }
  @Post('/:id/oauth') oauth(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._mcp.startOauth(o.id, id); }
  @Post('/:id/enabled') enabled(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._mcp.setEnabled(o.id, id, !!b?.enabled); }
  @Delete('/:id') remove(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._mcp.remove(o.id, id); }
}
