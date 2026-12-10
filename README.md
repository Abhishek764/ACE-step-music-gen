<div align="center">

# 🎵 AI Music Generation SaaS

**Turn a sentence into a full song: vocals, lyrics and cover art included.**

Full-stack SaaS built on [ACE-Step](https://github.com/ace-step/ACE-Step), with serverless GPU inference on Modal, a durable job queue, credit-based billing and a community feed.

[Live demo](https://ai-music-generation-saas-pi.vercel.app) · [Architecture](#architecture) · [Quick start](#quick-start) · [Deployment](#deployment)

![Next.js](https://img.shields.io/badge/Next.js_15-000?logo=nextdotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind_v4-06B6D4?logo=tailwindcss&logoColor=white)
![Python](https://img.shields.io/badge/Python_3.11-3776AB?logo=python&logoColor=white)
![Modal](https://img.shields.io/badge/Modal-GPU-7FEE64)
![Postgres](https://img.shields.io/badge/Neon_Postgres-00E599?logo=postgresql&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-blue)

</div>

---

## Features

| | |
|---|---|
| 🎼 **Three generation modes** | Describe a whole song, give a style prompt + your own lyrics, or a style prompt + a lyrics *description* |
| 🧠 **LLM-written lyrics & prompts** | Qwen2-7B-Instruct turns plain descriptions into ACE-Step tags and structured lyrics |
| 🖼️ **AI cover art** | SDXL-Turbo renders an album cover for every track |
| 🏷️ **Auto-categorisation** | Each song gets genre tags generated from its description |
| 🎸 **Instrumental mode** | Skip vocals entirely |
| ⚡ **Serverless GPUs** | Inference runs on Modal L40S GPUs that scale to zero |
| 📬 **Durable queue** | Inngest runs generation jobs in the background with per-user concurrency and failure handling |
| 💳 **Credits & payments** | Credit packs sold through Polar.sh; credits are only deducted on success |
| 👤 **Auth** | Email/password via Better Auth |
| 🎧 **Community feed** | Publish tracks, browse trending songs by category, like and play them in a persistent player |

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
```

1. The user submits a request on `/create`. A server action stores two `Song` rows (guidance scale 7.5 and 15) and emits an Inngest event for each.
2. The Inngest function checks credits, marks the song `processing` and calls the matching Modal endpoint.
3. Modal writes lyrics/prompt with Qwen2 if needed, generates audio with ACE-Step, renders a cover with SDXL-Turbo, uploads both to storage and returns the object keys plus categories.
4. Inngest saves the result, links the categories and deducts one credit. A failed run marks the song `failed` and costs nothing.
5. The UI plays audio and shows covers through short-lived presigned URLs.

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | Next.js 15 (App Router, Server Actions), React 19, TypeScript, Tailwind CSS v4, shadcn/ui, Zustand |
| Auth & billing | Better Auth, Polar.sh (`@polar-sh/better-auth`) |
| Data | Prisma, Neon Postgres |
| Queue | Inngest |
| Storage | Any S3-compatible store (AWS S3 or Neon Object Storage) |
| Inference | Python, FastAPI endpoints on Modal, ACE-Step v1 3.5B, Qwen2-7B-Instruct, SDXL-Turbo |

## Project structure

```
.
├── backend/
│   ├── main.py             # Modal app: GPU class + 3 authenticated web endpoints
│   ├── setup_models.py     # CPU-only jobs: pre-download weights, check storage
│   ├── prompts.py          # LLM prompt templates for tags and lyrics
│   ├── requirements.txt    # Pinned inference dependencies
│   └── ACE-Step/           # Vendored ACE-Step source
└── frontend/
    ├── prisma/schema.prisma
    └── src/
        ├── actions/        # Server actions (generate, publish, like, rename)
        ├── app/            # Routes: feed, /create, /auth, /api/auth, /api/inngest
        ├── components/     # UI, sidebar, track list, player
        ├── inngest/        # Queue client and the generate-song function
        ├── lib/            # Better Auth server/client config (with Polar)
        └── env.js          # Typed, validated environment variables
```

## Quick start

### Prerequisites

- Node.js 20+ and Python 3.11+
- Accounts: [Modal](https://modal.com) (with a payment method, required for GPUs), [Neon](https://neon.tech), [Inngest](https://inngest.com), [Polar](https://polar.sh) (sandbox works)
- An S3-compatible bucket (AWS S3, or a Neon Object Storage bucket)

### 1. Clone

```bash
git clone https://github.com/Abhishek764/ACE-step-music-gen.git
cd ACE-step-music-gen
```

### 2. Backend (Modal)

```bash
cd backend
pip install modal
modal setup
```

Create the secret the GPU workers use for storage. Omit `S3_ENDPOINT_URL` when using AWS S3.

```bash
modal secret create music-gen-secret \
  AWS_ACCESS_KEY_ID=... \
  AWS_SECRET_ACCESS_KEY=... \
  AWS_REGION=us-east-1 \
  S3_BUCKET_NAME=music-generation-bucket \
  S3_ENDPOINT_URL=https://<your-s3-compatible-endpoint>
```

Run the one-off setup jobs. They are CPU-only: the first checks storage, the second caches about 30 GB of weights in Modal volumes so GPU cold starts stay short.

```bash
modal run setup_models.py::check_storage
modal run setup_models.py::download_models
```

Deploy the endpoints and note the three URLs Modal prints:

```bash
modal deploy main.py
```

Create a **proxy auth token** in the Modal dashboard (Settings → Proxy Auth Tokens). The frontend sends it as `Modal-Key` / `Modal-Secret`.

### 3. Frontend

```bash
cd frontend
npm install
cp .env.example .env.local   # fill in the values below
npx prisma db push           # create tables
npm run dev
```

In a second terminal, start the local Inngest dev server and set `INNGEST_DEV=1` in `.env.local`:

```bash
npx inngest-cli@latest dev
```

Open <http://localhost:3000>.

### Environment variables

| Variable | Description |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `BETTER_AUTH_SECRET` | Random 32+ char string (`openssl rand -hex 32`) |
| `BETTER_AUTH_URL` | Public base URL, e.g. `http://localhost:3000` |
| `MODAL_KEY` / `MODAL_SECRET` | Modal proxy auth token |
| `GENERATE_FROM_DESCRIPTION` | URL of the `generate_from_description` endpoint |
| `GENERATE_WITH_LYRICS` | URL of the `generate_with_lyrics` endpoint |
| `GENERATE_FROM_DESCRIBED_LYRICS` | URL of the `generate_with_described_lyrics` endpoint |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY_ID` | Storage credentials with read access (used to presign URLs) |
| `AWS_REGION` | Storage region |
| `S3_BUCKET_NAME` | Bucket name |
| `S3_ENDPOINT_URL` | *Optional.* Custom S3-compatible endpoint; leave empty for AWS S3 |
| `POLAR_ACCESS_TOKEN` | Polar organisation access token |
| `POLAR_WEBHOOK_SECRET` | Polar webhook signing secret |
| `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY` | Inngest Cloud keys (production only) |
| `INNGEST_DEV` | Set to `1` locally to use the Inngest dev server |

Polar product IDs and credit amounts live in [`frontend/src/lib/auth.ts`](frontend/src/lib/auth.ts). Replace them with your own products.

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

1. Register the Inngest functions: `curl -X PUT https://<app>.vercel.app/api/inngest` (or install the Inngest Vercel integration).
2. In Polar, add a webhook to `https://<app>.vercel.app/api/auth/polar/webhooks` with the `order.paid` event.
3. Set `BETTER_AUTH_URL` to the production URL.

## Storage policies (AWS S3)

If you use AWS S3, give the frontend user `s3:GetObject` and `s3:ListBucket`, and the Modal worker `s3:PutObject` too:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["s3:PutObject", "s3:GetObject"], "Resource": "arn:aws:s3:::music-generation-bucket/*" },
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::music-generation-bucket" }
  ]
}
```

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Songs stay `queued` | Inngest isn't receiving events. Locally, run the dev server with `INNGEST_DEV=1`. In production, check the keys and re-sync `/api/inngest`. |
| Songs go `failed` right away | The Modal endpoint rejected the call. Check that `MODAL_KEY`/`MODAL_SECRET` have no stray spaces and the endpoint URLs match `modal deploy`. |
| `Please add a payment method to use … GPU functions` | Modal needs a card on file before GPU functions can run. |
| Very slow first generation | Weights weren't cached. Run `modal run setup_models.py::download_models`. |
| Credits not added after purchase | The Polar webhook URL or secret is wrong. |

## Acknowledgements

- [ACE-Step](https://github.com/ace-step/ACE-Step) by ACE Studio & StepFun (Apache 2.0)
- [Qwen2](https://huggingface.co/Qwen/Qwen2-7B-Instruct) and [SDXL-Turbo](https://huggingface.co/stabilityai/sdxl-turbo)

## License

[MIT](LICENSE.MD)
