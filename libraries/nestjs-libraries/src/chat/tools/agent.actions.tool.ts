import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { AgentActionService } from '@gitroom/nestjs-libraries/database/prisma/agent-actions/agent-action.service';

@Injectable()
export class AgentActionsTool implements AgentToolInterface {
  constructor(private _agentActions: AgentActionService) {}
  name = 'agentActionsTool';
  optionalOnSelfHosted = true;

  run() {
    return createTool({
      id: 'agentActionsTool',
      description: `Read the log of what agents did in this workspace: every tool call with its input, result, status, duration and what it touched, newest first.
Use it to see what happened before acting (for example "what did the last run change?"), to find a run's calls with runId, or to check recent errors with status "error".
Filter with tool, status (ok, error, held, blocked), agent, since and until (ISO dates). Results are paged: pass the returned nextCursor as cursor to get the next page.
Set summaryDays to get counts per status, tool and agent for that many days instead of the list.`,
      mcp: {
        annotations: {
          title: 'List Agent Actions',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      inputSchema: z.object({
        runId: z.string().optional(),
        tool: z.string().optional(),
        status: z.enum(['ok', 'error', 'held', 'blocked']).optional(),
        agent: z.string().optional(),
        since: z.string().optional().describe('ISO date, only actions after it'),
        until: z.string().optional().describe('ISO date, only actions before it'),
        limit: z.number().int().min(1).max(200).optional(),
        cursor: z.string().optional(),
        summaryDays: z.number().int().min(1).max(90).optional(),
      }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;
        if (inputData.summaryDays) {
          return { output: await this._agentActions.summary(organizationId, inputData.summaryDays) };
        }
        return { output: await this._agentActions.list(organizationId, inputData) };
      },
    });
  }
}
