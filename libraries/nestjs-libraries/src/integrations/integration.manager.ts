import 'reflect-metadata';

import { Injectable } from '@nestjs/common';
import { XProvider } from '@gitroom/nestjs-libraries/integrations/social/x.provider';
import { SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { LinkedinProvider } from '@gitroom/nestjs-libraries/integrations/social/linkedin.provider';
import { RedditProvider } from '@gitroom/nestjs-libraries/integrations/social/reddit.provider';
import { DevToProvider } from '@gitroom/nestjs-libraries/integrations/social/dev.to.provider';
import { HashnodeProvider } from '@gitroom/nestjs-libraries/integrations/social/hashnode.provider';
import { MediumProvider } from '@gitroom/nestjs-libraries/integrations/social/medium.provider';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import { YoutubeProvider } from '@gitroom/nestjs-libraries/integrations/social/youtube.provider';
import { TiktokProvider } from '@gitroom/nestjs-libraries/integrations/social/tiktok.provider';
import { TiktokBusinessProvider } from '@gitroom/nestjs-libraries/integrations/social/tiktok.business.provider';
import { PinterestProvider } from '@gitroom/nestjs-libraries/integrations/social/pinterest.provider';
import { DribbbleProvider } from '@gitroom/nestjs-libraries/integrations/social/dribbble.provider';
import { LinkedinPageProvider } from '@gitroom/nestjs-libraries/integrations/social/linkedin.page.provider';
import { ThreadsProvider } from '@gitroom/nestjs-libraries/integrations/social/threads.provider';
import { DiscordProvider } from '@gitroom/nestjs-libraries/integrations/social/discord.provider';
import { SlackProvider } from '@gitroom/nestjs-libraries/integrations/social/slack.provider';
import { MastodonProvider } from '@gitroom/nestjs-libraries/integrations/social/mastodon.provider';
import { BlueskyProvider } from '@gitroom/nestjs-libraries/integrations/social/bluesky.provider';
import { LemmyProvider } from '@gitroom/nestjs-libraries/integrations/social/lemmy.provider';
import { InstagramStandaloneProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.standalone.provider';
import { FarcasterProvider } from '@gitroom/nestjs-libraries/integrations/social/farcaster.provider';
import { TelegramProvider } from '@gitroom/nestjs-libraries/integrations/social/telegram.provider';
import { NostrProvider } from '@gitroom/nestjs-libraries/integrations/social/nostr.provider';
import { VkProvider } from '@gitroom/nestjs-libraries/integrations/social/vk.provider';
import { WordpressProvider } from '@gitroom/nestjs-libraries/integrations/social/wordpress.provider';
import { ListmonkProvider } from '@gitroom/nestjs-libraries/integrations/social/listmonk.provider';
import { GmbProvider } from '@gitroom/nestjs-libraries/integrations/social/gmb.provider';
import { KickProvider } from '@gitroom/nestjs-libraries/integrations/social/kick.provider';
import { TwitchProvider } from '@gitroom/nestjs-libraries/integrations/social/twitch.provider';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { AutomationActionParams } from '@gitroom/nestjs-libraries/integrations/automation.decorator';
import { MoltbookProvider } from '@gitroom/nestjs-libraries/integrations/social/moltbook.provider';
import { SkoolProvider } from '@gitroom/nestjs-libraries/integrations/social/skool.provider';
import { WhopProvider } from '@gitroom/nestjs-libraries/integrations/social/whop.provider';
import { MeweProvider } from '@gitroom/nestjs-libraries/integrations/social/mewe.provider';
import { platformMeta } from '@gitroom/nestjs-libraries/integrations/catalog/catalog.registry';
import { TelegraphProvider } from '@gitroom/nestjs-libraries/integrations/social/telegraph.provider';
import { GhostProvider } from '@gitroom/nestjs-libraries/integrations/social/ghost.provider';
import { ButtondownProvider } from '@gitroom/nestjs-libraries/integrations/social/buttondown.provider';
import { McpSiteProvider } from '@gitroom/nestjs-libraries/integrations/social/mcp.site.provider';
import { WhatsappProvider } from '@gitroom/nestjs-libraries/integrations/social/whatsapp.provider';
import { MataroaProvider } from '@gitroom/nestjs-libraries/integrations/social/mataroa.provider';
import { ParagraphProvider } from '@gitroom/nestjs-libraries/integrations/social/paragraph.provider';
import { WriteasProvider } from '@gitroom/nestjs-libraries/integrations/social/writeas.provider';
import { QiitaProvider } from '@gitroom/nestjs-libraries/integrations/social/qiita.provider';
import { DiscourseProvider } from '@gitroom/nestjs-libraries/integrations/social/discourse.provider';
import { GithubDiscussionsProvider } from '@gitroom/nestjs-libraries/integrations/social/github.discussions.provider';
import { ArenaProvider } from '@gitroom/nestjs-libraries/integrations/social/arena.provider';
import { NostrLongformProvider } from '@gitroom/nestjs-libraries/integrations/social/nostr.longform.provider';
import { HiveProvider, SteemProvider, BlurtProvider } from '@gitroom/nestjs-libraries/integrations/social/hive.family.provider';
import {
  MastodonTokenInstanceProvider,
  HometownProvider,
  AkkomaProvider,
  PleromaProvider,
  GoToSocialProvider,
  PixelfedProvider,
  IceshrimpProvider,
} from '@gitroom/nestjs-libraries/integrations/social/mastodon.token.provider';
import {
  GithubPagesProvider,
  GitlabPagesProvider,
  CodebergPagesProvider,
  ZennProvider,
} from '@gitroom/nestjs-libraries/integrations/social/git.publish.provider';
import { MisskeyProvider, SharkeyProvider } from '@gitroom/nestjs-libraries/integrations/social/misskey.provider';
import {
  CnblogsProvider,
  Fc2Provider,
  SeesaaProvider,
  MetaweblogGenericProvider,
} from '@gitroom/nestjs-libraries/integrations/social/metaweblog.provider';
import { LivejournalProvider, DreamwidthProvider } from '@gitroom/nestjs-libraries/integrations/social/livejournal.provider';
import { HatenaProvider, LivedoorProvider } from '@gitroom/nestjs-libraries/integrations/social/atompub.provider';
import { WhitewindProvider, LeafletProvider } from '@gitroom/nestjs-libraries/integrations/social/atproto.longform.provider';
import { MatrixProvider } from '@gitroom/nestjs-libraries/integrations/social/matrix.provider';
import { ZulipProvider } from '@gitroom/nestjs-libraries/integrations/social/zulip.provider';
import { RocketchatProvider } from '@gitroom/nestjs-libraries/integrations/social/rocketchat.provider';
import { MattermostProvider } from '@gitroom/nestjs-libraries/integrations/social/mattermost.provider';
import { RevoltProvider } from '@gitroom/nestjs-libraries/integrations/social/revolt.provider';
import { WebexProvider } from '@gitroom/nestjs-libraries/integrations/social/webex.provider';
import { GoogleChatProvider } from '@gitroom/nestjs-libraries/integrations/social/googlechat.provider';
import { BloggerProvider } from '@gitroom/nestjs-libraries/integrations/social/blogger.provider';
import { WordpressComProvider } from '@gitroom/nestjs-libraries/integrations/social/wordpress.com.provider';
import { ImgurProvider } from '@gitroom/nestjs-libraries/integrations/social/imgur.provider';
import { DeviantartProvider } from '@gitroom/nestjs-libraries/integrations/social/deviantart.provider';
import { MixcloudProvider } from '@gitroom/nestjs-libraries/integrations/social/mixcloud.provider';
import { VimeoProvider } from '@gitroom/nestjs-libraries/integrations/social/vimeo.provider';
import { DailymotionProvider } from '@gitroom/nestjs-libraries/integrations/social/dailymotion.provider';
import { PlurkProvider } from '@gitroom/nestjs-libraries/integrations/social/plurk.provider';
import { TumblrProvider } from '@gitroom/nestjs-libraries/integrations/social/tumblr.provider';

export const socialIntegrationList: Array<SocialAbstract & SocialProvider> = [
  new XProvider(),
  new LinkedinProvider(),
  new LinkedinPageProvider(),
  new RedditProvider(),
  new InstagramProvider(),
  new InstagramStandaloneProvider(),
  new FacebookProvider(),
  new ThreadsProvider(),
  new YoutubeProvider(),
  new GmbProvider(),
  new TiktokProvider(),
  new TiktokBusinessProvider(),
  new PinterestProvider(),
  new DribbbleProvider(),
  new DiscordProvider(),
  new SlackProvider(),
  new KickProvider(),
  new TwitchProvider(),
  new MastodonProvider(),
  new BlueskyProvider(),
  new LemmyProvider(),
  new FarcasterProvider(),
  new TelegramProvider(),
  new NostrProvider(),
  new VkProvider(),
  new MediumProvider(),
  new TelegraphProvider(),
  new GhostProvider(),
  new ButtondownProvider(),
  new WhatsappProvider(),
  new McpSiteProvider(),
  new MataroaProvider(),
  new ParagraphProvider(),
  new WriteasProvider(),
  new QiitaProvider(),
  new DiscourseProvider(),
  new GithubDiscussionsProvider(),
  new ArenaProvider(),
  new NostrLongformProvider(),
  new HiveProvider(),
  new SteemProvider(),
  new BlurtProvider(),
  new MastodonTokenInstanceProvider(),
  new HometownProvider(),
  new AkkomaProvider(),
  new PleromaProvider(),
  new GoToSocialProvider(),
  new PixelfedProvider(),
  new GithubPagesProvider(),
  new GitlabPagesProvider(),
  new CodebergPagesProvider(),
  new ZennProvider(),
  new IceshrimpProvider(),
  new MisskeyProvider(),
  new SharkeyProvider(),
  new CnblogsProvider(),
  new Fc2Provider(),
  new SeesaaProvider(),
  new MetaweblogGenericProvider(),
  new LivejournalProvider(),
  new DreamwidthProvider(),
  new HatenaProvider(),
  new LivedoorProvider(),
  new WhitewindProvider(),
  new LeafletProvider(),
  new MatrixProvider(),
  new ZulipProvider(),
  new RocketchatProvider(),
  new MattermostProvider(),
  new RevoltProvider(),
  new WebexProvider(),
  new GoogleChatProvider(),
  new BloggerProvider(),
  new WordpressComProvider(),
  new ImgurProvider(),
  new DeviantartProvider(),
  new MixcloudProvider(),
  new VimeoProvider(),
  new DailymotionProvider(),
  new PlurkProvider(),
  new DevToProvider(),
  new HashnodeProvider(),
  new WordpressProvider(),
  new ListmonkProvider(),
  new MoltbookProvider(),
  new WhopProvider(),
  new SkoolProvider(),
  new MeweProvider(),
  new TumblrProvider(),
  // new MastodonCustomProvider(),
];

@Injectable()
export class IntegrationManager {
  // Both are env-driven so cloud and self-hosted instances can differ:
  // HIDDEN_PROVIDERS ("tiktok,x") hides providers from the add-channel screen,
  // MIGRATE_PROVIDERS ("tiktok:tiktok-business") routes a reconnect of the old
  // provider through the new provider's OAuth and migrates the channel in
  // place, keeping its id, scheduled posts and settings.
  isHiddenProvider(identifier: string) {
    return (process.env.HIDDEN_PROVIDERS || '')
      .split(',')
      .map((p) => p.trim())
      .includes(identifier);
  }

  // LOCKED_PROVIDERS ("x,linkedin") shows providers as coming soon: their app is
  // missing, or the platform has not approved it for the public yet.
  // Organisations owned by a user in LOCKED_PROVIDERS_OWNERS (user ids) skip it.
  isLockedProvider(identifier: string) {
    return (process.env.LOCKED_PROVIDERS || '').split(',').map((p) => p.trim()).includes(identifier);
  }

  // Note: a target provider that implements `reConnect` is not supported - the
  // connect callback would run reConnect with the old app-scoped id before the
  // migration is attempted.
  getMigrationTarget(identifier: string): string | undefined {
    const [, target] =
      (process.env.MIGRATE_PROVIDERS || '')
        .split(',')
        .map((p) => p.trim().split(':'))
        .find(([from, to]) => from === identifier && !!to) || [];

    return target &&
      target !== identifier &&
      this.getAllowedSocialsIntegrations().includes(target)
      ? target
      : undefined;
  }

  // Reverse lookup of MIGRATE_PROVIDERS: the providers whose channels a fresh
  // connect of `identifier` should adopt instead of creating a duplicate.
  getMigrationSources(identifier: string): string[] {
    return (process.env.MIGRATE_PROVIDERS || '')
      .split(',')
      .map((p) => p.trim().split(':'))
      .filter(
        ([from, to]) =>
          to === identifier &&
          !!from &&
          from !== identifier &&
          this.getAllowedSocialsIntegrations().includes(from)
      )
      .map(([from]) => from);
  }

  async getAllIntegrations() {
    return {
      social: await Promise.all(
        socialIntegrationList
          .filter((p) => !this.isHiddenProvider(p.identifier))
          .map(async (p) => ({
            name: p.name,
            identifier: p.identifier,
            toolTip: p.toolTip,
            editor: p.editor,
            isExternal: !!p.externalUrl,
            catalog: platformMeta(p.identifier),
            isWeb3: !!p.isWeb3,
            locked: this.isLockedProvider(p.identifier),
            isChromeExtension: !!p.isChromeExtension,
            analyticsDays: p.analyticsDays?.() || [],
            ...(p.extensionCookies
              ? { extensionCookies: p.extensionCookies }
              : {}),
            ...(p.customFields ? { customFields: await p.customFields() } : {}),
          }))
      ),
      article: [] as any[],
    };
  }

  getAllTools(): {
    [key: string]: {
      description: string;
      dataSchema: any;
      methodName: string;
    }[];
  } {
    return socialIntegrationList.reduce(
      (all, current) => ({
        ...all,
        [current.identifier]:
          Reflect.getMetadata('custom:tool', current.constructor.prototype) ||
          [],
      }),
      {}
    );
  }

  // POST /integrations/function runs a provider method by name with the
  // channel's token as its first argument, so only @Tool methods and the ones
  // marked @DashboardFunction may be run that way.
  isDashboardCallable(provider: SocialProvider, methodName: string) {
    if (typeof (provider as any)[methodName] !== 'function') {
      return false;
    }

    const isTool = this.getAllTools()[provider.identifier]?.some(
      (p) => p.methodName === methodName
    );

    return (
      isTool ||
      !!Reflect.getMetadata(
        'custom:dashboard_function',
        provider.constructor.prototype,
        methodName
      )
    );
  }

  getAllRulesDescription(): {
    [key: string]: string;
  } {
    return socialIntegrationList.reduce(
      (all, current) => ({
        ...all,
        [current.identifier]:
          Reflect.getMetadata(
            'custom:rules:description',
            current.constructor
          ) || '',
      }),
      {}
    );
  }

  getAllPlugs() {
    return socialIntegrationList
      .map((p) => {
        return {
          name: p.name,
          identifier: p.identifier,
          plugs: (
            Reflect.getMetadata('custom:plug', p.constructor.prototype) || []
          )
            .filter((f: any) => !f.disabled)
            .map((p: any) => ({
              ...p,
              fields: p.fields.map((c: any) => ({
                ...c,
                validation: c?.validation?.toString(),
              })),
            })),
        };
      })
      .filter((f) => f.plugs.length);
  }

  // The providers that can run automations and the actions each one has
  getAllAutomations(): {
    name: string;
    identifier: string;
    actions: (AutomationActionParams & { methodName: string })[];
  }[] {
    return socialIntegrationList
      .filter(
        (p) => !!p.automationEvents && !this.isHiddenProvider(p.identifier)
      )
      .map((p) => ({
        name: p.name,
        identifier: p.identifier,
        actions:
          Reflect.getMetadata('custom:automation', p.constructor.prototype) ||
          [],
      }))
      .filter((p) => p.actions.length);
  }

  getInternalPlugs(providerName: string) {
    const p = socialIntegrationList.find((p) => p.identifier === providerName)!;
    return {
      internalPlugs:
        (
          Reflect.getMetadata(
            'custom:internal_plug',
            p.constructor.prototype
          ) || []
        ).filter((f: any) => !f.disabled) || [],
    };
  }

  getAllowedSocialsIntegrations() {
    return socialIntegrationList.map((p) => p.identifier);
  }

  // Providers that connect with a plain redirect to the platform - nothing to
  // type or install first - so following a link is enough (the same ones the
  // invite links of the add-channel screen offer)
  getLinkableSocialsIntegrations() {
    return socialIntegrationList
      .filter(
        (p) =>
          !this.isHiddenProvider(p.identifier) &&
          !p.externalUrl &&
          !p.customFields &&
          !p.isWeb3 &&
          !p.isChromeExtension
      )
      .map((p) => p.identifier);
  }
  getSocialIntegration(integration: string): SocialProvider {
    return socialIntegrationList.find((i) => i.identifier === integration)!;
  }
}
