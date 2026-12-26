import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';

export interface AgentActionInput {
  organizationId: string;
  runId?: string;
  agent: string;
  source?: string;
  tool: string;
  status: 'ok' | 'error' | 'held' | 'blocked';
  summary?: string;
  reason?: string;
  input?: any;
  output?: any;
  objectType?: string;
  objectId?: string;
  durationMs: number;
  traceId?: string;
}

export interface AgentActionQuery {
  runId?: string;
  tool?: string;
  status?: string;
  agent?: string;
  from?: Date;
  to?: Date;
  limit: number;
  cursor?: string;
}

@Injectable()
export class AgentActionRepository {
  constructor(private _actions: PrismaRepository<'agentActions'>) {}

  create(data: AgentActionInput) {
    return this._actions.model.agentActions.create({ data });
  }

  async list(organizationId: string, q: AgentActionQuery) {
    const rows = await this._actions.model.agentActions.findMany({
      where: {
        organizationId,
        ...(q.runId ? { runId: q.runId } : {}),
        ...(q.tool ? { tool: q.tool } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.agent ? { agent: q.agent } : {}),
        ...(q.from || q.to
          ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > q.limit;
    const items = hasMore ? rows.slice(0, q.limit) : rows;
    return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
  }

  countSince(organizationId: string, since: Date) {
    return this._actions.model.agentActions.count({ where: { organizationId, createdAt: { gte: since }, status: { in: ['ok', 'error'] } } });
  }

  // counts per status and per tool since a date, for Home and Analytics
  async summary(organizationId: string, since: Date) {
    const [byStatus, byTool, byAgent] = await Promise.all([
      this._actions.model.agentActions.groupBy({
        by: ['status'],
        where: { organizationId, createdAt: { gte: since } },
        _count: { _all: true },
      }),
      this._actions.model.agentActions.groupBy({
        by: ['tool'],
        where: { organizationId, createdAt: { gte: since } },
        _count: { _all: true },
        orderBy: { _count: { tool: 'desc' } },
        take: 10,
      }),
      this._actions.model.agentActions.groupBy({
        by: ['agent'],
        where: { organizationId, createdAt: { gte: since } },
        _count: { _all: true },
      }),
    ]);
    return {
      byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])),
      byTool: byTool.map((r) => ({ tool: r.tool, count: r._count._all })),
      byAgent: byAgent.map((r) => ({ agent: r.agent, count: r._count._all })),
    };
  }
}
