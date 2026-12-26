import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { PersonaService } from '@gitroom/nestjs-libraries/database/prisma/personas/persona.service';

@ApiTags('Personas')
@Controller('/personas')
export class PersonasController {
  constructor(private _personas: PersonaService) {}

  @Get('/')
  list(@GetOrgFromRequest() org: Organization) {
    return this._personas.list(org.id);
  }

  @Post('/')
  create(
    @GetOrgFromRequest() org: Organization,
    @Body() body: { name: string; role?: string; voice?: string; picture?: string }
  ) {
    return this._personas.create(org.id, body);
  }

  @Put('/:id')
  async update(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: { name?: string; role?: string; voice?: string; picture?: string }
  ) {
    const p = await this._personas.update(org.id, id, body);
    if (!p) throw new NotFoundException('Persona not found');
    return p;
  }

  @Delete('/:id')
  async remove(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    if (!(await this._personas.remove(org.id, id))) throw new NotFoundException('Persona not found');
    return { deleted: true };
  }

  @Post('/:id/accounts')
  async link(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: { integrationIds: string[] }
  ) {
    const p = await this._personas.link(org.id, id, body.integrationIds || []);
    if (!p) throw new NotFoundException('Persona not found');
    return p;
  }

  @Delete('/:id/accounts')
  async unlink(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: { integrationIds: string[] }
  ) {
    const p = await this._personas.unlink(org.id, id, body.integrationIds || []);
    if (!p) throw new NotFoundException('Persona not found');
    return p;
  }
}
