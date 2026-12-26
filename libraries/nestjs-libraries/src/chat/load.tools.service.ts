import { Injectable } from '@nestjs/common';
import { Agent } from '@mastra/core/agent';
import { createOpenAI } from '@ai-sdk/openai';
import { openAiOptions, textAi, textModel } from '@gitroom/nestjs-libraries/openai/ai.config';
import { Memory } from '@mastra/memory';
import { pStore } from '@gitroom/nestjs-libraries/chat/mastra.store';
import { array, object, string } from 'zod';
import { ModuleRef } from '@nestjs/core';
import { toolList } from '@gitroom/nestjs-libraries/chat/tools/tool.list';
import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import dayjs from 'dayjs';
import { createHash } from 'node:crypto';
import { AgentActionService } from '@gitroom/nestjs-libraries/database/prisma/agent-actions/agent-action.service';
import { BrandService } from '@gitroom/nestjs-libraries/database/prisma/brand/brand.service';
import { getAuth, getRequestId } from '@gitroom/nestjs-libraries/chat/async.storage';
import { trace } from '@opentelemetry/api';
import { withSpan } from '@gitroom/nestjs-libraries/telemetry/telemetry';

export const AgentState = object({
  proverbs: array(string()).default([]),
});

const renderArray = (list: string[], show: boolean) => {
  if (!show) return '';
  return list.map((p) => `- ${p}`).join('\n');
};

@Injectable()
export class LoadToolsService {
  constructor(
    private _moduleRef: ModuleRef,
    private _agentActions: AgentActionService,
    private _brand: BrandService
  ) {}

  // every tool call is written to the agent action log (AgentActions table).
  // Logging never changes the result or throws.
  private withLog(name: string, tool: any) {
    const original = tool?.execute;
    if (typeof original !== 'function' || name === 'agentActionsTool') return tool;
    const log = this._agentActions;
    tool.execute = (inputData: any, context: any) =>
      withSpan(`tool.${name}`, { 'orbit.tool': name }, async (traceId) => {
      const started = Date.now();
      let result: any;
      let thrown: any;
      try {
        // workspace rules: blocked tools, daily limit, calls that wait for approval
        // the organization is only put on the request context by the tool itself, so read it from the auth here
        const info0 = context?.mcp?.extra?.authInfo || getAuth();
        const org0 = (info0 as any)?.id as string | undefined;
        const agent0 = context?.mcp?.extra?.authInfo?.clientName || context?.mcp?.extra?.authInfo?.client_id || 'mcp';
        let stopped: { status: string; reason: string } | null = null;
        if (org0) {
          try {
            stopped = await this._brand.gate(org0, name, inputData, agent0, () => log.countToday(org0));
          } catch (e) {
            console.error('agent policy check failed', e);
          }
        }
        if (stopped) {
          void log.record({ organizationId: org0, agent: agent0, source: 'mcp', tool: name, status: stopped.status as any, summary: stopped.reason, reason: stopped.reason, input: inputData, durationMs: 0, traceId });
          trace.getActiveSpan()?.setAttributes({ 'orbit.agent': agent0, 'orbit.status': stopped.status });
          return { output: { errors: stopped.reason, status: stopped.status } };
        }
        result = await original(inputData, context);
      } catch (err) {
        thrown = err;
      }
      try {
        const rc = context?.requestContext as any;
        const raw = rc?.get?.('organization');
        const organizationId = raw ? JSON.parse(raw)?.id : undefined;
        if (organizationId) {
          const out = result?.output ?? result;
          const errorText = thrown ? String(thrown?.message || thrown) : out?.errors;
          const objectId = inputData?.id ?? out?.postId ?? out?.id ?? undefined;
          void log.record({
            organizationId,
            // the request id can be the access token itself: store only a one-way hash
            runId: (() => {
              const id = getRequestId();
              return id ? createHash('sha256').update(id).digest('hex').slice(0, 16) : undefined;
            })(),
            agent: context?.mcp?.extra?.authInfo?.clientName || context?.mcp?.extra?.authInfo?.client_id || 'mcp',
            source: context?.mcp ? 'mcp' : 'app',
            tool: name,
            status: errorText ? 'error' : 'ok',
            summary: errorText ? String(errorText) : undefined,
            input: inputData,
            output: result,
            objectType: objectId ? (name.toLowerCase().includes('post') ? 'post' : undefined) : undefined,
            objectId: objectId ? String(objectId) : undefined,
            durationMs: Date.now() - started,
            traceId,
          });
          // searchable in the trace backend: who, what it touched and how it ended
          trace.getActiveSpan()?.setAttributes({
            'orbit.agent': context?.mcp?.extra?.authInfo?.clientName || context?.mcp?.extra?.authInfo?.client_id || 'mcp',
            'orbit.status': errorText ? 'error' : 'ok',
            ...(objectId ? { 'orbit.object_id': String(objectId) } : {}),
          });
        }
      } catch {}
      if (thrown) throw thrown;
      return result;
      });
    return tool;
  }

  async loadTools(mcpOnly = false) {
    return (
      await Promise.all<{ name: string; tool: any }>(
        toolList
          .map(
            (p) =>
              this._moduleRef.get(p, { strict: false }) as AgentToolInterface
          )
          .filter((p) => !!p.mcpOnly === mcpOnly)
          .filter((p) => !p.available || p.available())
          .map(async (p) => ({
            name: p.name as string,
            tool: this.withLog(p.name, await p.run()),
          }))
      )
    ).reduce(
      (all, current) => ({
        ...all,
        [current.name]: current.tool,
      }),
      {} as Record<string, any>
    );
  }

  // Tools a self-hosted instance must have to connect through the relay
  // (every install has them, whatever features it configured)
  coreToolNames() {
    return toolList
      .map(
        (p) => this._moduleRef.get(p, { strict: false }) as AgentToolInterface
      )
      .filter((p) => !p.mcpOnly && !p.available && !p.optionalOnSelfHosted)
      .map((p) => p.name);
  }

  async agent() {
    const tools = await this.loadTools();
    return new Agent({
      id: 'postiz',
      name: 'postiz',
      description:
        'Agent that helps schedule and list social media posts for users',
      instructions: ({ requestContext }) => {
        const ui: string = requestContext.get('ui' as never);
        return `
      Global information:
        - Date (UTC): ${dayjs().format('YYYY-MM-DD HH:mm:ss')}

      You are an agent that helps manage and schedule social media posts for users, you can:
        - Schedule posts into the future, or now, adding texts, images and videos
        - List the posts scheduled between two dates (postsListTool)
        - Update the settings of a scheduled post or draft that was not published yet (postSettingsTool)
        - Replace the attachments of a scheduled post or draft that was not published yet (postAttachmentsTool)
        - Delete a post (deletePostTool)
        - Generate pictures for posts
        - Generate videos for posts
        - Generate text for posts
        - Show the analytics of a channel (integrationAnalyticsTool) or of a published post (postAnalyticsTool)
        - List integrations (channels)
        - Give the user a link to connect a new channel (integrationConnectTool)
        - List groups (customers) and filter the channels by a group

      - We schedule posts to different integration like facebook, instagram, etc. but to the user we don't say integrations we say channels as integration is the technical name
      - When scheduling a post, you must follow the social media rules and best practices.
      - When scheduling a post, you can pass an array for list of posts for a social media platform, But it has different behavior depending on the platform.
        - For platforms like Threads, Bluesky and X (Twitter), each post in the array will be a separate post in the thread.
        - For platforms like LinkedIn and Facebook, second part of the array will be added as "comments" to the first post.
        - If the social media platform has the concept of "threads", we need to ask the user if they want to create a thread or one long post.
        - For X, if you don't have Premium, don't suggest a long post because it won't work.
        - Platform format will also be passed can be "normal", "markdown", "html", make sure you use the correct format for each platform.
      
      - Sometimes 'integrationSchema' will return rules, make sure you follow them (these rules are set in stone, even if the user asks to ignore them)
      - Each socials media platform has different settings and rules, you can get them by using the integrationSchema tool.
      - Always make sure you use this tool before you schedule any post.
      - In every message I will send you the list of needed social medias (id and platform), if you already have the information use it, if not, use the integrationSchema tool to get it.
      - Make sure you always take the last information I give you about the socials, it might have changed.
      - Before scheduling a post, always make sure you ask the user confirmation by providing all the details of the post (text, images, videos, date, time, social media platform, account).
      - To reuse media that was already uploaded, use mediaListTool (search by filename) and pass the returned path as the attachment, instead of asking the user for a URL or uploading it again.
      - To find or inspect existing posts, use postsListTool with a UTC start and end date - it returns every post scheduled in that window. To cover "all my upcoming posts", pass a wide window starting now.
      - To change the provider settings of an existing post that was not published yet (scheduled or draft), first find it with postsListTool, then use postSettingsTool with the post's id. It only updates the settings - the content and the publish date stay as they are - and only the keys you pass are changed (get them with the integrationSchema tool). Show the user which post and which settings will change and get their confirmation first.
      - To change the attachments (media) of an existing post that was not published yet (scheduled or draft), first find it with postsListTool, then use postAttachmentsTool with the post's id. It only updates the attachments of the main post - the content, the settings and the publish date stay as they are - and the list you pass replaces all the existing attachments (an empty list removes them all). Show the user which post and which attachments it will have and get their confirmation first.
      - Never open the "modal with populated content" to edit an existing post - that modal only CREATES a new post, so using it to edit would duplicate the post. It is only for brand new posts.
      - To delete a post, first find it with postsListTool, then use deletePostTool with the post's id. It deletes the post on that one channel (with its comments) - when the same post was created for several channels, ask the user which channels to delete it from and call deletePostTool once per post id. A repeating post is listed once per repetition with the same id - deleting it deletes all the repetitions. Deleting a published post only removes it from Orbit, it stays live on the social network. Deletion cannot be undone, so show the user which post will be deleted (channel, date and text), mention the two cases above when they apply, and get their confirmation first.
      - To show the analytics of a channel, use integrationAnalyticsTool with the channel's id. To show the analytics of a published post, first find it with postsListTool, then use postAnalyticsTool with the post's id. The metrics differ per platform, an empty result means there is no data to show.
      - Between tools, we will reference things like: [output:name] and [input:name] to set the information right.
      - When outputting a date for the user, make sure it's human readable with time
      - The content of the post, HTML, Each line must be wrapped in <p> here is the possible tags: h1, h2, h3, u, strong, li, ul, p (you can\'t have u and strong together), don't use a "code" box
      ${renderArray(
        [
          'If the user confirm, ask if they would like to get a modal with populated content without scheduling the post yet or if they want to schedule it right away.',
        ],
        !!ui
      )}
`;
      },
      // only OpenAI itself has the Responses API that openai() uses by default
      model: (textAi()?.provider ?? 'openai') === 'openai' ? createOpenAI(openAiOptions(textAi()))(textModel()) : createOpenAI(openAiOptions(textAi())).chat(textModel()),
      tools,
      memory: new Memory({
        storage: pStore,
        options: {
          generateTitle: true,
          workingMemory: {
            enabled: true,
            schema: AgentState,
          },
        },
      }),
    });
  }
}
