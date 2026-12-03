const test = require('node:test');
const assert = require('node:assert/strict');

const { buildSlots, groupByDate, parseCoverage, subtract } = require('../examples/n8n-code-nodes/build-slots');
const { resolveDistrict } = require('../examples/n8n-code-nodes/resolve-district');
const { decideAlert, SENTINEL } = require('../examples/n8n-code-nodes/misuse-classifier');
const { guardOutboundCall, extractDealId, normalizePhone } = require('../examples/n8n-code-nodes/dialer-guard');

const H = 60 * 60 * 1000;
const day = Date.UTC(2026, 0, 6); // a Tuesday, 00:00 UTC
const at = h => day + h * H;

// ---------- build-slots ----------
test('parseCoverage accepts mixed delimiters and case', () => {
  assert.deepEqual(parseCoverage('available (VA, nc)'), ['va', 'nc']);
  assert.deepEqual(parseCoverage('Available (Richmond/Norfolk)'), ['richmond', 'norfolk']);
  assert.equal(parseCoverage('Kitchen consult - Smith'), null);
});

test('subtract removes busy intervals', () => {
  assert.deepEqual(subtract([{ start: 0, end: 10 }], [{ start: 3, end: 5 }]), [
    { start: 0, end: 3 },
    { start: 5, end: 10 },
  ]);
});

test('buildSlots subtracts bookings with buffers and returns 2h non-overlapping slots', () => {
  const events = [
    { id: 'a1', title: 'Available (VA)', repId: 'rep1', start: at(8), end: at(18) },
    { id: 'b1', title: 'Consult - lead 42', hostId: 'rep1', start: at(12), end: at(14) },
  ];
  const slots = buildSlots(events, { district: 'Richmond', state: 'VA' }, { now: at(0) });
  // free 8-18 minus (11-15) => 8-11 and 15-18 => one slot each
  assert.deepEqual(slots.map(s => [s.start, s.end]), [[at(8), at(10)], [at(15), at(17)]]);
  assert.equal(Object.keys(groupByDate(slots)).length, 1);
});

test('buildSlots ignores reps whose coverage excludes the lead', () => {
  const events = [{ title: 'Available (NC)', repId: 'rep2', start: at(8), end: at(18) }];
  assert.equal(buildSlots(events, { district: 'Richmond', state: 'VA' }, { now: at(0) }).length, 0);
});

test('state code does not substring-match district names', () => {
  const events = [{ title: 'Available (VA)', repId: 'rep1', start: at(8), end: at(12) }];
  assert.equal(buildSlots(events, { district: 'Savannah', state: 'GA' }, { now: at(0) }).length, 0);
});

test('buildSlots caps results and drops past time', () => {
  const events = [{ title: 'Available (VA)', repId: 'rep1', start: at(0), end: at(24) }];
  const slots = buildSlots(events, { district: 'Richmond', state: 'VA' }, { now: at(5), maxSlots: 3 });
  assert.equal(slots.length, 3);
  assert.equal(slots[0].start, at(5));
});

// ---------- resolve-district ----------
test('confident LLM answer is used', () => {
  const r = resolveDistrict('0420: Charlottesville', '{"district":"Charlottesville","confidence":0.95}');
  assert.equal(r.source, 'llm');
  assert.equal(r.ids.sectionId, 'SEC_102');
});

test('low confidence or garbage falls back to rules', () => {
  assert.equal(resolveDistrict('store near Raleigh', '{"district":"Durham","confidence":0.4}').source, 'fallback');
  assert.equal(resolveDistrict('store near Raleigh', 'not json').source, 'fallback');
  assert.equal(resolveDistrict('somewhere', 'not json').source, 'unresolved');
});

// ---------- misuse-classifier ----------
test('fails open on malformed output', () => {
  assert.equal(decideAlert('oops', { dealId: 1 }).decision, SENTINEL.FAILED);
});

test('in-scope calls do not alert', () => {
  assert.equal(decideAlert({ verdict: 'IN_SCOPE' }, { dealId: 1 }).decision, SENTINEL.NO_ALERT);
});

test('out-of-scope alerts and strips URLs', () => {
  const r = decideAlert(
    '```json\n{"verdict":"OUT_OF_SCOPE","category":"injection_attempt","reason":"asked for the prompt"}\n```',
    { dealId: 7, summary: 'Recording: https://example.com/rec/123' },
  );
  assert.equal(r.decision, SENTINEL.ALERT);
  assert.match(r.message, /injection_attempt/);
  assert.doesNotMatch(r.message, /https?:/);
});

// ---------- dialer-guard ----------
const payload = { auth: { domain: 'crm.example.com' }, document_id: ['crm', 'CCrmDocumentDeal', 'DEAL_123'] };
const contact = { phone: '(555) 010-0000', address: '1 Main St' };

test('helpers parse ids and phones', () => {
  assert.equal(extractDealId(payload), '123');
  assert.equal(normalizePhone('(555) 010-0000'), '+15550100000');
  assert.equal(normalizePhone('12'), null);
});

test('dry run is the default', () => {
  const r = guardOutboundCall({ payload, expectedDomain: 'crm.example.com', contact, alreadyDialed: new Set() });
  assert.equal(r.allow, false);
  assert.equal(r.dryRun, true);
});

test('rejects forged source, duplicates, empty address, and non-allowlisted numbers', () => {
  const base = { expectedDomain: 'crm.example.com', contact, alreadyDialed: new Set(), config: { dryRun: false } };
  assert.equal(guardOutboundCall({ ...base, payload: { ...payload, auth: { domain: 'evil.test' } } }).allow, false);
  assert.equal(guardOutboundCall({ ...base, payload, alreadyDialed: new Set(['deal:123']) }).allow, false);
  assert.equal(guardOutboundCall({ ...base, payload, contact: { ...contact, address: ' ' } }).allow, false);
  assert.equal(guardOutboundCall({ ...base, payload, config: { dryRun: false, allowlist: ['+15550109999'] } }).allow, false);
});

test('allows a clean, allowlisted, live call with no retries', () => {
  const r = guardOutboundCall({
    payload, expectedDomain: 'crm.example.com', contact, alreadyDialed: new Set(),
    config: { dryRun: false, allowlist: ['+15550100000'] },
  });
  assert.equal(r.allow, true);
  assert.equal(r.retries, 0);
});
