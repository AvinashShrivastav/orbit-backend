import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put, Query } from '@nestjs/common';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { BrandService } from '@gitroom/nestjs-libraries/database/prisma/brand/brand.service';

@ApiTags('Brand')
@Controller('/brand')
export class BrandController {
  constructor(private _brand: BrandService) {}

  @Get('/documents') docs(@GetOrgFromRequest() o: Organization) { return this._brand.docs(o.id); }
  @Post('/documents') addDoc(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._brand.saveDoc(o.id, b); }
  @Put('/documents/:id') putDoc(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._brand.saveDoc(o.id, { ...b, id }); }
  @Delete('/documents/:id') delDoc(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._brand.removeDoc(o.id, id); }
  @Get('/search') search(@GetOrgFromRequest() o: Organization, @Query('q') q = '') { return this._brand.search(o.id, q); }

  @Get('/rules') rules(@GetOrgFromRequest() o: Organization, @Query('platform') platform?: string) { return this._brand.rules(o.id, platform); }
  @Post('/rules') addRule(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._brand.saveRule(o.id, b); }
  @Put('/rules/:id') putRule(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._brand.saveRule(o.id, { ...b, id }); }
  @Delete('/rules/:id') delRule(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._brand.removeRule(o.id, id); }

  @Get('/todos') todos(@GetOrgFromRequest() o: Organization) { return this._brand.todos(o.id); }
  @Post('/todos') addTodo(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._brand.saveTodo(o.id, b); }
  @Put('/todos/:id') putTodo(@GetOrgFromRequest() o: Organization, @Param('id') id: string, @Body() b: any) { return this._brand.saveTodo(o.id, { ...b, id }); }
  @Delete('/todos/:id') delTodo(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { return this._brand.removeTodo(o.id, id); }
}

@ApiTags('Agent access')
@Controller('/agent-access')
export class AgentAccessController {
  constructor(private _brand: BrandService) {}

  @Get('/policy') policy(@GetOrgFromRequest() o: Organization) { return this._brand.policy(o.id); }
  @Put('/policy') save(@GetOrgFromRequest() o: Organization, @Body() b: any) { return this._brand.savePolicy(o.id, b); }
  @Get('/approvals') list(@GetOrgFromRequest() o: Organization, @Query('status') s?: string) { return this._brand.approvals(o.id, s); }
  @Post('/approvals/:id/approve') async approve(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { if (!(await this._brand.decide(o.id, id, true))) throw new NotFoundException('Nothing pending with that id'); return { ok: true }; }
  @Post('/approvals/:id/reject') async reject(@GetOrgFromRequest() o: Organization, @Param('id') id: string) { if (!(await this._brand.decide(o.id, id, false))) throw new NotFoundException('Nothing pending with that id'); return { ok: true }; }
}
