import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';

export interface PersonaInput {
  name?: string;
  role?: string | null;
  voice?: string | null;
  picture?: string | null;
}

const withAccounts = {
  integrations: {
    include: {
      integration: {
        select: {
          id: true,
          name: true,
          customName: true,
          picture: true,
          providerIdentifier: true,
          disabled: true,
          refreshNeeded: true,
        },
      },
    },
  },
} as const;

@Injectable()
export class PersonaRepository {
  constructor(
    private _personas: PrismaRepository<'personas'>,
    private _links: PrismaRepository<'personaIntegrations'>,
    private _integrations: PrismaRepository<'integration'>
  ) {}

  list(organizationId: string) {
    return this._personas.model.personas.findMany({
      where: { organizationId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      include: withAccounts,
    });
  }

  get(organizationId: string, id: string) {
    return this._personas.model.personas.findFirst({
      where: { id, organizationId, deletedAt: null },
      include: withAccounts,
    });
  }

  create(organizationId: string, data: PersonaInput & { name: string }) {
    return this._personas.model.personas.create({
      data: { organizationId, ...data },
      include: withAccounts,
    });
  }

  async update(organizationId: string, id: string, data: PersonaInput) {
    const found = await this.get(organizationId, id);
    if (!found) return null;
    return this._personas.model.personas.update({
      where: { id },
      data,
      include: withAccounts,
    });
  }

  async remove(organizationId: string, id: string) {
    const found = await this.get(organizationId, id);
    if (!found) return false;
    await this._personas.model.personas.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    return true;
  }

  // only accounts of this organization can be linked
  async link(organizationId: string, personaId: string, integrationIds: string[]) {
    const persona = await this.get(organizationId, personaId);
    if (!persona) return null;
    const own = await this._integrations.model.integration.findMany({
      where: { id: { in: integrationIds }, organizationId, deletedAt: null },
      select: { id: true },
    });
    await this._links.model.personaIntegrations.createMany({
      data: own.map((i) => ({ personaId, integrationId: i.id })),
      skipDuplicates: true,
    });
    return this.get(organizationId, personaId);
  }

  async unlink(organizationId: string, personaId: string, integrationIds: string[]) {
    const persona = await this.get(organizationId, personaId);
    if (!persona) return null;
    await this._links.model.personaIntegrations.deleteMany({
      where: { personaId, integrationId: { in: integrationIds } },
    });
    return this.get(organizationId, personaId);
  }
}
