<div align="center">

# 🎵 AI Music Generation SaaS

**Turn a sentence into a full song: vocals, lyrics and cover art included.**

Full-stack SaaS built on [ACE-Step](https://github.com/ace-step/ACE-Step), with serverless GPU inference on Modal, a durable job queue, credit-based billing and a community feed. It has been load-tested and hardened, and an integration test suite covers it.

[Live demo](https://ai-music-generation-saas-pi.vercel.app) · [Architecture](#architecture) · [Reliability work](#reliability-and-security-work) · [Quick start](#quick-start) · [Deployment](#deployment)

![Next.js](https://img.shields.io/badge/Next.js_15-000?logo=nextdotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind_v4-06B6D4?logo=tailwindcss&logoColor=white)
![Python](https://img.shields.io/badge/Python_3.11-3776AB?logo=python&logoColor=white)
![Modal](https://img.shields.io/badge/Modal-GPU-7FEE64)
![Postgres](https://img.shields.io/badge/Neon_Postgres-00E599?logo=postgresql&logoColor=white)
![Tests](https://img.shields.io/badge/tests-Vitest-6E9F18?logo=vitest&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-blue)

</div>

---

The base app started from Andreas Trolle's AI music SaaS tutorial (MIT, see [LICENSE.MD](LICENSE.MD)). On top of it I load-tested a local copy, found and fixed eight billing, security and reliability bugs, added an integration test suite, and made the stack deployable end to end on Vercel, Neon and Modal.

## Features

| | |
|---|---|
| 🎼 **Three generation modes** | Describe a whole song, give a style prompt + your own lyrics, or a style prompt + a lyrics *description*. Instrumental tracks are supported. |
| 🎚️ **Two variants per request** | Guidance scale 7.5 and 15, 180 seconds long by default |
| 🧠 **LLM-written lyrics & prompts** | Qwen2-7B-Instruct writes the ACE-Step tags, the structured lyrics and the genre categories |
| 🖼️ **AI cover art** | SDXL-Turbo renders an album cover for every track |
| ⚡ **Serverless GPUs** | Inference runs on Modal L40S GPUs that scale to zero |
| 📬 **Durable queue** | Inngest runs one job per variant, one at a time per user, with automatic refunds on failure |
| 💳 **Credits & payments** | Each variant costs one credit, and credit packs are sold through Polar.sh |
| 👤 **Auth** | Email/password via Better Auth |
| 🎧 **Community feed** | Play, rename and publish tracks, browse trending songs by category, and like them |

## Architecture

```mermaid
flowchart LR
    U[Browser] -->|Server Action| N[Next.js on Vercel]
    N -->|create Song rows| DB[(Neon Postgres)]
    N -->|generate-song-event| I[Inngest]
    I -->|step.run / step.fetch| N
    I -->|POST + Modal proxy auth| M[Modal GPU<br/>ACE-Step · Qwen2 · SDXL-Turbo]
    M -->|upload .wav + .png| S[(S3-compatible storage)]
    N -->|presigned URLs| S
    P[Polar.sh] -->|order.paid webhook| N
    C[Inngest cron] -->|fail + refund stuck songs| DB
```

1. The user submits a request on `/create`. A server action validates it, checks credits, stores two `Song` rows and emits one Inngest event per variant.
2. The Inngest job builds the request and **reserves a credit atomically** (conditional decrement) before calling the GPU.
3. Modal writes lyrics and a prompt with Qwen2 when needed, generates audio with ACE-Step, renders a cover with SDXL-Turbo, uploads both to storage and returns the object keys plus categories.
4. The keys and categories are saved in one transaction. A failed run marks the song `failed` and refunds the credit, at most once.
5. A cron job runs every 10 minutes and fails and refunds songs that have been stuck in `processing` for 30 minutes.
6. Polar's `order.paid` webhook grants credits once per order, keyed by order id.

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | Next.js 15 (App Router, Server Actions), React 19, TypeScript, Tailwind CSS v4, shadcn/ui, Zustand |
| Auth & billing | Better Auth, Polar.sh (`@polar-sh/better-auth`) |
| Data | Prisma, Neon Postgres |
| Queue | Inngest |
| Storage | Any S3-compatible store (AWS S3 or Neon Object Storage) |
| Inference | Python, FastAPI endpoints on Modal, ACE-Step v1 3.5B, Qwen2-7B-Instruct, SDXL-Turbo |
| Tests | Vitest integration tests against a real Postgres |

## Reliability and security work

I ran the production build against a local Postgres and Inngest dev server, with Modal and Polar replaced by stubs that follow their request and response formats (Modal answers after 3 s, at most 10 at a time). A load test drove the whole journey for 10 to 100 simulated users: sign up, generate, wait for both variants, fetch a play URL. It checked every response against the database, not just the status code. All numbers below come from that local copy on one laptop (i5-1240P, 16 GB RAM), not from production.

| Problem found | Fix |
|---|---|
| Two internal helpers were exported from a `"use server"` file, so anyone could call them. An anonymous request spent another user's credit, and another signed a URL for any S3 key. | The helpers were made private and the stray `"use server"` directives removed. Public server actions went from 10 to 5, and a test pins the list. |
| A Polar outage during sign-up left a half-created user: the response was a 500 and the email could never sign up or sign in again. It happened in 1 of 100 concurrent sign-ups. | The Polar customer is now synced on a best-effort basis after the user is created, and failures are logged. |
| A redelivered webhook granted credits again (+20 for a 10-credit order, +30 for three parallel deliveries). | A `CreditPurchase` table keyed by Polar order id, written in the same transaction as the credit increment. |
| With one credit left, both variants were generated in 3 of 4 attempts and the balance went to -1. | The credit is reserved before generation with a conditional decrement, and refunded at most once on failure. |
| No input validation: a 900 KB description reached the GPU and was charged, and a user with 0 credits could queue 40 songs. | A zod schema for the three modes with length limits, and a credit check before queueing. |
| Songs stayed in "processing" forever after an app outage, or when a GPU call never answered. | A cron job fails and refunds them after 30 minutes, and a result that arrives later doesn't override it. |
| 10 concurrent like toggles returned 7 server errors, and users could like other users' private songs. | A race-free toggle and a visibility check. |
| Password hashing in pure JavaScript blocked the event loop. | Hashing moved to `node:crypto` on the thread pool. The hash format is unchanged, so existing passwords still work. |

Measured on the same local setup before and after:

| | Before | After |
|---|---|---|
| Sign-ups per second, burst of 100 | 3.7 | 26.5 |
| Health check p95 during that burst | 18.0 s | 0.15 s |
| Sign-up p50, 100-user journey | 28.8 s | 3.8 s |
| Correct journeys at 10, 25, 50 and 100 users | 100% | 100% |

Each fix has a test that failed on the original code. Not yet measured: real GPU latency, cost per song, cold start and output quality.

## Project structure

```
.
├── backend/
│   ├── main.py             # Modal app: GPU class + 3 authenticated web endpoints
│   ├── setup_models.py     # CPU-only jobs: pre-download weights, check storage
│   ├── prompts.py          # LLM prompt templates for tags and lyrics
│   ├── requirements.txt    # Pinned inference dependencies
│   └── ACE-Step/           # Vendored ACE-Step source, installed into the Modal image
└── frontend/
    ├── prisma/schema.prisma
    ├── test/               # Vitest integration tests
    └── src/
        ├── actions/        # Public server actions (generate, publish, like, rename)
        ├── app/            # Routes: feed, /create, /auth, /api/auth, /api/inngest
        ├── components/     # UI, sidebar, track list, player
        ├── inngest/        # Queue client, generate-song job, stale-song cron
        ├── lib/            # Better Auth config, password hashing, request schema
        ├── server/         # Server-only helpers: credits, S3 signing, Polar sync
        └── env.js          # Typed, validated environment variables
```

## Run the tests

The integration tests need only Node.js and an empty Postgres database. They never touch Modal, Polar or S3.

```bash
cd frontend
npm install
createdb musicgen_test   # or any empty Postgres database
DATABASE_URL=postgresql://localhost/musicgen_test npx prisma db push
TEST_DATABASE_URL=postgresql://localhost/musicgen_test npm test
```

The 32 tests cover sign-up during a Polar outage, webhook redelivery, credit races, request validation, likes, stale-song recovery, password hashing and the list of exposed server actions.

## Quick start

### Prerequisites

- Node.js 20+ and Python 3.11+
- Accounts: [Modal](https://modal.com) (GPUs need a payment method on file), [Neon](https://neon.tech) or any Postgres, [Inngest](https://inngest.com), [Polar](https://polar.sh) (the sandbox works)
- An S3-compatible bucket: AWS S3, or a Neon Object Storage bucket in the same project as your database

### 1. Clone

```bash
git clone https://github.com/Abhishek764/ACE-step-music-gen.git
cd ACE-step-music-gen
```

### 2. Backend (Modal)

The Modal image builds its own Python 3.11 environment with every model dependency, so locally you only need the Modal CLI.

```bash
cd backend
pip install modal pydantic requests
modal setup
```

Create the secret the GPU workers use for storage. Omit `S3_ENDPOINT_URL` when you use AWS S3.

```bash
modal secret create music-gen-secret \
  AWS_ACCESS_KEY_ID=... \
  AWS_SECRET_ACCESS_KEY=... \
  AWS_REGION=us-east-1 \
  S3_BUCKET_NAME=music-generation-bucket \
  S3_ENDPOINT_URL=https://<your-s3-compatible-endpoint>
```

Run the one-off setup jobs. They don't need a GPU: the first checks storage, and the second caches about 30 GB of weights in Modal volumes so GPU cold starts stay short.

```bash
modal run setup_models.py::check_storage
modal run setup_models.py::download_models
```

Deploy the endpoints and note the three URLs Modal prints:

```bash
modal deploy main.py
```

The endpoints require proxy auth. Create a proxy auth token in the Modal workspace settings and use its key and secret as `MODAL_KEY` and `MODAL_SECRET`.

### 3. Frontend

```bash
cd frontend
npm install
cp .env.example .env.local   # fill in the values below
npm run db:push              # create the tables
npm run dev
```

In a second terminal, start the local Inngest dev server, and set `INNGEST_DEV=1` in `.env.local`:

```bash
npx inngest-cli@latest dev
```

Open <http://localhost:3000>.

### 4. Payments (Polar)

1. Create three one-time products in Polar for the 10, 25 and 50 credit packs.
2. Put their product ids in `frontend/src/lib/auth.ts` (checkout) and `frontend/src/server/credits.ts` (credits per pack).
3. Add a webhook to `https://<your-domain>/api/auth/polar/webhooks` with the `order.paid` event. For local testing, `npm run polar-webhooks` opens an ngrok tunnel to port 3000.

The Polar client in `auth.ts` uses `server: "sandbox"`. Switch it to `"production"` to take real payments.

### Environment variables

| Variable | Description |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `BETTER_AUTH_SECRET` | Random string of 32+ characters (`openssl rand -hex 32`) |
| `BETTER_AUTH_URL` | Public base URL, e.g. `http://localhost:3000` |
| `MODAL_KEY` / `MODAL_SECRET` | Modal proxy auth token |
| `GENERATE_FROM_DESCRIPTION` | URL of the `generate_from_description` endpoint |
| `GENERATE_WITH_LYRICS` | URL of the `generate_with_lyrics` endpoint |
| `GENERATE_FROM_DESCRIBED_LYRICS` | URL of the `generate_with_described_lyrics` endpoint |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY_ID` | Storage credentials with read access, used to sign play URLs |
| `AWS_REGION` | Storage region |
| `S3_BUCKET_NAME` | Bucket name |
| `S3_ENDPOINT_URL` | *Optional.* Custom S3-compatible endpoint; leave it empty for AWS S3 |
| `POLAR_ACCESS_TOKEN` | Polar organisation access token |
| `POLAR_WEBHOOK_SECRET` | Polar webhook signing secret |
| `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY` | Inngest Cloud keys (production only) |
| `INNGEST_DEV` | Set to `1` locally to use the Inngest dev server |

## Deployment

**Backend:** `modal deploy backend/main.py`

**Frontend (Vercel):**

```bash
cd frontend
vercel link
vercel env add <NAME> production       # repeat for every variable above
vercel deploy --prod
```

Then, against your production URL:

1. Apply the schema to the production database: `DATABASE_URL=... npx prisma db push`.
2. Register the Inngest functions: `curl -X PUT https://<app>.vercel.app/api/inngest`, or install the Inngest Vercel integration.
3. Point the Polar webhook at `https://<app>.vercel.app/api/auth/polar/webhooks`.
4. Set `BETTER_AUTH_URL` to the production URL.

## Storage policies (AWS S3)

The backend uploads audio and covers. The frontend only signs URLs to read them.

```jsonc
// Frontend user
{ "Version": "2012-10-17", "Statement": [
  { "Effect": "Allow", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::music-generation-bucket/*" } ] }

// Backend (Modal) user
{ "Version": "2012-10-17", "Statement": [
  { "Effect": "Allow", "Action": ["s3:PutObject", "s3:GetObject"], "Resource": "arn:aws:s3:::music-generation-bucket/*" } ] }
```

Replace `music-generation-bucket` with your bucket name.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Songs stay `queued` | Inngest isn't receiving events. Locally, run the dev server with `INNGEST_DEV=1`. In production, check the keys and re-sync `/api/inngest`. |
| Songs go `failed` right away | The Modal endpoint rejected the call. Check that `MODAL_KEY`/`MODAL_SECRET` have no stray spaces and the endpoint URLs match `modal deploy`. |
| `Please add a payment method to use … GPU functions` | Modal needs a card on file before GPU functions can run. |
| Very slow first generation | The weights aren't cached. Run `modal run setup_models.py::download_models`. |
| Credits not added after a purchase | The Polar webhook URL or secret is wrong. |

## Known gaps

- If a response is lost and the client retries, the song is queued and charged again; there is no idempotency key yet.
- The sign-in rate limit trusts `X-Forwarded-For`. Set Better Auth's trusted IP header for your host when you deploy.
- The feed sends full song rows to the browser, including prompts and lyrics.

## Acknowledgements

- [ACE-Step](https://github.com/ace-step/ACE-Step) by ACE Studio & StepFun (Apache 2.0)
- [Qwen2](https://huggingface.co/Qwen/Qwen2-7B-Instruct) and [SDXL-Turbo](https://huggingface.co/stabilityai/sdxl-turbo)
- Original tutorial app by Andreas Trolle (MIT)

## License

MIT, see [LICENSE.MD](LICENSE.MD).
