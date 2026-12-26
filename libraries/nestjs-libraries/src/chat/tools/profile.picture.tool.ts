import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { CAN_CHANGE_PICTURE, ProfilePictureService } from '@gitroom/nestjs-libraries/integrations/profile.picture.service';

@Injectable()
export class ProfilePictureChangeTool implements AgentToolInterface {
  name = 'profilePictureChange';
  constructor(private _pictures: ProfilePictureService) {}
  run() {
    return createTool({
      id: 'profilePictureChange',
      description: `Change the public profile picture of a connected account, on the platform itself. id is the channel id from integrationList, mediaId an image from the media library (make one with generateImageTool or add one with uploadFromUrlTool). It is cropped to a square. Works on: ${CAN_CHANGE_PICTURE.join(', ')}. Other platforms do not let apps do this. Only do it when the person asked for a new picture, or approved one.`,
      mcp: { annotations: { title: 'Change profile picture', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } },
      inputSchema: z.object({ id: z.string(), mediaId: z.string() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => {
        checkAuth(i, ctx);
        const org = JSON.parse((ctx.requestContext as any).get('organization')).id as string;
        return { output: await this._pictures.change(org, i.id, i.mediaId) };
      },
    });
  }
}
