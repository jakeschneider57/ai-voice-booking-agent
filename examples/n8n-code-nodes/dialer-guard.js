/**
 * dialer-guard.js
 *
 * Safety gate in front of the outbound dialer. A CRM stage-entry webhook triggers it.
 * Every check must pass before the workflow is allowed to call the voice platform's
 * POST /call endpoint.
 *
 *  - Payload guard: rejects requests that don't look like a genuine CRM automation event
 *  - Idempotency: one call per deal per stage entry, so duplicate events don't re-dial
 *  - Allowlist: during testing, only listed E.164 numbers can be dialed
 *  - DRY_RUN: on by default; logs what *would* happen without dialing
 *  - No retries: a failed dial is reported, never retried automatically
 */

const E164 = /^\+[1-9]\d{7,14}$/;

/** The CRM sends deal IDs prefixed, e.g. "DEAL_123". */
function extractDealId(payload) {
  const raw = payload?.document_id?.[2] ?? payload?.dealId;
  const m = /^DEAL_(\d+)$/.exec(String(raw || ''));
  return m ? m[1] : null;
}

function normalizePhone(phone) {
  const digits = String(phone || '').replace(/[^\d+]/g, '');
  if (E164.test(digits)) return digits;
  if (/^\d{10}$/.test(digits)) return `+1${digits}`; // US 10-digit
  return null;
}

/**
 * @param {object} input
 * @param {object} input.payload        raw webhook body
 * @param {string} input.expectedDomain the CRM portal domain the event must come from
 * @param {object} input.contact        { phone, address } fetched from the deal's contact
 * @param {Set<string>} input.alreadyDialed  idempotency keys seen before
 * @param {object} input.config         { dryRun = true, allowlist = [] }
 */
function guardOutboundCall({ payload, expectedDomain, contact, alreadyDialed, config = {} }) {
  const dryRun = config.dryRun !== false; // default ON
  const allowlist = config.allowlist || [];

  if (payload?.auth?.domain !== expectedDomain) {
    return { allow: false, reason: 'rejected: unexpected source' };
  }

  const dealId = extractDealId(payload);
  if (!dealId) return { allow: false, reason: 'rejected: malformed deal id' };

  const key = `deal:${dealId}`;
  if (alreadyDialed.has(key)) return { allow: false, reason: 'skipped: already dialed (idempotency)' };

  const phone = normalizePhone(contact?.phone);
  if (!phone) return { allow: false, reason: 'stopped: contact has no valid phone number' };

  if (!contact?.address || !String(contact.address).trim()) {
    return { allow: false, reason: 'stopped: empty address (hard stop)' };
  }

  if (allowlist.length && !allowlist.includes(phone)) {
    return { allow: false, reason: 'blocked: number not on test allowlist' };
  }

  if (dryRun) return { allow: false, dryRun: true, reason: `dry run: would dial deal ${dealId}`, key };

  return { allow: true, dealId, phone, key, retries: 0 };
}

module.exports = { guardOutboundCall, extractDealId, normalizePhone };
