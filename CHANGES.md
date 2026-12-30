# Changes from Postiz

Modified by the Orbit project in 2026. Main differences:

- Added destinations and a catalogue of all of them, including WhatsApp Business, Ghost, Matrix, Misskey, Discourse, Hive, WriteFreely, blog repositories and publishing to a website through MCP
- Inbox, saved replies, comment insights, feeds, ideas, templates, post notes and history
- Brand documents and rules, personas, agent activity log, approval rules and limits
- Queue slots, channel and hashtag groups, tags and post duplication
- Several organisations per login, with roles, and moving a destination between them
- Connecting outside MCP servers and offering their tools to agents
- Signed outgoing webhooks
- OpenTelemetry tracing
- Email from any SMTP account, with contacts, unsubscribe links and daily limits
- Gemini, OpenAI or any OpenAI-compatible service for AI features, and Gemini and fal video
- Reading and changing profile pictures
- Hourly telemetry totals, and serving uploaded files
- Accounts are unique by platform and ID, so one username on two platforms makes two accounts. Upgrading an existing database: create the unique index `Integration_organizationId_providerIdentifier_internalId_key` on `("organizationId", "providerIdentifier", "internalId")` before `prisma db push`
- A login with a single channel or blog takes it without asking
- Destinations can be locked for new accounts with `LOCKED_PROVIDERS`, except for chosen owners
- A welcome email after sign-up and a confirmation for a waitlist form (`TEAM_EMAIL_*`)
- Disconnecting an account erases its login keys, and deleting an account erases its organisations' content and files
- Cards in the chat (MCP Apps) for posts, accounts, queue, inbox, ideas, approvals, brand documents and email
- Replies and mentions from X in the inbox, with a daily limit, and sign-in with X's OAuth 2.0
- The inbox renews a sign-in that has ended
- Comments and messages from Facebook Pages and Instagram, replies from Threads, comments from WordPress.com and GitHub Discussions, and (to read only) from DEV, Blogger and Mixcloud. Private messages from X with `X_DMS=on`
- Articles keep their paragraphs and lists on every blog, and Blogger and WordPress.com no longer show HTML tags
- YouTube analytics show views, and zeros for a new channel
- One Canva app shared by everyone, so people sign in with their own Canva account
- WhatsApp reads account keys that are stored encrypted
- Telegram finds uploaded pictures and videos wherever the upload folder is on the server
- When a network refuses an inbox reply, the reason reaches the page
- Payments through Dodo Payments: checkout, plan changes, webhooks and the customer portal. Plan limits have their own switch (`BILLING=on`), so payments can be tried without limiting anyone
- Each plan is sold in dollars and in rupees, so a rupee subscription renews at the same rupee price, and a plan change waits until its payment is confirmed
- A free start of three months for a new owner, and plans that cover several workspaces and a number of people
- Agency directory routes and a feature status route
- The product name in messages changed to Orbit
- Postiz's web app, browser extension, SDK and command-line tool are not included
