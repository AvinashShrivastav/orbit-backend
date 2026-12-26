import { ProfilePictureChangeTool } from '@gitroom/nestjs-libraries/chat/tools/profile.picture.tool';
import { EmailStatusTool, EmailContactsTool, EmailContactAddTool, EmailSendTool } from '@gitroom/nestjs-libraries/chat/tools/email.tools';
import { IntegrationValidationTool } from '@gitroom/nestjs-libraries/chat/tools/integration.validation.tool';
import { IntegrationTriggerTool } from '@gitroom/nestjs-libraries/chat/tools/integration.trigger.tool';
import { IntegrationSchedulePostTool } from './integration.schedule.post';
import { GenerateVideoOptionsTool } from '@gitroom/nestjs-libraries/chat/tools/generate.video.options.tool';
import { VideoFunctionTool } from '@gitroom/nestjs-libraries/chat/tools/video.function.tool';
import { GenerateVideoTool } from '@gitroom/nestjs-libraries/chat/tools/generate.video.tool';
import { VideoStatusTool } from '@gitroom/nestjs-libraries/chat/tools/video.status.tool';
import { ClippingTool } from '@gitroom/nestjs-libraries/chat/tools/clipping.tool';
import { ClippingStatusTool } from '@gitroom/nestjs-libraries/chat/tools/clipping.status.tool';
import { ClippingWidgetTicketTool } from '@gitroom/nestjs-libraries/chat/tools/clipping.widget.ticket.tool';
import { GenerateImageTool } from '@gitroom/nestjs-libraries/chat/tools/generate.image.tool';
import { IntegrationListTool } from '@gitroom/nestjs-libraries/chat/tools/integration.list.tool';
import { GroupListTool } from '@gitroom/nestjs-libraries/chat/tools/group.list.tool';
import { IntegrationConnectTool } from '@gitroom/nestjs-libraries/chat/tools/integration.connect.tool';
import { UploadFromUrlTool } from '@gitroom/nestjs-libraries/chat/tools/upload.from.url.tool';
import { MediaListTool } from '@gitroom/nestjs-libraries/chat/tools/media.list.tool';
import { MediaStatusTool } from '@gitroom/nestjs-libraries/chat/tools/media.status.tool';
import { PostsListTool } from '@gitroom/nestjs-libraries/chat/tools/posts.list.tool';
import { PostSettingsTool } from '@gitroom/nestjs-libraries/chat/tools/post.settings.tool';
import { PostAttachmentsTool } from '@gitroom/nestjs-libraries/chat/tools/post.attachments.tool';
import { DeletePostTool } from '@gitroom/nestjs-libraries/chat/tools/delete.post.tool';
import { IntegrationAnalyticsTool } from '@gitroom/nestjs-libraries/chat/tools/integration.analytics.tool';
import { PostAnalyticsTool } from '@gitroom/nestjs-libraries/chat/tools/post.analytics.tool';
import { UploadWidgetTool } from '@gitroom/nestjs-libraries/chat/tools/upload.widget.tool';
import { UploadWidgetTicketTool } from '@gitroom/nestjs-libraries/chat/tools/upload.widget.ticket.tool';
import { UploadWidgetStatusTool } from '@gitroom/nestjs-libraries/chat/tools/upload.widget.status.tool';

import { AgentActionsTool } from '@gitroom/nestjs-libraries/chat/tools/agent.actions.tool';
import { PersonasListTool, PersonaSaveTool, PersonaLinkAccountsTool } from '@gitroom/nestjs-libraries/chat/tools/persona.tools';
import { ToolSearchTool, ToolExecuteTool } from '@gitroom/nestjs-libraries/chat/tools/code.mode.tools';
import { InboxListTool, InboxReplyTool } from '@gitroom/nestjs-libraries/chat/tools/inbox.tools';
import { WhatsappTemplatesListTool, WhatsappTemplateCreateTool, WhatsappSendTool } from '@gitroom/nestjs-libraries/chat/tools/whatsapp.tools';
import { ExternalToolsListTool, ExternalToolCallTool } from '@gitroom/nestjs-libraries/chat/tools/external.mcp.tools';
import { FeedsListTool, FeedAddTool } from '@gitroom/nestjs-libraries/chat/tools/feeds.tools';
import { IdeasListTool, IdeaSaveTool, TemplatesListTool, TemplateSaveTool, SavedRepliesListTool, SavedReplySaveTool, PostNotesTool } from '@gitroom/nestjs-libraries/chat/tools/orbit.tools';
import { BrandSearchTool, BrandRulesTool, BrandTodosTool, BrandDocumentSaveTool, ApprovalsListTool } from '@gitroom/nestjs-libraries/chat/tools/brand.tools';
import { QueueSlotsTool, QueueListTool, QueueAddTool, QueueReorderTool, TagsTool, ChannelGroupsTool, HashtagGroupsTool, PostDuplicateTool } from '@gitroom/nestjs-libraries/chat/tools/publish.tools';

export const toolList = [
  IntegrationListTool,
  GroupListTool,
  IntegrationConnectTool,
  IntegrationValidationTool,
  IntegrationTriggerTool,
  IntegrationSchedulePostTool,
  PostsListTool,
  PostSettingsTool,
  PostAttachmentsTool,
  DeletePostTool,
  IntegrationAnalyticsTool,
  PostAnalyticsTool,
  GenerateVideoOptionsTool,
  VideoFunctionTool,
  GenerateVideoTool,
  VideoStatusTool,
  ClippingTool,
  ClippingStatusTool,
  ClippingWidgetTicketTool,
  GenerateImageTool,
  UploadFromUrlTool,
  MediaListTool,
  MediaStatusTool,
  UploadWidgetTool,
  UploadWidgetTicketTool,
  UploadWidgetStatusTool,
  AgentActionsTool,
  PersonasListTool,
  PersonaSaveTool,
  PersonaLinkAccountsTool,
  BrandSearchTool,
  InboxListTool,
  InboxReplyTool,
  WhatsappTemplatesListTool,
  WhatsappTemplateCreateTool,
  WhatsappSendTool,
  EmailStatusTool,
  EmailContactsTool,
  EmailContactAddTool,
  EmailSendTool,
  ProfilePictureChangeTool,
  ExternalToolsListTool,
  ExternalToolCallTool,
  FeedsListTool,
  FeedAddTool,
  IdeasListTool,
  IdeaSaveTool,
  TemplatesListTool,
  TemplateSaveTool,
  SavedRepliesListTool,
  SavedReplySaveTool,
  PostNotesTool,
  BrandRulesTool,
  BrandTodosTool,
  BrandDocumentSaveTool,
  ApprovalsListTool,
  QueueSlotsTool,
  QueueListTool,
  QueueAddTool,
  QueueReorderTool,
  TagsTool,
  ChannelGroupsTool,
  HashtagGroupsTool,
  PostDuplicateTool,
  ToolSearchTool,
  ToolExecuteTool,
];
