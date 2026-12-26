# Orbit backend

The server behind Orbit: accounts and organisations, connections to 89 publishing destinations, scheduling, inbox, approvals, analytics, comment automations, autopost, video clips, AI tools, and an MCP server for agents.

Orbit's web app is a separate program that talks to this server through its API. It is not part of this repository.

## Licence and credit

This is a modified version of [Postiz](https://github.com/gitroomhq/postiz-app), and is licensed under the GNU Affero General Public License, version 3. See `LICENSE`. Postiz is the work of its own authors, who do not endorse or support Orbit.

If you run a changed version for other people over a network, the licence asks you to offer them your source code too. See `CHANGES.md` for what differs from Postiz.

## Run it

You need Node 22, pnpm, Postgres, Redis and Temporal. `deploy/docker-compose.yml` starts the last three.

1. Copy `deploy/backend.env.example` to `.env` and fill it in.
2. `pnpm install --filter ./apps/backend... --filter ./apps/orchestrator...`
3. `pnpm run prisma-db-push`
4. `pnpm run build:backend` and `pnpm run build:orchestrator`
5. Start both with the services in `deploy/systemd`.

Optional features turn on when their keys are present. `GET /features` lists what is missing.
