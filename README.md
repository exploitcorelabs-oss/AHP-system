# A-health Platform (AHP)

A-health is a proactive digital health platform for Tanzania. It connects patients with verified clinicians, follows them up after a consultation, tracks medication adherence, handles emergencies, and supports public-health surveillance. It is built to work where connectivity is unreliable and a smartphone cannot be assumed: patients can reach it over USSD and SMS as well as the web, and offline writes replay when a phone reconnects.

The system targets five gaps identified in the *African Digital Health Ecosystem* blueprint (see `docs/`): facility overburden, unemployed clinicians, the follow-up void, medication misuse, and late pathology discovery.

> **Status (December 2026):** the platform is deployed and running on a VPS. The backend is feature-complete against its API contract, all 25 services and the unified web app type-check cleanly, and every service's test suite passes against a fresh database. The repository now carries a production image, a Compose stack with HTTPS, a CI pipeline and an `.env.example`. What remains is [production hardening](#production-hardening): connecting the real SMS, USSD and mobile money providers, object storage, backups, monitoring and the compliance approvals.

---

## Contents

1. [What the system does](#what-the-system-does)
2. [Functionalities by module](#functionalities-by-module)
3. [Web application](#web-application)
4. [Architecture](#architecture)
5. [Repository layout](#repository-layout)
6. [Running locally](#running-locally)
7. [Deployment](#deployment)
8. [Configuration reference](#configuration-reference)
9. [System review findings](#system-review-findings)

---

## What the system does

In one sentence: a patient describes a problem (on the web, or by USSD/SMS from a basic phone), the platform triages it with versioned clinical rules, offers it to a matching available clinician within an SLA, runs the consultation as a secure care thread, and then keeps following the patient up with scheduled check-ins, dose reminders, and deviation alerts.

Around that core loop the platform provides:

- **Access for everyone:** web, USSD and SMS channels, plus an offline sync feed for mobile clients, all calling the same business logic.
- **Care delivery:** clinician verification and scheduling, appointments, consultations, messaging (real-time over WebSockets), prescriptions, and investigation orders.
- **Continuity of care:** follow-up cycles, check-ins, adherence tracking, and family doctor subscriptions.
- **Clinical support:** emergency reporting and ambulance dispatch, pharmacy dispensing with one-time codes, diagnostics with critical-value flagging, connected devices with fall and collision alerts, prevention (risk scores, vaccinations, screening), and an advisory AI assistant that never diagnoses or prescribes.
- **Money:** mobile money (M-Pesa, Tigo Pesa, Airtel Money), card and cash payments, refunds, and insurance coverage checks and claims.
- **Platform and public health:** ratings and incident reports, clinician communities and second opinions, multilingual (Swahili-first) education content, ethics-gated research datasets, disease-trend surveillance, and a facility directory.
- **Trust and compliance:** role-based access control, a hash-chained append-only audit log, consent grants, and PII redaction in logs, designed with Tanzania's Personal Data Protection Act in mind.

---

## Functionalities by module

Each module is an independent Express service with its own routes, tests and port. The full API contract is in `a-health-api-v1.yaml` (OpenAPI 3.1).

### Care delivery

| Service | Port | What it does |
|---|---|---|
| `auth` | 4001 | Registration, phone OTP, login with lockout, JWT access and refresh tokens with rotation, password lifecycle, roles. |
| `patient` | 4002 | Patient profiles, dependants (guardian accounts), consent grants. |
| `doctor` | 4003 | Clinician profiles and verification, availability, bookable slots. |
| `appointment` | 4004 | Booking a slot as a scheduled route into a consultation. |
| `consultation` | 4005 | Rule-based triage engine, clinician matching and offer fan-out, SLA worker (emergency 3 min, urgent 15 min, routine 2 h), care threads, clinician queue, prescriptions. |
| `messaging` | 4006 | Thread-scoped messages with attachments, real-time delivery over WebSocket, SMS fallback when a message is not read in time. |
| `followup` | 4007 | Follow-up cycles, scheduled check-ins, deviation detection, adherence logs and precomputed dose reminders. |
| `notification` | 4008 | Outbound notification queue: SMS, email (SMTP) and push (browser Web Push, Expo for the mobile app), routed per recipient, with retries, a dispatch worker and Swahili-first templates. |

### Clinical support

| Service | Port | What it does |
|---|---|---|
| `ai` | 4009 | Registry of AI models, advisory chat with red-flag escalation, triage suggestions, voice-note transcription. Runs on a deterministic rule-based stub by default. |
| `emergency` | 4010 | Emergency requests, transport-unit registry, nearest-unit dispatch within a radius, transport tracking. |
| `pharmacy` | 4011 | Medication search, pharmacies, time-limited dispense codes, dispensing records. |
| `payment` | 4012 | Payment intents for M-Pesa, Tigo Pesa and Airtel Money, card and cash, signed provider webhooks, refunds. |
| `diagnostics` | 4013 | Investigation orders and results, server-side critical-value flagging. |
| `devices` | 4023 | Wearables and vehicle sensors, telemetry ingestion, fall and collision alerts. |
| `prevention` | 4024 | Risk scores, vaccination records, screening programmes and invitations. |

### Platform and community

| Service | Port | What it does |
|---|---|---|
| `quality` | 4014 | Consultation ratings, incident reports. |
| `families` | 4015 | One-family-one-doctor subscriptions (GP plus OB/GYN). |
| `education` | 4016 | Multilingual health articles, clinician-reviewed before publishing. |
| `network` | 4017 | Professional communities, case discussions, second opinions. |
| `insurance` | 4018 | Coverage checks and claims. |
| `research` | 4019 | De-identified aggregate datasets behind ethics-approved queries. |
| `surveillance` | 4020 | Disease trend rollups, outbreak signal reporting. |
| `facilities` | 4025 | Facility directory, departments, queue status. |

### Access and sync

| Service | Port | What it does |
|---|---|---|
| `gateway` | 4021 | USSD and SMS bridge for basic phones. Mints a short-lived internal token and calls the same endpoints the web app calls. |
| `sync` | 4022 | Offline change feed and replay of queued writes using their original idempotency keys. |

### How notifications are delivered

Producers never choose a channel. A service writes a `notification_logs` row with channel `app` (or the notification service's own `enqueue()` is called), and the dispatcher routes it per recipient:

- **SMS** always, because it is the only channel a feature phone has.
- **Push** to every browser or phone the person has subscribed, sent at once. Clinicians turn it on per browser under Settings; the planned mobile app registers an Expo token.
- **Email** to anyone with an address on file.

For new-message notifications, SMS and email wait `MESSAGE_SMS_GRACE_SECONDS` (3 minutes by default) and are dropped if the message was read in the meantime. Push and email copy carries no clinical detail, since lock screens and inboxes are read by others. Subscriptions a push service reports as gone are revoked automatically, and signing out of the web app unsubscribes that browser, so a shared ward computer does not keep receiving the previous user's notifications.

### Shared packages

| Package | What it provides |
|---|---|
| `packages/api` | OpenAPI contract, linting, generated TypeScript types. |
| `packages/database` | Prisma schema (72 models), migrations, client singleton. |
| `packages/http` | Service bootstrap (Helmet, JSON parsing, request ids, `/health`), auth guards, errors, hash-chained audit log, pagination, idempotency, cross-service events over Postgres `LISTEN/NOTIFY`. |
| `packages/logger` | Structured JSON logger with PII redaction. |
| `packages/config`, `types`, `ui`, `utils` | Shared constants, types, UI components and helpers for the front ends. |

---

## Web application

`apps/web` is the unified Next.js 14 staff application (port 3000). It uses NextAuth for sessions and a server-side BFF (`/bff/*`) so access tokens never reach the browser.

| Area | Role | Main screens |
|---|---|---|
| `/doctor/*` | `clinician` | Queue, case view and closing, patient record, appointments and slots, diagnostics, follow-up, pharmacy, families, network and second opinions, education, AI assistant. |
| `/admin/*` | `platform_admin` | Dashboard, emergencies, devices, clinician verification, facilities, incidents, payments, triage rules, settings. |
| `/analytics/*` | `platform_admin` | Dashboard, surveillance, research queries. |
| `/patient/*` | patient | Consultation intake, records, follow-up, medications, appointments, emergency, family, learning, coverage. Several of these are partly wired; see `docs/APPLICATION-COVERAGE.md`. |

The older separate apps (`apps/doctor-admin` on 3100, `apps/admin` on 3200, `apps/analytics` on 3300) are kept as fallbacks. See `docs/UNIFIED-WEB-APP.md`.

**Not built yet:** a native mobile app with an offline queue UI, a pharmacist dispensing UI, a full patient slot-picker, a consent-management screen, and patient emergency-contact management (no API for it yet).

---

## Architecture

| | |
|---|---|
| **Runtime** | Node 22, TypeScript 5.9 (ESM), pnpm 10 workspaces, Turborepo |
| **Services** | 25 Express services, one per domain, each with its own port and tests |
| **Front end** | Next.js 14, React 18, NextAuth 4, Tailwind |
| **Data** | One PostgreSQL 16 database via Prisma (72 models, 12 migrations) |
| **Events** | Postgres `LISTEN/NOTIFY` (`ahealth_events` channel); no separate message broker |
| **Real-time** | WebSocket server in `messaging` with short-lived tickets |
| **Contract** | OpenAPI 3.1, 119 paths |

Design principles that matter for deployment:

- **One implementation of the business rules.** USSD, SMS and offline replay call the same authenticated HTTP endpoints as the web app.
- **Server-computed clinical judgements.** Triage urgency, follow-up deviations and critical lab values are computed server-side from versioned rules.
- **Honest data.** Where a real data source is not wired yet (outbreak forecasts, live facility queues), the API returns `null` or an empty list rather than an estimate.
- **Fail closed in production.** With `NODE_ENV=production`, services refuse to start if SMS or mobile money are still on the console stub, or if OTP echo is enabled.

---

## Repository layout

```
apps/           web (unified staff app), doctor-admin, admin, analytics
services/       25 backend services
packages/       api, database, http, logger, config, types, ui, utils
docs/           Blueprint, system analysis and design, integration and coverage reports
scripts/        Local start/stop/status scripts, staff demo seeding
infrastructure/ Caddyfile (HTTPS reverse proxy)
.github/        CI workflow
a-health-api-v1.yaml      OpenAPI contract
Dockerfile                Production image (all services and the web app)
docker-compose.prod.yml   Production stack: Postgres, migrations, services, web, Caddy
.env.example              Every production setting, with placeholders
Dockerfile.dev            Development image
docker-compose.dev.yml    Development stack
*.sh (repo root)          Scaffolding, schema and fix scripts from development history
```

---

## Running locally

Prerequisites: Node 22, pnpm 10 (`corepack enable`), Docker.

```bash
pnpm install

# Start PostgreSQL
docker compose -f docker-compose.dev.yml up -d postgres

# Apply migrations
pnpm --filter @a-health/database exec prisma migrate deploy

# Run every service
docker compose -f docker-compose.dev.yml up --build

# Run the unified web app on http://localhost:3000
bash dev-web.sh web
```

Run or check a single service:

```bash
pnpm --filter @a-health/consultation dev
pnpm --filter @a-health/consultation exec tsc --noEmit
pnpm --filter @a-health/consultation test
```

Run both the type check and the tests: the test runner strips types without checking them.

Contract:

```bash
pnpm --filter @a-health/api lint       # validate the OpenAPI document
pnpm --filter @a-health/api generate   # regenerate TypeScript types
```

Integration tests run against a live development database and refuse to run outside one. `docs/LOCAL-INTEGRATION.md` describes the isolated `ahealth_test` database setup.

---

## Deployment

The system runs on a VPS today. The setup that runs it is now in this repository too, so a new server, or a rebuilt one, can be brought up from the repo alone.

### How it runs

| Piece | What it does |
|---|---|
| `Dockerfile` | One production image for all 25 services and the web app: frozen `pnpm install`, Prisma client generated and the Next.js app built at image build time, `NODE_ENV=production`, runs as the non-root `node` user. |
| `docker-compose.prod.yml` | PostgreSQL 16 with a persistent volume, a one-shot `migrate` job (`prisma migrate deploy`) that every service waits for, the 25 services, the web app, and Caddy. Containers restart automatically and logs are rotated. Only Caddy publishes ports. |
| `infrastructure/Caddyfile` | Automatic Let's Encrypt HTTPS. `WEB_DOMAIN` serves the web app. `API_DOMAIN` exposes only what outside parties must reach: USSD/SMS callbacks (`/gateway/*`), mobile money webhooks (`/payments/webhooks/*`) and the realtime socket (`/realtime`). Every other API stays on the private Docker network. |
| `.env.example` | Every setting the stack reads, grouped and commented. |
| `.github/workflows/ci.yml` | On every push and pull request: contract lint, migrations on a throwaway Postgres, type-check and tests for each service in parallel, web app type-check and build, and a production image build. |

Bringing it up on a server with Docker installed:

```bash
cp .env.example .env        # fill in every value; generate secrets with: openssl rand -base64 48
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps
```

Updating after a merge:

```bash
git pull
docker compose -f docker-compose.prod.yml up -d --build   # migrations run before services restart
```

Two settings to know about:

- With `NODE_ENV=production`, services refuse to start while `SMS_PROVIDER` or `MOBILE_MONEY_PROVIDER` is `console`, or while `OTP_ECHO_IN_RESPONSE` is on. That is deliberate: a production system that silently sends no OTPs or takes no payments is worse than one that won't start.
- Cross-service events use Postgres `LISTEN/NOTIFY`, which needs session-level connections. If PgBouncer is ever put in front of Postgres, run it in session mode.

This stack was tested end to end from a clean machine: the image builds, migrations apply, all services report healthy on `/health` with the database connected, the web app is served through Caddy, gateway callbacks without a valid signature are rejected, and internal APIs return 404 from the public side.

### Production hardening

Everything below is still outside the repository and needs to be provisioned, contracted or configured. Items are grouped by priority.

#### 1. Third-party providers (Tanzania)

Each of these is still a console stub in code. There is one adapter seam for each, so wiring one is a thin adapter plus credentials, not a change to business logic.

| Provider | Used by | What to obtain | Config |
|---|---|---|---|
| **SMS aggregator** | `notification`, OTP in `auth`, SMS fallback in `messaging` | Account, API key, approved sender ID (`A-HEALTH`), TCRA-compliant setup. Options include Africa's Talking, Beem Africa, NextSMS, Twilio. The generic `http` provider may need a small adapter for the chosen vendor's payload. | `SMS_PROVIDER=http`, `SMS_GATEWAY_URL`, `SMS_GATEWAY_KEY`, `SMS_SENDER_ID` |
| **USSD short code + aggregator** | `gateway` | A USSD short code leased through an aggregator or operator (Vodacom, Tigo/Yas, Airtel, Halotel), with callbacks pointed at `https://API_DOMAIN/gateway/ussd/session`. | `GATEWAY_SHARED_SECRET` |
| **Mobile money** | `payment` | Merchant accounts and API access for M-Pesa (Vodacom), Tigo Pesa / Mixx by Yas and Airtel Money, or one aggregator such as Selcom, AzamPay, ClickPesa or DPO. Webhooks go to `https://API_DOMAIN/payments/webhooks/<provider>`. | `MOBILE_MONEY_PROVIDER=http`, `MOBILE_MONEY_GATEWAY_URL`, `MOBILE_MONEY_GATEWAY_KEY`, `WEBHOOK_SECRET_MPESA`, `WEBHOOK_SECRET_TIGO_PESA`, `WEBHOOK_SECRET_AIRTEL_MONEY` |
| **Email (SMTP)** | `notification` | A transactional mail account with a verified sending domain (SPF, DKIM, DMARC on the domain). Amazon SES, SendGrid, Mailgun, Postmark or Brevo all offer SMTP. Until set, email is off and SMS carries every notification. | `EMAIL_PROVIDER=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`, `APP_BASE_URL` |
| **Web push keys** | `notification`, web app | No account needed: generate one VAPID key pair with `npx web-push generate-vapid-keys` and keep it for good. Browser push needs the web app on HTTPS. | `PUSH_PROVIDER=live`, `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_SUBJECT` |
| **Card payments** | `payment` | Card acquirer or payment gateway (for example DPO, Selcom, Flutterwave, Pesapal). | Adapter not yet written |

#### 2. Infrastructure

| Need | Why | Suggested options |
|---|---|---|
| **Database backups** | Health records are regulated data, and Postgres currently lives in a Docker volume on the same VPS. Needs scheduled encrypted dumps off the server and a tested restore, or a move to managed Postgres with point-in-time recovery. | `pg_dump` cron to S3-compatible storage, pgBackRest, WAL-G, or a managed database |
| **Object storage** | Messages and voice notes carry an `attachment_key`, and transcription takes an `audioKey`, but there is no storage or upload service yet. Needed for images, documents and voice notes, with signed-URL upload and download. | S3, Cloudflare R2, Google Cloud Storage, MinIO |
| **Secrets handling** | Secrets live in `.env` on the server. Restrict its permissions (`chmod 600`), keep an offline copy, and rotate anything that was ever a development default. | `.env` with tight permissions, or Vault / a cloud secrets manager |
| **Server hardening** | A single VPS is the whole platform. | SSH keys only, firewall allowing 22/80/443, unattended security updates, fail2ban |
| **Capacity and failover** | 27 containers on one host. Watch memory; plan a second host or managed database before patient volume grows. | Larger VPS, managed Postgres, or Kubernetes later |
| **API gateway for mobile clients** | Today the web app reaches services directly on the private network. When the mobile app needs public APIs, put a gateway with rate limiting in front (the SA&D specifies Kong); setting `API_GATEWAY_URL` points the web app at it. | Kong, or more routes in the Caddyfile with rate limiting |

#### 3. Operations

| Need | Why | Suggested options |
|---|---|---|
| **Automatic deploys** | CI tests and builds, but deploying is still a manual `git pull` and `up -d --build` on the VPS. | A deploy job over SSH, or images pushed to GitHub Container Registry and pulled on the server |
| **Log aggregation** | Services emit structured JSON logs with PII redacted; they are only kept as rotated files on the host. | Grafana Loki, ELK / OpenSearch, Datadog |
| **Monitoring and alerting** | SLA and dispatch workers need watching, and nobody is told if a container dies. | Uptime Kuma or another uptime monitor on `/health`, Prometheus + Grafana, Sentry for errors |
| **WAF and DDoS protection** | Public web app, USSD callbacks and payment webhooks. | Cloudflare in front of the VPS |

#### 4. Optional or phase-two integrations

| Need | Used by | Notes |
|---|---|---|
| **LLM hosting** | `ai` chat | Any OpenAI-compatible endpoint, for example self-hosted Llama 3.1 or MedGemma behind vLLM or TGI on a GPU host. Set `CHAT_PROVIDER=openai_compatible` and the `CHAT_MODEL_*` values. The rule-based stub is safe to keep. |
| **Speech-to-text** | `ai` transcription | A Whisper-compatible HTTP endpoint that supports Swahili. Set `TRANSCRIBE_PROVIDER=whisper_http`, `TRANSCRIBE_ENDPOINT`. Needs object storage first. |
| **Mobile push** | mobile app (not built) | The notification service already accepts Expo push tokens (`POST /notifications/push/subscriptions` with `platform: expo`) and sends through Expo, which relays to Firebase Cloud Messaging and Apple Push Notification service. The app needs FCM and APNs credentials uploaded to its Expo project. |
| **Mobile build tooling** | mobile app (not built) | Expo / EAS, Apple Developer and Google Play accounts. |
| **Insurance payer APIs** | `insurance` | NHIF and private insurers, for live eligibility and claims. |
| **Ambulance / transport partners** | `emergency` | Real dispatch integration; transport units are an internal registry today. |
| **Device vendors** | `devices` | Telemetry feeds from wearable and vehicle-sensor vendors. |
| **Maps and geocoding** | `emergency`, `facilities` | Address search and routing (Google Maps Platform, Mapbox, OpenStreetMap/Nominatim). |

#### 5. Compliance and organisational

- Registration with the Personal Data Protection Commission (PDPC) under Tanzania's Personal Data Protection Act, 2022, and a data-protection impact assessment.
- Confirm the VPS location satisfies data-localisation and cross-border transfer rules for health data.
- Ministry of Health / relevant council approvals for telemedicine, and clinician verification against the Medical Council of Tanganyika register.
- Ethics committee approval (for example NIMR) before the `research` service exposes datasets.
- Clinical governance sign-off on the triage rules and AI models before any live model is enabled.
- TCRA approvals for the SMS sender ID and USSD short code.
- A penetration test before patient data goes live.

---

## Configuration reference

`.env.example` lists the production settings. These are the variables the code reads (validated with Zod in each service's `src/config/env.ts`).

**Every service**

| Variable | Notes |
|---|---|
| `NODE_ENV` | `production` turns on fail-closed checks |
| `PORT` | Defaults to the service's port in the tables above |
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | At least 32 characters, shared by all services |
| `JWT_ISSUER`, `JWT_AUDIENCE` | Default `a-health` / `a-health-api` |

**Service-specific**

| Service | Variables |
|---|---|
| `auth` | `ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS`, `OTP_TTL_SECONDS`, `OTP_ECHO_IN_RESPONSE` (must be `false` in production), `LOGIN_MAX_ATTEMPTS`, `LOGIN_LOCKOUT_MINUTES`, `PASSWORD_MIN_LENGTH` |
| `gateway` | `GATEWAY_SHARED_SECRET` (16+ chars), `CONSULTATION_SERVICE_URL`, `MESSAGING_SERVICE_URL`, `FOLLOWUP_SERVICE_URL`, `USSD_SESSION_TTL_SECONDS` |
| `notification` | `SMS_PROVIDER`, `SMS_GATEWAY_URL`, `SMS_GATEWAY_KEY`, `SMS_SENDER_ID`, `EMAIL_PROVIDER`, `SMTP_*`, `EMAIL_FROM`, `APP_BASE_URL`, `PUSH_PROVIDER`, `WEB_PUSH_*`, `EXPO_ACCESS_TOKEN`, `NOTIFICATION_CHANNELS`, `MESSAGE_SMS_GRACE_SECONDS`, `DISPATCH_INTERVAL_SECONDS`, `MAX_ATTEMPTS` |
| `payment` | `MOBILE_MONEY_PROVIDER`, `MOBILE_MONEY_GATEWAY_URL`, `MOBILE_MONEY_GATEWAY_KEY`, `WEBHOOK_SECRET_MPESA`, `WEBHOOK_SECRET_TIGO_PESA`, `WEBHOOK_SECRET_AIRTEL_MONEY`, `INTENT_TTL_MINUTES` |
| `ai` | `CHAT_PROVIDER`, `CHAT_MODEL_ENDPOINT`, `CHAT_MODEL_KEY`, `CHAT_MODEL_NAME`, `TRANSCRIBE_PROVIDER`, `TRANSCRIBE_ENDPOINT` |
| `messaging` | `PUBLIC_WS_URL`, `WS_HEARTBEAT_SECONDS`, `MESSAGE_SMS_GRACE_SECONDS`, `RATE_LIMIT_MESSAGES_PER_HOUR` |
| `consultation` | `SLA_EMERGENCY_SECONDS`, `SLA_URGENT_SECONDS`, `SLA_ROUTINE_SECONDS`, `OFFER_FANOUT`, `OFFER_TTL_SECONDS`, `MAX_CLINICIAN_LOAD` |
| `emergency` | `MAX_DISPATCH_RADIUS_KM` |

**Web app (`apps/web`)**

| Variable | Notes |
|---|---|
| `NEXTAUTH_URL`, `NEXTAUTH_URL_INTERNAL` | Public and internal base URLs |
| `NEXTAUTH_SECRET` | Session encryption secret |
| `API_GATEWAY_URL` | When set, every API call goes to this one origin |
| `<NAME>_SERVICE_URL` | Per-service URLs when no gateway is used, for example `AUTH_SERVICE_URL`, `CONSULTATION_SERVICE_URL` |

---

## System review findings

From the December 2026 review.

**What is in good shape**

- All 25 services and `apps/web` pass `tsc --noEmit`, and every service's tests pass against a fresh, migrated database.
- Clean adapter seams for SMS, mobile money, chat models and transcription, so going live with a provider is configuration plus a thin adapter.
- Production safety guards: services refuse to start with stub SMS or payment providers, or with OTP echo, when `NODE_ENV=production`.
- Security basics are shared through `packages/http`: Helmet, JSON size limits, `/health`, request ids, RBAC guards, idempotency keys, hash-chained audit log, raw-body HMAC verification for webhooks.

**Fixed in this round**

- Added the production image, Compose stack, Caddyfile, `.env.example` and CI workflow described under [Deployment](#deployment).
- `emergency` tests never exited because the event-bus connection stayed open; they now close it.
- Two `network` tests failed: one used a specialty that does not exist, and the other relied on request validation the service function did not repeat. The service now rejects a case discussion without a care thread on its own.
- `.gitignore` ignored every `*.sql` file, so new Prisma migrations would have been left out of commits silently. Migrations are now exempt.
- Removed 62 leftover `*.bak`, `*.pre-*` and duplicate files (git history keeps them).

**Still open**

| Severity | Finding |
|---|---|
| High | SMS, USSD and mobile money providers are not wired; see [Production hardening](#production-hardening). |
| High | No database backups off the VPS. |
| High | No object storage or upload endpoint, although messages and transcription reference stored files. |
| Medium | No monitoring or alerting. |
| Medium | Deploys are manual. |
| Medium | Patient-facing gaps listed under [Web application](#web-application); no native mobile app. |
| Low | About 70 scaffolding and fix scripts remain at the repo root. They document how the code was built, but most are one-offs; moving them to `scripts/history/` would tidy the root. |
| Low | `apps/doctor-admin`, `apps/admin` and `apps/analytics` duplicate the unified `apps/web`; decide whether to retire them. |

---

## License

Proprietary. Internal use only.
