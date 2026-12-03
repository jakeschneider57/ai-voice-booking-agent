/**
 * misuse-classifier.js
 *
 * Post-call misuse detection: parses the classifier's output and decides whether to alert.
 *
 * Design choices:
 *  - Fail OPEN: a malformed or missing classification never produces an alert (avoids alert
 *    fatigue). It is logged as `CLASSIFICATION_FAILED` so it is still visible.
 *  - String sentinels: the downstream n8n IF node compares strings only, because loose type
 *    validation once matched boolean false to the string "false".
 *  - No public recording URLs: removed from anything that leaves the workflow.
 */

const CATEGORIES = new Set([
  'off_topic',
  'injection_attempt',
  'unauthorized_info',
  'abusive',
  'not_a_genuine_lead',
]);

const SENTINEL = {
  ALERT: 'ALERT',
  NO_ALERT: 'NO_ALERT',
  FAILED: 'CLASSIFICATION_FAILED',
};

function parseClassification(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw.replace(/^```(json)?|```$/gm, '').trim());
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;
  if (obj.verdict !== 'IN_SCOPE' && obj.verdict !== 'OUT_OF_SCOPE') return null;
  return obj;
}

/** Remove recording links and other URLs from text that will be posted elsewhere. */
function stripUrls(text) {
  return String(text || '').replace(/https?:\/\/\S+/gi, '[link removed]');
}

/**
 * @param {string|object} classifierOutput  raw LLM output
 * @param {object} call  { callId, dealId, summary }
 * @returns {{ decision: string, message?: string }}
 */
function decideAlert(classifierOutput, call) {
  const c = parseClassification(classifierOutput);
  if (!c) return { decision: SENTINEL.FAILED };
  if (c.verdict === 'IN_SCOPE') return { decision: SENTINEL.NO_ALERT };

  const category = CATEGORIES.has(c.category) ? c.category : 'off_topic';
  const reason = stripUrls(c.reason).slice(0, 300);
  const summary = stripUrls(call.summary).slice(0, 500);

  // BB-code formatting for the CRM's IM channel
  const message =
    `[B]Voice agent: call flagged[/B]\n` +
    `Category: ${category}\n` +
    `Reason: ${reason}\n` +
    `Summary: ${summary}\n` +
    `Deal: #${call.dealId}`;

  return { decision: SENTINEL.ALERT, message };
}

module.exports = { decideAlert, parseClassification, stripUrls, SENTINEL };
