# AI Voice Booking Agent

An outbound AI phone agent that calls inbound sales leads, qualifies them, and books in-home consultations directly onto field sales reps' CRM calendars, with no human in the loop.

I designed, built, and operate this system as a freelance developer for a home-improvement installation contractor. The contractor covers 4 sales territories across 6 US states. This repository is a **portfolio write-up**. It documents the architecture, the engineering decisions, and the security work. It includes cleaned-up, self-contained re-implementations of the core patterns.

> **What's not here:** client data, the production system prompt, real workflow exports, phone numbers, CRM IDs, and API keys. The code in `examples/` was rewritten for this repo to show the patterns. It is not copied from the production workflows.

---

## What it does

1. A lead enters a pipeline stage in the CRM, and an automation rule fires a webhook.
2. The workflow pulls the lead's contact and address, checks a set of safety guards, and asks the voice platform to place the call.
3. The AI agent introduces itself, confirms the lead's interest and project scope, and checks the job fits what the contractor does.
4. The agent asks for open times. The backend works out which territory and rep cover the lead's address, then builds conflict-free 2-hour slots with travel buffers.
5. The caller picks a slot. The backend books it on the rep's calendar, takes it out of availability, and updates the CRM (contact, deal stage, timeline note, a "set by voice agent" flag).
6. After the call, an LLM classifier reviews the transcript for misuse (prompt injection, data fishing, abuse). If it flags anything, staff get an alert in the CRM.

## Architecture

```mermaid
flowchart LR
    CRM[(Bitrix24 CRM<br/>deals · contacts · calendars)]
    subgraph VPS["Self-hosted VPS (Ubuntu 24.04)"]
        NGINX[Nginx<br/>TLS · reverse proxy]
        N8N[n8n workflows<br/>Docker Compose]
        PG[(PostgreSQL 16)]
        NGINX --> N8N --> PG
    end
    VAPI[Vapi voice agent<br/>LLM · STT · TTS]
    TWILIO[Twilio number<br/>SHAKEN/STIR]
    LEAD((Lead's phone))
    OAI[OpenAI<br/>GPT-4o-mini classifiers]
    ORS[OpenRouteService<br/>geocoding · directions]

    CRM -- stage-entry webhook --> NGINX
    N8N -- POST /call --> VAPI
    VAPI --> TWILIO --> LEAD
    VAPI -- tool calls<br/>calendar_slots / set_appointment --> NGINX
    N8N -- calendar + CRM REST --> CRM
    N8N --> OAI
    N8N --> ORS
    VAPI -- end-of-call report --> NGINX
    N8N -- misuse alert --> CRM
```

More detail: [docs/architecture.md](docs/architecture.md)

## Tech stack

| Layer | Tools |
|---|---|
| Voice | Vapi (agent orchestration, tool calls, voicemail detection), ElevenLabs (TTS), Deepgram (STT) |
| LLMs | OpenAI GPT-4.1 → GPT-5.4-mini (conversation), GPT-4o-mini (classifiers) |
| Telephony | Twilio (Organization + managed account, Trust Hub, SHAKEN/STIR, CNAM) |
| Workflow / backend | n8n (Webhook, Code, IF, HTTP Request, Basic LLM Chain nodes), JavaScript |
| CRM | Bitrix24 REST API (calendar, deals, contacts, timeline, IM) |
| Infrastructure | OVHcloud VPS, Ubuntu 24.04, Docker Compose, PostgreSQL 16, Nginx, Let's Encrypt, cron backups |
| Geo | OpenRouteService geocoding and directions, Haversine fallback |
| Dev workflow | Claude Code with written, isolation-first change specs and a living `CLAUDE.md` runbook |

## Engineering highlights

**Scheduling engine** ([docs/scheduling-engine.md](docs/scheduling-engine.md), [`build-slots.js`](examples/n8n-code-nodes/build-slots.js))
Turns reps' recurring CRM availability into bookable 2-hour slots. It subtracts existing bookings, applies 1-hour travel buffers, handles reps who cover overlapping territories, and returns up to 5 slots grouped by date. I kept the client on their existing CRM by redesigning the calendar model rather than migrating them to a new scheduling product.

**LLM for fuzzy input, code for IDs** ([`resolve-district.js`](examples/n8n-code-nodes/resolve-district.js))
Lead addresses and store codes come in messy, mixed formats. A temperature-0 GPT-4o-mini classifier returns a district name and a confidence score as JSON. Deterministic code maps that name to CRM IDs, and falls back to rule-based matching when confidence is low. I checked the routing config against the client's map data for all 22 districts.

**Call-misuse detection pipeline** ([docs/security.md](docs/security.md), [`misuse-classifier.js`](examples/n8n-code-nodes/misuse-classifier.js))
Every finished call's transcript is classified as IN_SCOPE or OUT_OF_SCOPE, with a category: `off_topic`, `injection_attempt`, `unauthorized_info`, `abusive`, or `not_a_genuine_lead`. Parsing fails open, so a malformed model response never alerts. Alerts go out through a messaging-only, least-privilege webhook, and public recording URLs are stripped first. Tested on real calls.

**Prompt hardening after a model swap** ([docs/security.md](docs/security.md#prompt-hardening))
Upgrading from GPT-4.1 to GPT-5.4-mini exposed weaknesses the older model's cautious behavior had been hiding. The agent answered off-topic requests, didn't end calls, and misquoted appointment length. I fixed this with standing rules (scope, emergency handling, injection resistance, purpose persistence), explicit tool-based call termination, and consistent wording for appointment length. I also wrote a 9-category red-team test plan.

**Guarded outbound dialer** ([`dialer-guard.js`](examples/n8n-code-nodes/dialer-guard.js))
The dialer calls real customers, so it ships with dry-run as the default, a phone-number allowlist during testing, an idempotency key per deal, no automatic retries, and a guard that rejects forged webhook payloads.

**Self-hosted, hardened infrastructure** ([infra/](infra/))
I moved production from n8n Cloud to a VPS running Docker Compose, with Nginx TLS termination, key-only SSH, daily Postgres and volume backups kept for 14 days, and a backup-first upgrade runbook. A published n8n security advisory prompted the upgrade runbook.

**Incident triage**
When the voice platform failed, I worked through the layers in order. Swapping LLM providers gave the same failure, so the model wasn't the cause. A web test call worked, so the agent config wasn't either. A direct API call returned HTTP 524 (origin timeout) rather than 401/403, which ruled out auth. I filed a vendor ticket with that evidence, and the vendor fixed the issue on their side.

## Repository layout

```
docs/
  architecture.md        components, data flow, webhook latency budget
  scheduling-engine.md   slot algorithm and territory coverage model
  security.md            threat model, prompt hardening, misuse detection, secrets, PII
  qa-playbook.md         staged pre-launch test plan and red-team vectors
  lessons-learned.md     platform gotchas (Vapi, n8n, Bitrix24, LLM behavior)
examples/
  n8n-code-nodes/        standalone JS versions of the core Code-node logic
  prompts/               system-prompt structure template and classifier prompt
infra/                   docker-compose, nginx, backup and upgrade examples
tests/                   node:test unit tests for the example code
```

Run the tests (Node 20+):

```bash
node --test tests/
```

## Status

The project is in a live single-territory pilot, with a structured pre-launch QA program underway before wider rollout. Open roadmap items include an email-confirmation backend, a daily call-volume ceiling, completing caller-ID reputation registration (CNAM / Voice Integrity), and SMS follow-ups.

## About

Built by **Jacob Schneider**: AI & cloud automation engineer, B.S. in Cybersecurity Analytics and Operations (Penn State), CompTIA Security+.
[LinkedIn](https://www.linkedin.com/in/jake-schneider57/)
