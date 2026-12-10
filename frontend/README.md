# Frontend

Next.js 15 app for the AI Music Generation SaaS. It handles auth, the creation UI, the community feed, credits and payments, and the Inngest queue worker. See the [root README](../README.md) for the full setup.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server (Turbopack) on :3000 |
| `npm run build` / `npm start` | Production build and serve |
| `npm run check` | Lint and typecheck |
| `npm run db:push` | Sync `prisma/schema.prisma` to the database |
| `npm run db:studio` | Open Prisma Studio |
| `npx inngest-cli@latest dev` | Local Inngest dev server (run alongside `dev`, with `INNGEST_DEV=1`) |

## Key files

- `src/actions/generation.ts`: queues songs and presigns playback URLs
- `src/inngest/functions.ts`: background job that calls Modal and stores results
- `src/lib/auth.ts`: Better Auth with the Polar checkout, portal and webhooks
- `src/env.js`: validated environment schema (copy `.env.example` to `.env.local`)
