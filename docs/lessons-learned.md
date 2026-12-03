# Lessons Learned

Gotchas collected while building and running the system. Each one cost real debugging time.

## Voice platform (Vapi)

- **Dashboard tests don't match live calls.** Filler before tool calls, silence handling, and pronunciation behaved differently on real phone calls. Test over the phone.
- **One server URL per assistant.** Tool calls and end-of-call reports arrive at the same webhook, so branch on `message.type`.
- **Transcripts are off by default.** Turn them on, or anything that analyzes calls afterward gets empty input.
- **Ending calls by phrase match is fragile.** Matching on goodbye phrases worked with one model and broke when the model changed. Use the explicit `endCall` tool.
- **Voicemail detection is off by default**, and it's separate from the Voicemail *tool* (the two can't be used together). Without it, the agent kept talking to a voicemail greeting for about 30 seconds.
- **`calendar_slots` returns a window, not one day.** Plan for a range of dates rather than a single-day filter.
- **Make filler mandatory.** "Say something before calling a tool" as a suggestion got skipped on live calls. Making it a required two-step sequence fixed it.
- **Brand names with apostrophes** broke TTS pronunciation. Spell them phonetically in the prompt, and add a note so nobody "corrects" the spelling later.

## LLM behavior

- **Swapping models brings back old bugs.** A more cautious model can hide prompt gaps that a different model will expose. Keep a regression checklist for model swaps.
- **Models average conflicting phrases.** "1.5 to 2 hours" written in five places turned into "90 minutes". Say it one way, everywhere.
- **Rules that are too broad backfire.** "End gracefully on ambiguity" treated silence as ambiguity and hung up on real customers. Replaced with up to 4 varied re-prompts, then a "bad connection, we'll call you back" path.
- **Give negative examples.** A real failing transcript, labeled "do not do this", worked better than abstract rules for scheduling pushback.

## n8n

- **IF nodes compare types loosely.** Boolean `false` matched the string `"false"`. Emit string sentinels and compare strings.
- **Disable a branch with a sentinel.** Setting the IF's right-hand value to `__DISABLED__` turns a branch off reversibly, with no nodes deleted.
- **"Execute step" hangs** under webhook triggers. Test with `curl` against the webhook instead.
- **The "Message a Model" node hung** on this instance. Basic LLM Chain worked.
- **Fixed vs Expression mode.** A field left in Fixed mode sends the literal `{{ }}` text.
- **Export drift.** A live workflow had 5 nodes that weren't in the exported JSON. Re-export before debugging from a file.
- **`:latest` never updates itself.** Docker doesn't re-pull it. Pin versions and upgrade on purpose.

## Bitrix24 REST

- **Array parameters must be sent form-urlencoded.** Sent as query string or JSON, the attendee field silently came back "Hidden".
- **Deal updates work in query-parameter mode** (`fields[NAME]=...`). Datetimes built inside a JSON body came out unquoted and were silently ignored.
- **Enum fields take numeric item IDs**, not display text. Look them up with `crm.deal.fields`.
- **A null result is a failure.** Many calls "succeed" with nothing in the result, so treat that as an error.
- **Webhook scope matters.** A calendar-only webhook failed silently on CRM calls. Pick scopes deliberately, and keep the alert webhook limited to IM.
- **Stage-entry automation rules only fire on a real stage transition.** Re-saving a deal in the same stage won't trigger them.
- **Capture a real payload before writing a parser.** Deal IDs arrive prefixed (`DEAL_123`), and phone numbers live on the contact, not the deal.

## Telephony

- **Caller-ID reputation is a separate project.** SHAKEN/STIR approval came quickly. CNAM needed a business Trust Hub profile, which was rejected twice: once for an EIN/legal-name mismatch, once because the contact email wasn't on the business domain.
- **Set a spending cap yourself.** The voice platform has no native spend limit, so plan a daily call ceiling and a non-zero auto-recharge threshold.

## Vendor outages

Work through the layers in order: swap the model → try a web call → call the API directly with `curl` → read the status code (524 means origin timeout, not auth) → open a ticket with the evidence. That sequence turned a vague "it's broken" into a ticket the vendor could act on.
