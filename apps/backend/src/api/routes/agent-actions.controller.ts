import { Controller, Get, Query } from '@nestjs/common';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { AgentActionService } from '@gitroom/nestjs-libraries/database/prisma/agent-actions/agent-action.service';

@ApiTags('Agent actions')
@Controller('/agent-actions')
export class AgentActionsController {
  constructor(private _agentActions: AgentActionService) {}

  @Get('/')
  list(
    @GetOrgFromRequest() org: Organization,
    @Query() query: Record<string, string>
  ) {
    return this._agentActions.list(org.id, {
      runId: query.runId,
      tool: query.tool,
      status: query.status,
      agent: query.agent,
      since: query.since,
      until: query.until,
      limit: Number(query.limit),
      cursor: query.cursor,
    });
  }

  @Get('/summary')
  summary(
    @GetOrgFromRequest() org: Organization,
    @Query('days') days?: string
  ) {
    return this._agentActions.summary(org.id, Number(days) || 7);
  }
}
