/**
 * build-slots.js
 *
 * Turns reps' availability blocks into bookable, non-overlapping appointment slots.
 * Standalone re-implementation of the n8n Code-node logic described in
 * docs/scheduling-engine.md (not the production code).
 *
 * Steps: split events -> filter by coverage -> subtract padded bookings
 *        -> cut fixed-length slots -> sort, trim, group by date.
 */

const HOUR = 60 * 60 * 1000;

const DEFAULTS = {
  slotMs: 2 * HOUR,   // appointment length
  bufferMs: 1 * HOUR, // travel buffer on each side of an existing booking
  maxSlots: 5,
};

/** "Available (VA NC)" or "Available (Richmond, Norfolk)" -> ['va','nc'] / ['richmond','norfolk'] */
function parseCoverage(title) {
  const m = /^\s*available\s*\(([^)]*)\)/i.exec(title || '');
  if (!m) return null;
  return m[1]
    .split(/[\s,;/|]+/)
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
}

/** Does an availability block cover this lead? Matches the district name or its state code. */
function covers(coverage, lead) {
  // exact token match only: substring matching would let "va" match "savannah"
  return coverage.includes(lead.state.toLowerCase()) || coverage.includes(lead.district.toLowerCase());
}

/** Is this event a booking that belongs to the rep (host, creator, or attendee)? */
function bookingBelongsTo(evt, repId) {
  return evt.hostId === repId || evt.creatorId === repId || (evt.attendeeIds || []).includes(repId);
}

/** Subtract [start, end) intervals from a list of free intervals. */
function subtract(free, busy) {
  let result = free.slice();
  for (const b of busy) {
    const next = [];
    for (const f of result) {
      if (b.end <= f.start || b.start >= f.end) { next.push(f); continue; }
      if (b.start > f.start) next.push({ start: f.start, end: b.start });
      if (b.end < f.end) next.push({ start: b.end, end: f.end });
    }
    result = next;
  }
  return result;
}

/**
 * @param {Array} events  calendar events: { id, title, start, end, repId?, hostId?, creatorId?, attendeeIds? } (ms timestamps)
 * @param {Object} lead   { district, state }
 * @param {Object} opts   { now, slotMs, bufferMs, maxSlots }
 * @returns {Array} slots: { slotId, repId, start, end, date }
 */
function buildSlots(events, lead, opts = {}) {
  const { slotMs, bufferMs, maxSlots } = { ...DEFAULTS, ...opts };
  const now = opts.now ?? Date.now();

  const availability = [];
  const bookings = [];
  for (const e of events) {
    const coverage = parseCoverage(e.title);
    if (coverage) availability.push({ ...e, coverage });
    else bookings.push(e);
  }

  const slots = [];
  const reps = new Set(availability.map(a => a.repId));
  for (const repId of reps) {
    const free = availability
      .filter(a => a.repId === repId && covers(a.coverage, lead))
      .map(a => ({ start: Math.max(a.start, now), end: a.end }))
      .filter(f => f.end > f.start);

    const busy = bookings
      .filter(b => bookingBelongsTo(b, repId))
      .map(b => ({ start: b.start - bufferMs, end: b.end + bufferMs }));

    for (const window of subtract(free, busy)) {
      // back-to-back, non-overlapping slots: overlapping windows confused slot selection
      for (let t = window.start; t + slotMs <= window.end; t += slotMs) {
        slots.push({ slotId: `${repId}-${t}`, repId, start: t, end: t + slotMs });
      }
    }
  }

  return slots
    .sort((a, b) => a.start - b.start)
    .slice(0, maxSlots)
    .map(s => ({ ...s, date: new Date(s.start).toISOString().slice(0, 10) }));
}

/** Group slots by date so the agent can read them naturally ("On Tuesday I have..."). */
function groupByDate(slots) {
  return slots.reduce((acc, s) => {
    (acc[s.date] ||= []).push(s);
    return acc;
  }, {});
}

module.exports = { buildSlots, groupByDate, parseCoverage, subtract };
