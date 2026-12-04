# AI Music Generation SaaS

Describe a song, or write your own lyrics, and get two full-length tracks with cover art. Users sign up, spend credits on generations, buy credit packs, and publish tracks to a community feed.

The base app started from Andreas Trolle's AI music SaaS tutorial (MIT, see [LICENSE.MD](LICENSE.MD)). On top of it I load-tested a local copy, found and fixed eight billing, security and reliability bugs, and added an integration test suite. See [Reliability and security work](#reliability-and-security-work).

## Features

- Three generation modes: a free-text description, custom lyrics plus a style prompt, or described lyrics plus a style prompt. Instrumental tracks are supported.
- Every request produces two variants (guidance scale 7.5 and 15), 180 seconds long by default.
- Qwen2-7B-Instruct writes the prompt, lyrics and genre tags; ACE-Step generates the music; SDXL-Turbo draws the cover.
- Credits: each variant costs one credit. Credit packs are sold through Polar.
- Personal dashboard to play, rename and publish tracks, and a community feed with likes.

## How it works

```
Browser ── Next.js 15 (server actions, Better Auth) ── Postgres (Prisma)
                 │
                 └─ Inngest job, one per variant, one at a time per user
                        1. build the request
                        2. reserve a credit (atomic)
                        3. call the Modal GPU endpoint ── ACE-Step + Qwen2 + SDXL-Turbo on an L40S
                        4. save the S3 keys and categories (one transaction)
                                                   │
                                                   └─ audio and cover uploaded to S3
Polar ── webhook ── credits granted once per order
Cron (every 10 min) ── songs stuck in "processing" for 30 min are failed and refunded
```

| Layer    | Stack |
|----------|-------|
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, shadcn/ui |
| Auth and payments | Better Auth with the Polar plugin |
| Data     | Postgres (for example Neon) with Prisma |
| Jobs     | Inngest |
| GPU backend | Python, FastAPI endpoints on Modal |
| Storage  | AWS S3 with presigned URLs |

## Reliability and security work

I ran the production build against a local Postgres and Inngest dev server, with Modal and Polar replaced by stubs that follow their request and response formats (Modal answers after 3 s, at most 10 at a time). A load test drove the whole journey for 10 to 100 simulated users: sign up, generate, wait for both variants, fetch a play URL. It checked every response against the database, not just the status code. All numbers below are from that local copy on one laptop (i5-1240P, 16 GB RAM), not from production.

| Problem found | Fix |
|---|---|
| Two internal helpers were exported from a `"use server"` file, so anyone could call them. An anonymous request spent another user's credit and another signed a URL for any S3 key. | Helpers made private; stray `"use server"` directives removed. Public server actions went from 10 to 5, and a test pins the list. |
| A Polar outage during sign-up left a half-created user: the response was a 500 and the email could never sign up or sign in again. It happened in 1 of 100 concurrent sign-ups. | The Polar customer is synced best effort after the user is created, and failures are logged. |
| A redelivered webhook granted credits again (+20 for a 10-credit order, +30 for three parallel deliveries). | A `CreditPurchase` table keyed by Polar order id, written in the same transaction as the credit increment. |
| With one credit left, both variants were generated in 3 of 4 attempts and the balance went to -1. | The credit is reserved before generation with a conditional decrement, and refunded at most once on failure. |
| No input validation: a 900 KB description reached the GPU and was charged, and a user with 0 credits could queue 40 songs. | A zod schema for the three modes with length limits, and a credit check before queueing. |
| Songs stayed in "processing" forever after an app outage or a GPU call that never answered. | A cron job fails and refunds them after 30 minutes. A result arriving later does not override it. |
| 10 concurrent like toggles returned 7 server errors, and users could like other users' private songs. | Race-free toggle and a visibility check. |
| Password hashing in pure JavaScript blocked the event loop. | Hashing moved to `node:crypto` on the thread pool, with the same format, so existing passwords still work. |

Measured on the same local setup before and after:

| | Before | After |
|---|---|---|
| Sign-ups per second, burst of 100 | 3.7 | 26.5 |
| Health check p95 during that burst | 18.0 s | 0.15 s |
| Sign-up p50, 100-user journey | 28.8 s | 3.8 s |
| Correct journeys at 10, 25, 50 and 100 users | 100% | 100% |

Each fix has a test that failed on the original code. Not yet measured: real GPU latency, cost per song, cold start and output quality.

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

## Full setup

You need accounts on [Modal](https://modal.com), AWS (one S3 bucket), [Polar](https://polar.sh) (the sandbox works) and a Postgres database such as [Neon](https://neon.tech).

```bash
git clone https://github.com/Abhishek764/ACE-step-music-gen.git
```

### 1. GPU backend (Modal)

The Modal image installs its own Python 3.11 and every model dependency, so locally you only need the Modal CLI.

```bash
cd backend
pip install modal pydantic requests
modal setup
```

Create a Modal secret named `music-gen-secret` with the backend's AWS credentials (see [AWS policies](#aws-policies)):

```bash
modal secret create music-gen-secret \
  AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... AWS_DEFAULT_REGION=us-east-1 \
  S3_BUCKET_NAME=your-bucket
```

Deploy, then make one test generation:

```bash
modal deploy main.py
modal run main.py
```

`modal deploy` prints the URLs of the three endpoints. They require proxy auth: create a proxy auth token in your Modal workspace settings and use its key and secret as `MODAL_KEY` and `MODAL_SECRET` below.

`backend/ACE-Step` is a reference copy of the model code. The Modal image installs ACE-Step from GitHub at build time.

### 2. Frontend

```bash
cd frontend
npm install
cp .env.example .env
```

Fill in `.env`:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `BETTER_AUTH_SECRET` | A long random string |
| `MODAL_KEY`, `MODAL_SECRET` | Modal proxy auth token |
| `GENERATE_FROM_DESCRIPTION` | URL of the `generate_from_description` endpoint |
| `GENERATE_WITH_LYRICS` | URL of the `generate_with_lyrics` endpoint |
| `GENERATE_FROM_DESCRIBED_LYRICS` | URL of the `generate_with_described_lyrics` endpoint |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY_ID` | The frontend IAM user's key and secret |
| `AWS_REGION`, `S3_BUCKET_NAME` | Your bucket's region and name |
| `POLAR_ACCESS_TOKEN` | Polar organization access token |
| `POLAR_WEBHOOK_SECRET` | Secret of the Polar webhook below |

Create the tables, then start the app and the Inngest dev server in two terminals:

```bash
npm run db:push
npm run dev
```

```bash
npx inngest-cli@latest dev
```

### 3. Payments (Polar)

1. Create three one-time products in Polar for the 10, 25 and 50 credit packs.
2. Put their product ids in `frontend/src/lib/auth.ts` (checkout) and `frontend/src/server/credits.ts` (credits per pack).
3. Add a webhook pointing to `https://<your-domain>/api/auth/polar/webhooks` with the `order.paid` event. For local testing, `npm run polar-webhooks` opens an ngrok tunnel to port 3000.

The Polar client in `auth.ts` is set to `server: "sandbox"`. Switch it to `"production"` to take real payments.

## AWS policies

The backend uploads audio and covers; the frontend only signs URLs to read them.

Frontend IAM user:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::music-generation-bucket/*"
    }
  ]
}
```

Backend IAM user:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "s3:PutObject",
      "Resource": "arn:aws:s3:::music-generation-bucket/*"
    }
  ]
}
```

Replace `music-generation-bucket` with your bucket name.

## Known gaps

- A client retry after a lost response queues the song again and charges again; there is no idempotency key yet.
- The sign-in rate limit trusts `X-Forwarded-For`. Set Better Auth's trusted IP header for your host when deploying.
- The feed sends full song rows, including prompts and lyrics, to the browser.
- `npm audit` reports open advisories in `next` and `better-auth` that need major-version upgrades.

## License

MIT, see [LICENSE.MD](LICENSE.MD).
