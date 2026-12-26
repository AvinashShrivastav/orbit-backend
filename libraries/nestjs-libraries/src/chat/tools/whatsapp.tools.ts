import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { WhatsappService } from '@gitroom/nestjs-libraries/database/prisma/whatsapp/whatsapp.service';

const org = (ctx: any) => JSON.parse((ctx.requestContext as any).get('organization')).id as string;
const ann = (title: string, ro: boolean, destructive = false) => ({ annotations: { title, readOnlyHint: ro, destructiveHint: destructive, idempotentHint: ro, openWorldHint: !ro } });

@Injectable()
export class WhatsappTemplatesListTool implements AgentToolInterface {
  name = 'whatsappTemplates';
  constructor(private _whatsapp: WhatsappService) {}
  run() {
    return createTool({
      id: 'whatsappTemplates',
      description: 'List the WhatsApp Business accounts that are connected (id, number) and, when "account" is given, the message templates of that account with their review status (APPROVED, PENDING, REJECTED), language and how many {{n}} variables the body has. Only APPROVED templates can be sent to someone who has not written in the last 24 hours.',
      mcp: { annotations: ann('WhatsApp templates', true).annotations },
      inputSchema: z.object({ account: z.string().optional().describe('The account id from the list; leave empty to list the accounts') }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => {
        checkAuth(i, ctx);
        if (!i.account) return { output: { accounts: (await this._whatsapp.accounts(org(ctx))).map((a) => ({ id: a.id, name: a.name, number: a.number })) } };
        return { output: { templates: await this._whatsapp.templates(org(ctx), i.account) } };
      },
    });
  }
}

@Injectable()
export class WhatsappTemplateCreateTool implements AgentToolInterface {
  name = 'whatsappTemplateCreate';
  constructor(private _whatsapp: WhatsappService) {}
  run() {
    return createTool({
      id: 'whatsappTemplateCreate',
      description: 'Submit a new WhatsApp message template to Meta for review. It becomes usable only when its status turns APPROVED (usually minutes to a day). name: lowercase letters, numbers and underscores. category: MARKETING, UTILITY or AUTHENTICATION. body may contain {{1}}, {{2}} variables, and then "examples" must hold one sample value per variable. Up to 3 buttons: a "url" makes a link button, without it a quick reply. Show the user the text and category before submitting.',
      mcp: { annotations: ann('Create WhatsApp template', false).annotations },
      inputSchema: z.object({
        account: z.string(),
        name: z.string(),
        category: z.enum(['MARKETING', 'UTILITY', 'AUTHENTICATION']),
        language: z.string().default('en_US'),
        body: z.string().max(1024),
        header: z.string().max(60).optional(),
        footer: z.string().max(60).optional(),
        examples: z.array(z.string()).optional(),
        buttons: z.array(z.object({ text: z.string().max(25), url: z.string().url().optional() })).max(3).optional(),
      }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => {
        checkAuth(i, ctx);
        const { account, ...rest } = i;
        return { output: await this._whatsapp.createTemplate(org(ctx), account, rest) };
      },
    });
  }
}

@Injectable()
export class WhatsappSendTool implements AgentToolInterface {
  name = 'whatsappSend';
  constructor(private _whatsapp: WhatsappService) {}
  run() {
    return createTool({
      id: 'whatsappSend',
      description: 'Send a WhatsApp message right now from a connected business number, to up to 100 numbers. mode "template" sends an APPROVED template (works any time; pass variables for {{1}}, {{2}}...), mode "text" sends free text and only works for people who wrote to the business in the last 24 hours. This message goes to real people in the business\'s name, so get the user\'s confirmation of the text and the numbers first and follow the brand rules (brandRules). To send later, schedule a post with integrationSchedulePostTool on the WhatsApp account instead (its settings are mode, recipients, templateName, language, variables).',
      mcp: { annotations: ann('Send WhatsApp message', false, true).annotations },
      inputSchema: z.object({
        account: z.string(),
        mode: z.enum(['template', 'text']),
        to: z.string().describe('Phone numbers in international form, separated by commas'),
        templateName: z.string().optional(),
        language: z.string().optional(),
        variables: z.string().optional().describe('Values for {{1}}, {{2}}..., comma separated'),
        text: z.string().max(4096).optional(),
        mediaUrl: z.string().url().optional(),
        mediaType: z.enum(['image', 'video', 'document']).optional(),
      }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => {
        checkAuth(i, ctx);
        const { account, ...rest } = i;
        return { output: await this._whatsapp.sendNow(org(ctx), account, rest) };
      },
    });
  }
}
