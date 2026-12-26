import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { PersonaService } from '@gitroom/nestjs-libraries/database/prisma/personas/persona.service';

const orgId = (context: any) =>
  JSON.parse((context?.requestContext as any)?.get('organization') as string).id;

@Injectable()
export class PersonasListTool implements AgentToolInterface {
  constructor(private _personas: PersonaService) {}
  name = 'personasList';
  optionalOnSelfHosted = true;
  run() {
    return createTool({
      id: 'personasList',
      description: `List the personas (people or company voices) a post can be made in, each with its voice description and the connected accounts linked to it.
Use it before drafting: pick the persona, write in its voice, then schedule the post to that persona's accounts (the account ids come from "accounts[].id", usable with integrationSchedulePostTool).
A persona can own several accounts on the same or different platforms.`,
      mcp: { annotations: { title: 'List Personas', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
      inputSchema: z.object({}),
      outputSchema: z.object({ output: z.any() }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        return { output: await this._personas.list(orgId(context)) };
      },
    });
  }
}

@Injectable()
export class PersonaSaveTool implements AgentToolInterface {
  constructor(private _personas: PersonaService) {}
  name = 'personaSave';
  optionalOnSelfHosted = true;
  run() {
    return createTool({
      id: 'personaSave',
      description: `Create a persona, or update one when "id" is given. Fields: name, role (short label), voice (how it writes). Returns the persona. To attach accounts use personaLinkAccounts.`,
      mcp: { annotations: { title: 'Save Persona', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
      inputSchema: z.object({
        id: z.string().optional(),
        name: z.string().optional(),
        role: z.string().optional(),
        voice: z.string().optional(),
      }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const org = orgId(context);
        const { id, ...data } = inputData;
        if (id) {
          const p = await this._personas.update(org, id, data);
          return { output: p ?? { errors: 'Persona not found' } };
        }
        if (!data.name) return { output: { errors: 'A new persona needs a name' } };
        return { output: await this._personas.create(org, data as any) };
      },
    });
  }
}

@Injectable()
export class PersonaLinkAccountsTool implements AgentToolInterface {
  constructor(private _personas: PersonaService) {}
  name = 'personaLinkAccounts';
  optionalOnSelfHosted = true;
  run() {
    return createTool({
      id: 'personaLinkAccounts',
      description: `Link connected accounts to a persona, or unlink them (action "unlink"). Account ids come from integrationList. A persona can hold many accounts, on the same or different platforms. Returns the persona with its accounts.`,
      mcp: { annotations: { title: 'Link Accounts to Persona', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
      inputSchema: z.object({
        personaId: z.string(),
        integrationIds: z.array(z.string()).min(1),
        action: z.enum(['link', 'unlink']).optional(),
      }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const org = orgId(context);
        const p =
          inputData.action === 'unlink'
            ? await this._personas.unlink(org, inputData.personaId, inputData.integrationIds)
            : await this._personas.link(org, inputData.personaId, inputData.integrationIds);
        return { output: p ?? { errors: 'Persona not found' } };
      },
    });
  }
}
