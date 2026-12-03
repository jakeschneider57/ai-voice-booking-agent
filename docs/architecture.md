# Architecture

## Components

| Component | Role |
|---|---|
| **CRM (Bitrix24)** | System of record for leads (deals and contacts) and reps' calendars. Holds 4 regional workgroups, each with an availability calendar and a booking calendar. |
| **Voice platform (Vapi)** | Runs the conversation: STT (Deepgram), the LLM, TTS (ElevenLabs), call control, voicemail detection. Exposes two tools to the model. |
| **n8n (self-hosted)** | The backend. Webhooks receive tool calls and CRM events, Code nodes hold the business logic, and HTTP nodes call the CRM, OpenAI, and the geo APIs. |
| **Twilio** | Dedicated outbound number with SHAKEN/STIR attestation, kept separate from the client's existing phone system. |
| **OpenAI GPT-4o-mini** | Two narrow classifiers (district resolution and call-misuse review). Neither one makes decisions the backend relies on without a check. |
| **OpenRouteService** | Geocoding and drive-time estimates, with a straight-line (Haversine) fallback. |

## Tool contract

The agent has exactly two tools. Both are backed by n8n webhooks.

| Tool | Input | Output |
|---|---|---|
| `calendar_slots` | lead/deal ID, region hint, optional `search_offset_days` | Up to 5 slots, soonest first, grouped by date, each with a stable slot ID |
| `calendar_set_appointment` | deal ID, chosen slot ID, confirmed address, optional email | Booking confirmation or a plain-language failure the agent can say out loud |

The system prompt sets hard preconditions before each tool call ("Gate A" before `calendar_slots`, "Gate B" before `calendar_set_appointment`). The model can't fetch slots until qualification is complete, and can't book until the caller has confirmed the slot and the address out loud.

## Booking flow

```mermaid
sequenceDiagram
    participant A as Agent (Vapi)
    participant N as n8n
    participant C as CRM
    A->>N: calendar_slots(deal, region hint)
    N->>N: resolve district (LLM + fallback)
    N->>C: get availability + booked events (14-day window)
    N->>N: build_slots (subtract bookings, buffers, 2h slots)
    N-->>A: up to 5 slots
    A->>N: calendar_set_appointment(slot, address)
    N->>C: create event on rep calendar (host = rep)
    N->>C: exclude slot from recurring availability (EXDATE)
    N-->>A: confirmed
    N->>C: contact link · deal stage · timeline comment (after responding)
```

## Webhook latency budget

Vapi tool webhooks are synchronous, and the platform times them out. Early on, bookings failed with "No result returned" because enrichment HTTP calls ran *before* the response node. Rules that came out of that:

- **Respond first, enrich later.** Anything the caller doesn't need to hear (CRM timeline notes, flags) runs after the response or is set to *Continue on Fail*.
- **Narrow the query window.** Availability lookups went from 21 days down to 14. A `search_offset_days` parameter reaches days 15–28 only when the caller asks for later dates.
- **Hard timeouts on external calls.** Geo lookups have strict timeouts and a Haversine fallback, so a slow third-party API can't eat the whole budget.

## Recurring availability

Reps' availability is stored as recurring calendar events. When a slot is booked:

1. Vapi passes back a *child instance* ID, so the workflow resolves the parent event first.
2. A recurring event gets an `EXDATE` exclusion for that occurrence, which leaves the rest of the series intact.
3. A standalone event gets deleted.

This chain is `get_source_event → resolve_parent → get_parent_event → prepare_exdate → IF`.

## Deployment

See [`infra/`](../infra/). n8n and Postgres run under Docker Compose on named volumes behind Nginx with Let's Encrypt. SSH is key-only. Postgres dumps and the n8n data volume are backed up daily by cron with 14-day retention, on top of the provider's snapshots.
