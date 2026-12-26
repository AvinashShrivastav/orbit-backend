import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import dayjs from 'dayjs';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { GithubDiscussionsSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/github.discussions.settings.dto';
import { Tool } from '@gitroom/nestjs-libraries/integrations/tool.decorator';

const GQL = 'https://api.github.com/graphql';
// accessToken packed as "<owner>/<repo>|<personal access token>"
const pack = (repo: string, token: string) => `${repo}|${token}`;
const unpack = (s: string) => {
  const i = s.indexOf('|');
  const repo = s.slice(0, i);
  const [owner, name] = repo.split('/');
  return { repo, owner, name, token: s.slice(i + 1) };
};

const gql = async (token: string, query: string, variables: Record<string, any> = {}) => {
  const res = await fetch(GQL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'orbit-github-discussions',
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
};

const REPO_QUERY = `query($owner:String!,$name:String!){
  viewer{login avatarUrl name}
  repository(owner:$owner,name:$name){
    id nameWithOwner hasDiscussionsEnabled
    discussionCategories(first:50){nodes{id name isAnswerable}}
  }
}`;

export class GithubDiscussionsProvider extends SocialAbstract implements SocialProvider {
  identifier = 'github-discussions';
  name = 'GitHub Discussions';
  isBetweenSteps = false;
  scopes = ['repo'] as string[];
  editor = 'markdown' as const;
  dto = GithubDiscussionsSettingsDto;
  maxLength() {
    return 65536;
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    return { url: state, codeVerifier: makeSecureId(10), state };
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  async customFields() {
    return [
      { key: 'repo', label: 'Repository (owner/name)', validation: `/^[\\w.-]+\\/[\\w.-]+$/`, type: 'text' as const },
      { key: 'token', label: 'Personal access token (public_repo or repo scope)', validation: `/^.{20,}$/`, type: 'password' as const },
    ];
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const repo = (body.repo || '').trim();
    const token = (body.token || '').trim();
    const [owner, name] = repo.split('/');
    if (!owner || !name) return 'Enter the repository as owner/name';
    try {
      const { status, json } = await gql(token, REPO_QUERY, { owner, name });
      if (status === 401) return 'GitHub rejected the token';
      const r = json?.data?.repository;
      if (!r) return json?.errors?.[0]?.message || 'Repository not found, or the token cannot see it';
      if (!r.hasDiscussionsEnabled) return 'Discussions are not enabled on this repository (Settings > Features)';
      const v = json.data.viewer;
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: pack(r.nameWithOwner, token),
        id: `ghdisc-${r.id}`,
        name: `${r.nameWithOwner} discussions`,
        picture: v?.avatarUrl || '',
        username: v?.login || owner,
      };
    } catch {
      return 'Could not reach GitHub';
    }
  }

  @Tool({ description: 'List of discussion categories (id and name)', dataSchema: [] })
  async categories(accessToken: string) {
    const { owner, name, token } = unpack(accessToken);
    const { json } = await gql(token, REPO_QUERY, { owner, name });
    return (json?.data?.repository?.discussionCategories?.nodes || []).map((c: any) => ({ id: c.id, name: c.name }));
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const { owner, name, token } = unpack(accessToken);
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as GithubDiscussionsSettingsDto;

    const info = await gql(token, REPO_QUERY, { owner, name });
    const repo = info.json?.data?.repository;
    if (!repo) throw new Error('GitHub: repository not accessible');
    const cats: { id: string; name: string }[] = repo.discussionCategories?.nodes || [];
    const wanted = (s.category || '').trim().toLowerCase();
    const cat =
      cats.find((c) => c.id === s.category || c.name.toLowerCase() === wanted) ||
      (!wanted ? cats.find((c) => c.name.toLowerCase() === 'general') || cats[0] : undefined);
    if (!cat) throw new Error(`GitHub: category "${s.category}" not found`);

    const images = (first.media || [])
      .filter((m) => m.type === 'image' || m.type === 'gif')
      .map((m) => `\n\n![${m.alt || ''}](${m.path})`)
      .join('');

    const { json } = await gql(
      token,
      `mutation($repo:ID!,$cat:ID!,$title:String!,$body:String!){
        createDiscussion(input:{repositoryId:$repo,categoryId:$cat,title:$title,body:$body}){discussion{id url number}}
      }`,
      { repo: repo.id, cat: cat.id, title: s.title, body: first.message + images }
    );
    const d = json?.data?.createDiscussion?.discussion;
    if (!d) throw new Error(`GitHub: ${json?.errors?.[0]?.message || 'could not create discussion'}`);
    return [{ id: first.id, status: 'completed', postId: d.id, releaseURL: d.url }];
  }
}
