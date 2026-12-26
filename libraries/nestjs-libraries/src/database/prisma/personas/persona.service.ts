import { Injectable } from '@nestjs/common';
import {
  PersonaInput,
  PersonaRepository,
} from '@gitroom/nestjs-libraries/database/prisma/personas/persona.repository';

// shape handed to the API and to agents
const shape = (p: any) => ({
  id: p.id,
  name: p.name,
  role: p.role,
  voice: p.voice,
  picture: p.picture,
  accounts: (p.integrations || []).map((l: any) => ({
    id: l.integration.id,
    name: l.integration.customName || l.integration.name,
    picture: l.integration.picture,
    platform: l.integration.providerIdentifier,
    disabled: l.integration.disabled,
    needsReconnect: l.integration.refreshNeeded,
  })),
});

@Injectable()
export class PersonaService {
  constructor(private _repo: PersonaRepository) {}

  async list(orgId: string) {
    return (await this._repo.list(orgId)).map(shape);
  }

  async get(orgId: string, id: string) {
    const p = await this._repo.get(orgId, id);
    return p ? shape(p) : null;
  }

  async create(orgId: string, data: PersonaInput & { name: string }) {
    return shape(await this._repo.create(orgId, data));
  }

  async update(orgId: string, id: string, data: PersonaInput) {
    const p = await this._repo.update(orgId, id, data);
    return p ? shape(p) : null;
  }

  remove(orgId: string, id: string) {
    return this._repo.remove(orgId, id);
  }

  async link(orgId: string, id: string, integrationIds: string[]) {
    const p = await this._repo.link(orgId, id, integrationIds);
    return p ? shape(p) : null;
  }

  async unlink(orgId: string, id: string, integrationIds: string[]) {
    const p = await this._repo.unlink(orgId, id, integrationIds);
    return p ? shape(p) : null;
  }
}
