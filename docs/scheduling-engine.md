# Scheduling Engine

## The problem

The first version read a single district calendar and returned its availability blocks as-is. That caused four problems:

- Reps showed as free when they were already booked, because bookings were never subtracted.
- Availability came back as large blocks instead of bookable 2-hour appointments.
- Nothing accounted for drive time between appointments.
- Reps covering many districts needed 6+ separate availability events each, which cluttered their calendars.

We looked at moving scheduling to a dedicated platform (Cal.com, HubSpot, Salesforce). I chose to **redesign the calendar model inside the existing CRM** instead, so the client didn't have to switch vendors or retrain anyone.

## Coverage convention

Reps describe where they'll work using the title of an availability event:

| Title | Meaning |
|---|---|
| `Available (VA NC)` | Any district in those states, within about 2 hours of travel |
| `Available (Richmond, Norfolk)` | Only the listed districts |

Parsing ignores case and accepts any common delimiter, so reps don't have to type it a precise way. Each location also has a backup rep.

## Algorithm

Implemented in [`examples/n8n-code-nodes/build-slots.js`](../examples/n8n-code-nodes/build-slots.js):

1. **Split events** into availability blocks and booked appointments, using title patterns.
2. **Filter by coverage.** Keep only the availability blocks whose coverage includes the lead's district.
3. **Subtract bookings.** For each rep, remove booked intervals padded by the travel buffer (1 hour on each side) from their availability. A booking counts as the rep's if the rep is the event host, the creator, or an attendee.
4. **Cut into slots.** Split what's left into back-to-back 2-hour slots. Slots don't overlap: in early versions they did, and the agent sometimes booked the wrong one when a caller picked between near-identical options.
5. **Rank and trim.** Sort soonest first, drop slots in the past, return at most 5, and group them by date so the agent can read them out naturally ("On Tuesday I have 9 AM or 1 PM...").

## Travel time

The rollout happened in phases:

- **Phase 1:** fixed 1-hour buffers around every booking.
- **Phase 2:** when a lead is more than 2 hours from a rep's other bookings that day, the appointment gets flagged.
- **Phase 3 (in progress):** per-rep, per-date drive times from OpenRouteService. If ORS fails or times out, a Haversine estimate is used instead.

Dynamic travel time was held back at first because existing bookings didn't store addresses, so there was nothing to measure drive time from.
