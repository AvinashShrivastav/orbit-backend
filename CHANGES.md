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
- Agency directory routes and a feature status route
- The product name in messages changed to Orbit
- Postiz's web app, browser extension, SDK and command-line tool are not included
