export type ContentKind =
  | 'text'
  | 'article'
  | 'image'
  | 'gif'
  | 'video'
  | 'short_video'
  | 'audio'
  | 'link'
  | 'poll'
  | 'event'
  | 'file';

export type PlatformGroup =
  | 'social'
  | 'fediverse'
  | 'blogging'
  | 'dev_blogging'
  | 'web3'
  | 'chat'
  | 'video'
  | 'audio'
  | 'image_art'
  | 'newsletter'
  | 'forum_qa'
  | 'launch_directory'
  | 'local_business'
  | 'community';

export type ProtocolFamily =
  | 'native'
  | 'mastodon_api'
  | 'misskey'
  | 'nostr'
  | 'atproto'
  | 'hive'
  | 'metaweblog'
  | 'livejournal'
  | 'atompub'
  | 'git'
  | 'matrix'
  | 'webhook_chat'
  | 'activitypub_other'
  | 'manual';

export type AuthMethod = 'api_key' | 'token' | 'login' | 'oauth' | 'none';
export type AccessLevel = 'open' | 'approval' | 'paid' | 'closed';
export type LinkType = 'dofollow' | 'nofollow' | 'unknown';

export interface ContentCapability {
  kind: ContentKind;
  maxLength?: number;
  maxItems?: number; // e.g. images per post
  maxBytes?: number;
  formats?: string[]; // markdown, html, plain, mp4, mp3 ...
}

export interface AuthField {
  key: string;
  label: string;
  type: 'text' | 'password' | 'url' | 'textarea';
  required: boolean;
  help?: string;
}

export interface PlatformMeta {
  identifier: string;
  group: PlatformGroup;
  regions: string[]; // ISO-ish codes or 'global'
  protocolFamily: ProtocolFamily;
  contentTypes: ContentCapability[];
  auth: { method: AuthMethod; fields: AuthField[] };
  access: AccessLevel; // open = self-serve, no approval
  linkType?: LinkType;
  capabilities?: {
    comments?: boolean;
    dms?: boolean;
    analytics?: boolean;
    edit?: boolean;
    delete?: boolean;
  };
  docs?: string;
  postizNative: boolean; // implemented as an Orbit provider
  tags?: string[];
}
