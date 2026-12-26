import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaTransaction } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';

/* What an organisation wrote, uploaded and collected. Children come before what they point at. */
const TABLES = [
  'automationRun', 'automation', 'comments', 'errors', 'plugs', 'autoPost', 'sets', 'signatures', 'thirdParty',
  'notifications', 'gitHub', 'agentActions', 'agentPolicies', 'approvalRequests', 'personas', 'brandDocuments', 'brandRules', 'brandTodos',
  'inboxItems', 'postMetrics', 'postNotes', 'accountSnapshots', 'ideaItems', 'postTemplates', 'savedReplies',
  'queueSlots', 'channelGroups', 'hashtagGroups', 'feedItems', 'feedSources', 'feedCollections', 'externalMcpServer',
  'emailDeliveries', 'emailMessages', 'emailContacts', 'emailSender', 'oAuthAuthorization',
] as const;

/* the agent framework's own tables */
const AGENT_TABLES = Prisma.dmmf.datamodel.models.filter((m) => m.name.startsWith('mastra_') && m.fields.some((f) => f.name === 'organizationId')).map((m) => m.name);

@Injectable()
export class EraseService {
  private readonly _logger = new Logger(EraseService.name);
  private _storage = UploadFactory.createStorage();
  constructor(private _transaction: PrismaTransaction) {}

  /* Our own welcome and waitlist emails keep the address they went to. */
  async eraseTeamEmails(email: string) {
    const organizationId = process.env.TEAM_EMAIL_ORG;
    if (!organizationId || !email) return;
    await this._transaction.model.$transaction(async (tx: any) => {
      const sent = await tx.emailDeliveries.findMany({ where: { organizationId, email: email.toLowerCase() }, select: { id: true, messageId: true } });
      const ours = new Set((await tx.emailMessages.findMany({ where: { id: { in: sent.map((d: any) => d.messageId) }, kind: 'team' }, select: { id: true } })).map((m: any) => m.id));
      await tx.emailDeliveries.deleteMany({ where: { id: { in: sent.filter((d: any) => ours.has(d.messageId)).map((d: any) => d.id) } } });
    });
  }

  /* Empties an organisation for good. Posts, media and channels keep a blank row, because other tables point at them. */
  async eraseOrganization(organizationId: string) {
    const files = await this._transaction.model.$transaction(async (tx: any) => {
      const where = { organizationId };
      const media = await tx.media.findMany({ where, select: { path: true, thumbnail: true } });

      const hooks = (await tx.webhooks.findMany({ where, select: { id: true } })).map((h: any) => h.id);
      await tx.webhookDeliveries.deleteMany({ where: { webhookId: { in: hooks } } });
      await tx.integrationsWebhooks.deleteMany({ where: { webhookId: { in: hooks } } });
      await tx.webhooks.deleteMany({ where });
      await tx.clippingClip.deleteMany({ where: { clipping: where } });
      await tx.clipping.deleteMany({ where });
      await tx.tagsPosts.deleteMany({ where: { tag: { orgId: organizationId } } });
      await tx.tags.deleteMany({ where: { orgId: organizationId } });
      // replies point at their parent
      await tx.comments.updateMany({ where, data: { parentId: null } });
      for (const table of [...TABLES, ...AGENT_TABLES]) await tx[table].deleteMany({ where });

      const threads = (await tx.mastra_threads.findMany({ where: { resourceId: organizationId }, select: { id: true } })).map((t: any) => t.id);
      await tx.mastra_messages.deleteMany({ where: { OR: [{ resourceId: organizationId }, { thread_id: { in: threads } }] } });
      await tx.mastra_threads.deleteMany({ where: { id: { in: threads } } });
      await tx.mastra_resources.deleteMany({ where: { id: organizationId } });

      const now = new Date();
      await tx.post.updateMany({ where, data: { content: '', title: null, description: null, settings: null, image: null, error: null, releaseURL: null, releaseId: null, deletedAt: now } });
      await tx.media.updateMany({ where, data: { name: 'deleted', originalName: null, path: '', thumbnail: null, alt: null, processingError: null, deletedAt: now } });
      await tx.integration.updateMany({ where, data: { name: 'deleted', customName: null, profile: null, picture: null, token: '', refreshToken: null, customInstanceDetails: null, additionalSettings: '[]', postingTimes: '[]', scopes: null, customerId: null, deletedAt: now } });
      await tx.customer.deleteMany({ where: { orgId: organizationId } });
      await tx.organization.update({ where: { id: organizationId }, data: { name: 'deleted', description: null, apiKey: null } });
      return media.flatMap((m: any) => [m.path, m.thumbnail]).filter(Boolean) as string[];
    }, { timeout: 120000, maxWait: 20000 });

    let kept = 0;
    for (const file of new Set(files)) await this._storage.removeFile(file).catch((e) => { if (e?.code !== 'ENOENT') kept++; });
    if (kept) this._logger.error(`Organization ${organizationId} erased, but ${kept} uploaded files could not be removed`);
  }
}
