# A-health Platform (AHP)

A-health is a proactive digital health platform for Tanzania. It connects patients with verified clinicians, follows them up after a consultation, tracks medication adherence, handles emergencies, and supports public-health surveillance. It is built to work where connectivity is unreliable and a smartphone cannot be assumed: patients can reach it over USSD and SMS as well as the web, and offline writes replay when a phone reconnects.

The system targets five gaps identified in the *African Digital Health Ecosystem* blueprint (see `docs/`): facility overburden, unemployed clinicians, the follow-up void, medication misuse, and late pathology discovery.

> **Status (system review, December 2026):** the backend is feature-complete against its API contract and all 25 services plus the unified web app type-check cleanly. It is **not yet deployable to production**: there are no production container images, no CI pipeline in the repository, and every external integration (SMS, USSD, mobile money, AI models) currently runs on a local stub. The [deployment checklist](#what-is-needed-to-deploy) below lists everything that must be provisioned.

---

## Contents

1. [What the system does](#what-the-system-does)
2. [Functionalities by module](#functionalities-by-module)
3. [Web application](#web-application)
4. [Architecture](#architecture)
5. [Repository layout](#repository-layout)
6. [Running locally](#running-locally)
7. [What is needed to deploy](#what-is-needed-to-deploy)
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
| `notification` | 4008 | Outbound SMS queue with retries and a dispatch worker, Swahili-first templates. |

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
a-health-api-v1.yaml     OpenAPI contract
docker-compose.dev.yml   Development stack (Postgres + all services)
Dockerfile.dev           Shared development image (not for production)
*.sh (repo root)         One-off schema/fix/seed scripts from development history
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

## What is needed to deploy

Everything below is outside the repository and must be provisioned, bought or configured before go-live. Items are grouped by priority.

### 1. Required infrastructure

| Need | Why | Suggested options |
|---|---|---|
| **Container registry** | Store production images for 25 services and the web app. | GitHub Container Registry, AWS ECR, Google Artifact Registry |
| **Container runtime / orchestrator** | Run 26 processes with health checks, restarts and scaling. Every service exposes `GET /health`. | Kubernetes (EKS, GKE, AKS, or k3s), AWS ECS, Docker Swarm for a small first deployment |
| **Managed PostgreSQL 16** | The single system of record. Needs automated backups, point-in-time recovery, encryption at rest. | AWS RDS / Aurora, Google Cloud SQL, Azure Database for PostgreSQL, or self-managed with Patroni |
| **API gateway / reverse proxy** | The SA&D specifies Kong. Today the web app routes to each service by its own URL table (`apps/web/lib/services.ts`); setting `API_GATEWAY_URL` switches it to one gateway. The gateway also needs rate limiting, TLS termination and WebSocket support for `/realtime`. | Kong, NGINX, Traefik, AWS API Gateway + ALB |
| **Domain names and TLS certificates** | Public HTTPS for the web app, the API, the WebSocket endpoint and provider webhooks. | Let's Encrypt via cert-manager, AWS ACM, Cloudflare |
| **Secrets manager** | `JWT_SECRET`, `NEXTAUTH_SECRET`, `GATEWAY_SHARED_SECRET`, database credentials, provider keys and webhook secrets are dev placeholders today. | AWS Secrets Manager, HashiCorp Vault, Google Secret Manager, Kubernetes Secrets with Sealed Secrets or External Secrets |
| **Object storage** | Messages and voice notes carry an `attachment_key`, and transcription takes an `audioKey`, but there is no storage or upload service yet. One is needed for images, documents and voice notes, plus signed-URL upload/download. | AWS S3, Google Cloud Storage, Cloudflare R2, MinIO |

Note on the database: cross-service events use Postgres `LISTEN/NOTIFY`, which needs session-level connections. If you put PgBouncer in front of Postgres, run it in session mode or give the event listeners a direct connection.

### 2. Required third-party providers (Tanzania)

Each of these is currently a console stub. The code has a single adapter seam for each, so wiring one is a new adapter plus credentials, not a change to business logic.

| Provider | Used by | What to obtain | Config |
|---|---|---|---|
| **SMS aggregator** | `notification`, OTP in `auth`, SMS fallback in `messaging` | Account, API key, approved sender ID (`A-HEALTH`), TCRA-compliant setup. Options include Africa's Talking, Beem Africa, NextSMS, Twilio. The generic `http` provider may need a small adapter for the chosen vendor's payload. | `SMS_PROVIDER=http`, `SMS_GATEWAY_URL`, `SMS_GATEWAY_KEY`, `SMS_SENDER_ID` |
| **USSD short code + aggregator** | `gateway` | A USSD short code leased through an aggregator or operator (Vodacom, Tigo/Yas, Airtel, Halotel), with callbacks pointed at the gateway service. | `GATEWAY_SHARED_SECRET` |
| **Mobile money** | `payment` | Merchant accounts and API access for M-Pesa (Vodacom), Tigo Pesa / Mixx by Yas, and Airtel Money, or a single aggregator such as Selcom, AzamPay, ClickPesa or DPO. Webhook signing secrets per provider. | `MOBILE_MONEY_PROVIDER=http`, `MOBILE_MONEY_GATEWAY_URL`, `MOBILE_MONEY_GATEWAY_KEY`, `WEBHOOK_SECRET_MPESA`, `WEBHOOK_SECRET_TIGO_PESA`, `WEBHOOK_SECRET_AIRTEL_MONEY` |
| **Card payments** | `payment` | Card acquirer or payment gateway (for example DPO, Selcom, Flutterwave, Pesapal). | Adapter not yet written |

### 3. Optional or phase-two integrations

| Need | Used by | Notes |
|---|---|---|
| **LLM hosting** | `ai` chat | Any OpenAI-compatible endpoint. The design targets self-hosted Llama 3.1 or MedGemma behind vLLM or TGI on a GPU host. Set `CHAT_PROVIDER=openai_compatible`, `CHAT_MODEL_ENDPOINT`, `CHAT_MODEL_KEY`, `CHAT_MODEL_NAME`. The rule-based stub is safe to ship with. |
| **Speech-to-text** | `ai` transcription | A Whisper-compatible HTTP endpoint (self-hosted faster-whisper, or a hosted API) that supports Swahili. Set `TRANSCRIBE_PROVIDER=whisper_http`, `TRANSCRIBE_ENDPOINT`. Needs object storage first. |
| **Push notifications** | mobile app (not built) | Firebase Cloud Messaging and Apple Push Notification service once a native app exists. |
| **Mobile build tooling** | mobile app (not built) | Expo / EAS, Apple Developer and Google Play accounts. |
| **Insurance payer APIs** | `insurance` | NHIF and private insurers, for live eligibility and claims. Today coverage data is internal only. |
| **Ambulance / transport partners** | `emergency` | Real dispatch integration; transport units are an internal registry today. |
| **Device vendors** | `devices` | Telemetry feeds from wearable and vehicle-sensor vendors. |
| **Maps and geocoding** | `emergency`, `facilities` | Optional, for address search and routing (Google Maps Platform, Mapbox, OpenStreetMap/Nominatim). Distance is computed in-house today. |

### 4. Delivery and operations tooling

| Need | Why | Suggested options |
|---|---|---|
| **CI/CD pipeline** | There is no `.github/workflows` (or other CI config) in the repository. A pipeline should lint the contract, run migrations against a throwaway database, type-check and test all services, build images, and deploy. | GitHub Actions, GitLab CI |
| **Production Dockerfiles** | `Dockerfile.dev` installs the whole workspace and runs `tsx`. Production needs per-service multi-stage builds (`tsc` to `dist/`, `pnpm deploy --prod`), a non-root user, and a Next.js standalone build for `apps/web`. | Docker, Buildpacks |
| **Infrastructure as code** | Repeatable environments (staging and production). | Terraform, Pulumi, Helm charts |
| **Log aggregation** | Services emit structured JSON logs with PII already redacted. | Grafana Loki, ELK / OpenSearch, Datadog, CloudWatch |
| **Metrics, tracing, alerting** | SLA workers and dispatch workers need watching; Next.js already has OpenTelemetry hooks. | Prometheus + Grafana, OpenTelemetry Collector, Sentry for errors, an uptime monitor |
| **Backups and disaster recovery** | Health records are regulated data. | Managed PITR plus off-site encrypted dumps, with tested restores |
| **WAF and DDoS protection** | Public endpoints, USSD callbacks and payment webhooks. | Cloudflare, AWS WAF |

### 5. Compliance and organisational

- Registration with the Personal Data Protection Commission (PDPC) under Tanzania's Personal Data Protection Act, 2022, and a data-protection impact assessment.
- A hosting decision that satisfies data-localisation and cross-border transfer rules for health data.
- Ministry of Health / relevant council approvals for telemedicine, and a clinician-verification process against the Medical Council of Tanganyika register.
- Ethics committee approval (for example NIMR) before the `research` service exposes datasets.
- Clinical governance sign-off on the triage rules and AI models before any live model is enabled.
- TCRA approvals for the SMS sender ID and USSD short code.
- A penetration test and security review before go-live.

---

## Configuration reference

There is no `.env.example` in the repository yet. These are the variables the code reads (validated with Zod in each service's `src/config/env.ts`).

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
| `notification` | `SMS_PROVIDER`, `SMS_GATEWAY_URL`, `SMS_GATEWAY_KEY`, `SMS_SENDER_ID`, `DISPATCH_INTERVAL_SECONDS`, `MAX_ATTEMPTS` |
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

A review of the repository in December 2026 found the following. Items marked **blocker** must be resolved before a production deployment.

**What is in good shape**

- All 25 services and `apps/web` pass `tsc --noEmit` with no errors (checked after `pnpm install` and `prisma generate`).
- Clean adapter seams for SMS, mobile money, chat models and transcription, so going live is mostly configuration plus thin vendor adapters.
- Production safety guards: services refuse to start with stub SMS or payment providers, or with OTP echo, when `NODE_ENV=production`.
- Security basics are shared through `packages/http`: Helmet, JSON size limits, `/health`, request ids, RBAC guards, idempotency keys, hash-chained audit log, raw-body HMAC verification for webhooks.

**Gaps**

| Severity | Finding |
|---|---|
| Blocker | No production Dockerfiles; `Dockerfile.dev` runs TypeScript through `tsx` with the whole workspace installed. |
| Blocker | No CI configuration in the repository, although earlier docs describe one. |
| Blocker | All secrets are development defaults; no `.env.example` documents what must be set. |
| Blocker | SMS, USSD and mobile money providers are not contracted or wired. |
| High | No object storage or upload endpoint, although messages and transcription reference stored files. |
| High | No API gateway; the web app's per-service routing table is described in code as a stopgap. |
| Medium | 55 leftover `*.bak` / `schema.prisma.pre-*` files and about 30 one-off `fix-*.sh` / `expand-*.sh` scripts at the repo root. Removing them (git history keeps them) would make the repo much easier to navigate. |
| Medium | Patient-facing gaps listed under [Web application](#web-application); no native mobile app. |
| Low | `apps/doctor-admin`, `apps/admin` and `apps/analytics` duplicate the unified `apps/web`; decide whether to retire them. |

---

## License

Proprietary. Internal use only.
