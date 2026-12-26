import { card } from '@gitroom/nestjs-libraries/chat/ui/cards.widget';
import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { EmailOutreachService } from '@gitroom/nestjs-libraries/database/prisma/email-outreach/email-outreach.service';

const org = (ctx: any) => JSON.parse((ctx.requestContext as any).get('organization')).id as string;
const ann = (title: string, ro: boolean, destructive = false) => ({ annotations: { title, readOnlyHint: ro, destructiveHint: destructive, idempotentHint: ro, openWorldHint: !ro } });

@Injectable()
export class EmailStatusTool implements AgentToolInterface {
  name = 'emailStatus';
  constructor(private _email: EmailOutreachService) {}
  run() {
    return createTool({
      id: 'emailStatus',
      description: 'Check the email account of this workspace (is one connected, from which address, daily limit, how many were sent today), how many contacts there are, and the latest emails with how many were sent, failed or skipped. Read this before writing an email.',
      mcp: { annotations: ann('Email status', true).annotations, _meta: card('email') },
      inputSchema: z.object({}),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => {
        checkAuth(i, ctx);
        const [{ sender, ...rest }, messages] = await Promise.all([this._email.overview(org(ctx)), this._email.messages(org(ctx))]);
        return { output: { ...rest, sender: sender && { fromEmail: sender.fromEmail, otherFrom: sender.otherFrom, fromName: sender.fromName, dailyLimit: sender.dailyLimit, canSendNewsletters: !!sender.address, problem: sender.lastError }, latest: messages.slice(0, 15).map(({ body, ...m }) => ({ ...m, preview: body.slice(0, 160) })) } };
      },
    });
  }
}

@Injectable()
export class EmailContactsTool implements AgentToolInterface {
  name = 'emailContacts';
  constructor(private _email: EmailOutreachService) {}
  run() {
    return createTool({
      id: 'emailContacts',
      description: 'List the email contacts of this workspace, 50 per page, filtered by tag or search text, with their tags, where they signed up and whether they unsubscribed.',
      mcp: { annotations: ann('Email contacts', true).annotations },
      inputSchema: z.object({ search: z.string().optional(), tag: z.string().optional(), page: z.number().int().min(1).optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); return { output: await this._email.contacts(org(ctx), i) }; },
    });
  }
}

@Injectable()
export class EmailContactAddTool implements AgentToolInterface {
  name = 'emailContactAdd';
  constructor(private _email: EmailOutreachService) {}
  run() {
    return createTool({
      id: 'emailContactAdd',
      description: 'Add people to the email contacts. Only people who agreed to get email from this company: "source" must say truthfully where they did (for example "newsletter form on the website"). Never add addresses that were found, guessed, bought or scraped. People who unsubscribed stay unsubscribed.',
      mcp: { annotations: ann('Add email contacts', false).annotations },
      inputSchema: z.object({ people: z.array(z.object({ email: z.string(), name: z.string().optional() })).min(1).max(500), tags: z.array(z.string()).optional(), source: z.string().min(3) }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); return { output: await this._email.addContacts(org(ctx), i) }; },
    });
  }
}

@Injectable()
export class EmailSendTool implements AgentToolInterface {
  name = 'emailSend';
  constructor(private _email: EmailOutreachService) {}
  run() {
    return createTool({
      id: 'emailSend',
      description: 'Send or schedule an email from the workspace\'s own address. kind "newsletter" goes to the contacts (all, or those with one of the tags); the postal address and an unsubscribe link are added for you. kind "direct" goes to 1 to 20 named people in "to" who wrote to the company or are its customers; never use it for cold outreach. body is plain text: a blank line starts a new paragraph and links are made clickable. It cannot be taken back once sent. Emails above the daily limit go out on the following days.',
      mcp: { annotations: ann('Send email', false, true).annotations, _meta: card('email') },
      inputSchema: z.object({
        kind: z.enum(['newsletter', 'direct']),
        from: z.string().optional().describe('One of the addresses emailStatus lists; leave empty for the main one'),
        subject: z.string().min(1).max(200),
        body: z.string().min(1).max(100000),
        tags: z.array(z.string()).optional().describe('newsletter only: send to contacts with any of these tags'),
        to: z.array(z.string()).max(20).optional().describe('direct only'),
        sendAt: z.string().optional().describe('UTC time in ISO form; leave empty to send now'),
      }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); return { output: await this._email.send(org(ctx), i, 'agent') }; },
    });
  }
}
