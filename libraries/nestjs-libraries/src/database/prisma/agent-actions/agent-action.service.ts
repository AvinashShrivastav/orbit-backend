import { Injectable, Logger } from '@nestjs/common';
import {
  AgentActionInput,
  AgentActionQuery,
  AgentActionRepository,
} from '@gitroom/nestjs-libraries/database/prisma/agent-actions/agent-action.repository';

const SECRET_KEY = /token|secret|password|authorization|api[-_]?key|cookie/i;
const MAX_STRING = 2000;
const MAX_JSON = 8000;

// keep the log useful but never store credentials or huge payloads
export const redact = (value: any, depth = 0): any => {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > MAX_STRING ? value.slice(0, MAX_STRING) + '...' : value;
  }
  if (typeof value !== 'object') return value;
  if (depth > 6) return '[deep]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) ? '[hidden]' : redact(v, depth + 1)])
  );
};

const bounded = (value: any) => {
  const clean = redact(value);
  if (clean === undefined) return undefined;
  try {
    const text = JSON.stringify(clean);
    return text && text.length > MAX_JSON ? { truncated: true, preview: text.slice(0, MAX_JSON) } : clean;
  } catch {
    return { unserializable: true };
  }
};

@Injectable()
export class AgentActionService {
  private readonly _logger = new Logger(AgentActionService.name);

  constructor(private _repo: AgentActionRepository) {}

  // never throws: logging must not break a tool call
  async record(action: AgentActionInput) {
    try {
      await this._repo.create({
        ...action,
        input: bounded(action.input),
        output: bounded(action.output),
        summary: action.summary?.slice(0, 500),
        reason: action.reason?.slice(0, 500),
      });
    } catch (err) {
      this._logger.warn(`Could not record agent action ${action.tool}: ${(err as Error).message}`);
    }
  }

  list(organizationId: string, q: Partial<AgentActionQuery> & { since?: string; until?: string }) {
    return this._repo.list(organizationId, {
      runId: q.runId,
      tool: q.tool,
      status: q.status,
      agent: q.agent,
      from: q.from ?? (q.since ? new Date(q.since) : undefined),
      to: q.to ?? (q.until ? new Date(q.until) : undefined),
      limit: Math.min(Math.max(Number(q.limit) || 50, 1), 200),
      cursor: q.cursor,
    });
  }

  countToday(organizationId: string) {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    return this._repo.countSince(organizationId, d);
  }

  summary(organizationId: string, days = 7) {
    return this._repo.summary(organizationId, new Date(Date.now() - days * 86400000));
  }
}
