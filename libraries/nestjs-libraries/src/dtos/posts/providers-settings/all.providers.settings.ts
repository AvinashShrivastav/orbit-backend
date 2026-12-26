import { RedditSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/reddit.dto';
import { PinterestSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/pinterest.dto';
import { YoutubeSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/youtube.settings.dto';
import { TikTokDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/tiktok.dto';
import { XDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/x.dto';
import { LemmySettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/lemmy.dto';
import { DribbbleDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/dribbble.dto';
import { DiscordDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/discord.dto';
import { SlackDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/slack.dto';
import { KickDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/kick.dto';
import { TwitchDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/twitch.dto';
import { InstagramDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/instagram.dto';
import { LinkedinDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/linkedin.dto';
import { IsIn } from 'class-validator';
import { TelegraphSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/telegraph.settings.dto';
import { GhostSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/ghost.settings.dto';
import { ButtondownSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/buttondown.settings.dto';
import { McpSiteSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/mcp.site.settings.dto';
import { WhatsappSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/whatsapp.settings.dto';
import { MataroaSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/mataroa.settings.dto';
import { ParagraphSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/paragraph.settings.dto';
import { WriteasSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/writeas.settings.dto';
import { QiitaSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/qiita.settings.dto';
import { DiscourseSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/discourse.settings.dto';
import { GithubDiscussionsSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/github.discussions.settings.dto';
import { ArenaSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/arena.settings.dto';
import { NostrLongformSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/nostr.longform.settings.dto';
import { HiveFamilySettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/hive.family.settings.dto';
import { GitPublishSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/git.publish.settings.dto';
import { MetaweblogSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/metaweblog.settings.dto';
import { LivejournalSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/livejournal.settings.dto';
import { AtompubSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/atompub.settings.dto';
import { AtprotoLongformSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/atproto.longform.settings.dto';
import { MediaPostSettingsDto, DailymotionSettingsDto, DeviantartSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/latewave.settings.dto';
import { MediumSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/medium.settings.dto';
import { DevToSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/dev.to.settings.dto';
import { HashnodeSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/hashnode.settings.dto';
import { WordpressDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/wordpress.dto';
import { ListmonkDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/listmonk.dto';
import { GmbSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/gmb.settings.dto';
import { FarcasterDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/farcaster.dto';
import { FacebookDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/facebook.dto';
import { MoltbookDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/moltbook.dto';
import { SkoolDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/skool.dto';
import { WhopDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/whop.dto';
import { MeweDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/mewe.dto';
import { TumblrDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/tumblr.dto';
import { ThreadsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/threads.dto';

export type ProviderExtension<T extends string, M> = { __type: T } & M;
export type AllProvidersSettings =
  | ProviderExtension<'reddit', RedditSettingsDto>
  | ProviderExtension<'lemmy', LemmySettingsDto>
  | ProviderExtension<'youtube', YoutubeSettingsDto>
  | ProviderExtension<'pinterest', PinterestSettingsDto>
  | ProviderExtension<'dribbble', DribbbleDto>
  | ProviderExtension<'tiktok', TikTokDto>
  | ProviderExtension<'tiktok-business', TikTokDto>
  | ProviderExtension<'discord', DiscordDto>
  | ProviderExtension<'slack', SlackDto>
  | ProviderExtension<'kick', KickDto>
  | ProviderExtension<'twitch', TwitchDto>
  | ProviderExtension<'x', XDto>
  | ProviderExtension<'linkedin', LinkedinDto>
  | ProviderExtension<'linkedin-page', LinkedinDto>
  | ProviderExtension<'instagram', InstagramDto>
  | ProviderExtension<'instagram-standalone', InstagramDto>
  | ProviderExtension<'medium', MediumSettingsDto>
  | ProviderExtension<'telegraph', TelegraphSettingsDto>
  | ProviderExtension<'ghost', GhostSettingsDto>
  | ProviderExtension<'buttondown', ButtondownSettingsDto>
  | ProviderExtension<'whatsapp', WhatsappSettingsDto>
  | ProviderExtension<'mcp-site', McpSiteSettingsDto>
  | ProviderExtension<'mataroa', MataroaSettingsDto>
  | ProviderExtension<'paragraph', ParagraphSettingsDto>
  | ProviderExtension<'writeas', WriteasSettingsDto>
  | ProviderExtension<'qiita', QiitaSettingsDto>
  | ProviderExtension<'discourse', DiscourseSettingsDto>
  | ProviderExtension<'github-discussions', GithubDiscussionsSettingsDto>
  | ProviderExtension<'arena', ArenaSettingsDto>
  | ProviderExtension<'nostr-longform', NostrLongformSettingsDto>
  | ProviderExtension<'hive', HiveFamilySettingsDto>
  | ProviderExtension<'steem', HiveFamilySettingsDto>
  | ProviderExtension<'blurt', HiveFamilySettingsDto>
  | ProviderExtension<'devto', DevToSettingsDto>
  | ProviderExtension<'hashnode', HashnodeSettingsDto>
  | ProviderExtension<'wordpress', WordpressDto>
  | ProviderExtension<'listmonk', ListmonkDto>
  | ProviderExtension<'gmb', GmbSettingsDto>
  | ProviderExtension<'facebook', FacebookDto>
  | ProviderExtension<'wrapcast', FarcasterDto>
  | ProviderExtension<'threads', ThreadsDto>
  | ProviderExtension<'mastodon', None>
  | ProviderExtension<'mastodon-token', None>
  | ProviderExtension<'hometown', None>
  | ProviderExtension<'akkoma', None>
  | ProviderExtension<'pleroma', None>
  | ProviderExtension<'gotosocial', None>
  | ProviderExtension<'pixelfed', None>
  | ProviderExtension<'github-pages', GitPublishSettingsDto>
  | ProviderExtension<'gitlab-pages', GitPublishSettingsDto>
  | ProviderExtension<'codeberg-pages', GitPublishSettingsDto>
  | ProviderExtension<'zenn', GitPublishSettingsDto>
  | ProviderExtension<'iceshrimp', None>
  | ProviderExtension<'misskey', None>
  | ProviderExtension<'sharkey', None>
  | ProviderExtension<'cnblogs', MetaweblogSettingsDto>
  | ProviderExtension<'fc2', MetaweblogSettingsDto>
  | ProviderExtension<'seesaa', MetaweblogSettingsDto>
  | ProviderExtension<'metaweblog', MetaweblogSettingsDto>
  | ProviderExtension<'livejournal', LivejournalSettingsDto>
  | ProviderExtension<'dreamwidth', LivejournalSettingsDto>
  | ProviderExtension<'hatena', AtompubSettingsDto>
  | ProviderExtension<'livedoor', AtompubSettingsDto>
  | ProviderExtension<'whitewind', AtprotoLongformSettingsDto>
  | ProviderExtension<'leaflet', AtprotoLongformSettingsDto>
  | ProviderExtension<'matrix', None>
  | ProviderExtension<'zulip', None>
  | ProviderExtension<'rocketchat', None>
  | ProviderExtension<'mattermost', None>
  | ProviderExtension<'revolt', None>
  | ProviderExtension<'webex', None>
  | ProviderExtension<'googlechat', None>
  | ProviderExtension<'blogger', MetaweblogSettingsDto>
  | ProviderExtension<'wordpress-com', MetaweblogSettingsDto>
  | ProviderExtension<'imgur', MediaPostSettingsDto>
  | ProviderExtension<'deviantart', DeviantartSettingsDto>
  | ProviderExtension<'mixcloud', MediaPostSettingsDto>
  | ProviderExtension<'vimeo', MediaPostSettingsDto>
  | ProviderExtension<'dailymotion', DailymotionSettingsDto>
  | ProviderExtension<'plurk', None>
  | ProviderExtension<'bluesky', None>
  | ProviderExtension<'telegram', None>
  | ProviderExtension<'nostr', None>
  | ProviderExtension<'moltbook', MoltbookDto>
  | ProviderExtension<'vk', None>
  | ProviderExtension<'skool', SkoolDto>
  | ProviderExtension<'mewe', MeweDto>
  | ProviderExtension<'tumblr', TumblrDto>
  | ProviderExtension<'whop', WhopDto>;

type None = NonNullable<unknown>;

export const allProviders = (setEmpty?: any) => {
  return [
    { value: RedditSettingsDto, name: 'reddit' },
    { value: LemmySettingsDto, name: 'lemmy' },
    { value: YoutubeSettingsDto, name: 'youtube' },
    { value: PinterestSettingsDto, name: 'pinterest' },
    { value: DribbbleDto, name: 'dribbble' },
    { value: TikTokDto, name: 'tiktok' },
    { value: TikTokDto, name: 'tiktok-business' },
    { value: DiscordDto, name: 'discord' },
    { value: SlackDto, name: 'slack' },
    { value: KickDto, name: 'kick' },
    { value: TwitchDto, name: 'twitch' },
    { value: XDto, name: 'x' },
    { value: LinkedinDto, name: 'linkedin' },
    { value: LinkedinDto, name: 'linkedin-page' },
    { value: InstagramDto, name: 'instagram' },
    { value: InstagramDto, name: 'instagram-standalone' },
    { value: MediumSettingsDto, name: 'medium' },
    { value: TelegraphSettingsDto, name: 'telegraph' },
    { value: GhostSettingsDto, name: 'ghost' },
    { value: ButtondownSettingsDto, name: 'buttondown' },
    { value: WhatsappSettingsDto, name: 'whatsapp' },
    { value: McpSiteSettingsDto, name: 'mcp-site' },
    { value: MataroaSettingsDto, name: 'mataroa' },
    { value: ParagraphSettingsDto, name: 'paragraph' },
    { value: WriteasSettingsDto, name: 'writeas' },
    { value: QiitaSettingsDto, name: 'qiita' },
    { value: DiscourseSettingsDto, name: 'discourse' },
    { value: GithubDiscussionsSettingsDto, name: 'github-discussions' },
    { value: ArenaSettingsDto, name: 'arena' },
    { value: NostrLongformSettingsDto, name: 'nostr-longform' },
    { value: HiveFamilySettingsDto, name: 'hive' },
    { value: HiveFamilySettingsDto, name: 'steem' },
    { value: HiveFamilySettingsDto, name: 'blurt' },
    { value: DevToSettingsDto, name: 'devto' },
    { value: WordpressDto, name: 'wordpress' },
    { value: HashnodeSettingsDto, name: 'hashnode' },
    { value: ListmonkDto, name: 'listmonk' },
    { value: GmbSettingsDto, name: 'gmb' },
    { value: FarcasterDto, name: 'wrapcast' },
    { value: FacebookDto, name: 'facebook' },
    { value: ThreadsDto, name: 'threads' },
    { value: setEmpty, name: 'mastodon' },
    { value: setEmpty, name: 'mastodon-token' },
    { value: setEmpty, name: 'hometown' },
    { value: setEmpty, name: 'akkoma' },
    { value: setEmpty, name: 'pleroma' },
    { value: setEmpty, name: 'gotosocial' },
    { value: setEmpty, name: 'pixelfed' },
    { value: GitPublishSettingsDto, name: 'github-pages' },
    { value: GitPublishSettingsDto, name: 'gitlab-pages' },
    { value: GitPublishSettingsDto, name: 'codeberg-pages' },
    { value: GitPublishSettingsDto, name: 'zenn' },
    { value: setEmpty, name: 'iceshrimp' },
    { value: setEmpty, name: 'misskey' },
    { value: setEmpty, name: 'sharkey' },
    { value: MetaweblogSettingsDto, name: 'cnblogs' },
    { value: MetaweblogSettingsDto, name: 'fc2' },
    { value: MetaweblogSettingsDto, name: 'seesaa' },
    { value: MetaweblogSettingsDto, name: 'metaweblog' },
    { value: LivejournalSettingsDto, name: 'livejournal' },
    { value: LivejournalSettingsDto, name: 'dreamwidth' },
    { value: AtompubSettingsDto, name: 'hatena' },
    { value: AtompubSettingsDto, name: 'livedoor' },
    { value: AtprotoLongformSettingsDto, name: 'whitewind' },
    { value: AtprotoLongformSettingsDto, name: 'leaflet' },
    { value: setEmpty, name: 'matrix' },
    { value: setEmpty, name: 'zulip' },
    { value: setEmpty, name: 'rocketchat' },
    { value: setEmpty, name: 'mattermost' },
    { value: setEmpty, name: 'revolt' },
    { value: setEmpty, name: 'webex' },
    { value: setEmpty, name: 'googlechat' },
    { value: MetaweblogSettingsDto, name: 'blogger' },
    { value: MetaweblogSettingsDto, name: 'wordpress-com' },
    { value: MediaPostSettingsDto, name: 'imgur' },
    { value: DeviantartSettingsDto, name: 'deviantart' },
    { value: MediaPostSettingsDto, name: 'mixcloud' },
    { value: MediaPostSettingsDto, name: 'vimeo' },
    { value: DailymotionSettingsDto, name: 'dailymotion' },
    { value: setEmpty, name: 'plurk' },
    { value: setEmpty, name: 'bluesky' },
    { value: setEmpty, name: 'telegram' },
    { value: setEmpty, name: 'nostr' },
    { value: setEmpty, name: 'vk' },
    { value: MoltbookDto, name: 'moltbook' },
    { value: SkoolDto, name: 'skool' },
    { value: WhopDto, name: 'whop' },
    { value: MeweDto, name: 'mewe' },
    { value: TumblrDto, name: 'tumblr' },
  ].filter((f) => f.value);
};

export class EmptySettings {
  @IsIn(allProviders(EmptySettings).map((p) => p.name), {
    message: `"__type" must be ${allProviders(EmptySettings)
      .map((p) => p.name)
      .join(', ')}`,
  })
  __type: string;
}
