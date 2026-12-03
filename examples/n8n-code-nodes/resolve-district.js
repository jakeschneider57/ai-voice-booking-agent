/**
 * resolve-district.js
 *
 * Pattern: let the LLM handle the fuzzy parsing, and let code own the IDs.
 *
 * An upstream GPT-4o-mini call (temperature 0, max ~100 tokens, JSON only) turns a free-form
 * region string ("0420: Charlottesville", a raw street address, ...) into
 *   { "district": "<name>", "confidence": 0.0-1.0 }
 * This node maps that name to CRM calendar/workgroup IDs. It falls back to
 * deterministic matching when the model is unsure, returns something unknown, or the
 * response doesn't parse.
 *
 * Example data below is fictional.
 */

const DISTRICTS = {
  // name            CRM workgroup + calendar section IDs (placeholders)
  richmond:        { workgroupId: 'WG_EAST',  sectionId: 'SEC_101', state: 'VA' },
  charlottesville: { workgroupId: 'WG_EAST',  sectionId: 'SEC_102', state: 'VA' },
  raleigh:         { workgroupId: 'WG_SOUTH', sectionId: 'SEC_201', state: 'NC' },
  charleston:      { workgroupId: 'WG_SOUTH', sectionId: 'SEC_301', state: 'SC' },
};

const MIN_CONFIDENCE = 0.8;

function safeParse(raw) {
  if (raw && typeof raw === 'object') return raw;
  try {
    // models sometimes wrap JSON in a code fence
    return JSON.parse(String(raw).replace(/^```(json)?|```$/gm, '').trim());
  } catch {
    return null;
  }
}

/** Deterministic fallback: the first known district name that appears in the input text. */
function ruleBasedMatch(text) {
  const t = String(text || '').toLowerCase();
  return Object.keys(DISTRICTS).find(name => t.includes(name)) || null;
}

/**
 * @param {string} rawInput   the original free-form region text
 * @param {string|object} llmOutput  raw model output
 * @returns {{district: string|null, ids: object|null, source: 'llm'|'fallback'|'unresolved'}}
 */
function resolveDistrict(rawInput, llmOutput) {
  const parsed = safeParse(llmOutput);
  const name = parsed && typeof parsed.district === 'string' ? parsed.district.trim().toLowerCase() : null;
  const confident = parsed && Number(parsed.confidence) >= MIN_CONFIDENCE;

  if (name && confident && DISTRICTS[name]) {
    return { district: name, ids: DISTRICTS[name], source: 'llm' };
  }

  const fallback = ruleBasedMatch(rawInput);
  if (fallback) return { district: fallback, ids: DISTRICTS[fallback], source: 'fallback' };

  return { district: null, ids: null, source: 'unresolved' };
}

module.exports = { resolveDistrict, DISTRICTS, MIN_CONFIDENCE };
