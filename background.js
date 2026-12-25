/**
 * background.js
 * Manifest V3 Service Worker.
 * - Keeps Gemini API key strictly inside chrome.storage.local and out of page DOM.
 * - Executes official Gemini API requests only after user action.
 * - Injects content modules into the active tab only when user initiates scan/fill.
 */
'use strict';

importScripts('core/profileManager.js', 'ai/promptBuilder.js', 'ai/gemini.js');

const CONTENT_FILES = [
  'core/profileManager.js',
  'core/fieldDetector.js',
  'core/duplicateDetector.js',
  'core/fieldMatcher.js',
  'core/cursorAgent.js',
  'core/fieldFiller.js',
  'core/fieldVerifier.js',
  'core/formScanner.js',
  'core/jobScorer.js',
  'core/reportManager.js',
  'adapters/genericAdapter.js',
  'adapters/workdayAdapter.js',
  'adapters/greenhouseAdapter.js',
  'adapters/leverAdapter.js',
  'adapters/smartRecruitersAdapter.js',
  'adapters/successFactorsAdapter.js',
  'adapters/oracleAdapter.js',
  'adapters/taleoAdapter.js',
  'adapters/customPortalAdapter.js',
  'content.js'
];

async function injectContentScripts(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: false },
    files: CONTENT_FILES
  });
}

async function handleGeminiDraft(payload) {
  const { question, maxChars, maxWords, jobTitle, jobDescription, companyName } = payload || {};
  if (!self.UJA.promptBuilder.isEligibleForGemini(question)) {
    return {
      ok: false,
      text: '',
      error: 'This question is not eligible for AI drafting (contact, legal, salary, demographic, or consent field).'
    };
  }

  const stored = await chrome.storage.local.get(['geminiApiKey', 'geminiModel', 'universalProfile']);
  const apiKey = stored.geminiApiKey || '';
  const model = stored.geminiModel || self.UJA.gemini.DEFAULT_MODEL;
  const profile = stored.universalProfile || null;

  if (!apiKey) {
    return {
      ok: false,
      text: '',
      error: 'Gemini API key is missing. Configure it in Options to generate drafts.'
    };
  }

  const safeFacts = profile ? self.UJA.profileManager.getSafeFactsForAI(profile) : {};
  const prompt = self.UJA.promptBuilder.buildPrompt({
    question,
    maxChars: maxChars || 0,
    maxWords: maxWords || 0,
    jobTitle: jobTitle || (profile && profile.applicationContext && profile.applicationContext.jobTitle) || '',
    jobDescription: jobDescription || (profile && profile.applicationContext && profile.applicationContext.jobDescription) || '',
    companyName: companyName || (profile && profile.applicationContext && profile.applicationContext.companyName) || '',
    safeFacts
  });

  const result = await self.UJA.gemini.generateAnswer({ apiKey, model, prompt });
  if (!result.ok) return result;

  return {
    ok: true,
    text: result.text,
    model: result.model,
    wordCount: self.UJA.promptBuilder.countWords(result.text),
    charCount: result.text.length,
    factsUsed: Object.keys(safeFacts).filter((k) => {
      const v = safeFacts[k];
      return Array.isArray(v) ? v.length > 0 : Boolean(v);
    })
  };
}

async function handleGeminiMatchFields(payload) {
  const { fields } = payload || {};
  if (!Array.isArray(fields) || fields.length === 0) {
    return { ok: true, matches: [] };
  }

  const stored = await chrome.storage.local.get(['geminiApiKey', 'geminiModel', 'universalProfile']);
  const apiKey = stored.geminiApiKey || '';
  const model = stored.geminiModel || self.UJA.gemini.DEFAULT_MODEL;
  const profile = stored.universalProfile || null;

  if (!apiKey || !profile || !profile.candidateProfile) {
    return { ok: false, matches: [], error: 'Gemini API key or profile not configured.' };
  }

  const cp = profile.candidateProfile;
  const safeProfile = {
    careerPreferences: cp.careerPreferences || {},
    workAuthorization: cp.workAuthorization || {},
    employmentRestrictions: cp.employmentRestrictions || {},
    education: Array.isArray(cp.education)
      ? cp.education.slice(0, 3).map((e) => ({
        degree: e.degree || '',
        fieldOfStudy: e.fieldOfStudy || '',
        institution: e.institution || '',
        expectedGraduationYear: e.expectedGraduationYear || e.completionYear || '',
        cgpa: e.cgpa || '',
        result: e.result || '',
        activeBacklogs: e.activeBacklogs || ''
      }))
      : [],
    languages: Array.isArray(cp.languages) ? cp.languages : [],
    gender: (cp.personal && cp.personal.gender) || (cp.demographics && cp.demographics.gender) || '',
    customFields: cp.customFields || {},
    questionBank: Array.isArray(profile.questionBank)
      ? profile.questionBank
        .filter((q) => q && q.status !== 'manual' && q.label)
        .map((q) => ({ key: q.key, label: q.label, status: q.status }))
      : []
  };

  const compactFields = fields.map((f) => ({
    uid: f.uid,
    label: f.label,
    controlType: f.controlType,
    section: f.section || '',
    options: Array.isArray(f.options) ? f.options.slice(0, 30) : []
  }));

  const prompt = [
    'You are a semantic job application form field matcher.',
    'Match each paraphrased form field ONLY when the candidate profile clearly and unambiguously supports an answer.',
    'Rules:',
    '- Do NOT guess or invent values that are missing from the profile (e.g., passport, marital status, company-specific prior employment). Omit unsupported fields.',
    '- For fields with non-empty "options", set "value" to the EXACT option string from "options" that best matches the meaning of the profile value.',
    '- Do NOT match gender unless safeProfile.gender is explicitly non-empty.',
    '- Return a JSON array of objects: { "uid": string, "key": string, "value": string, "confidence": number (0 to 1), "reason": string }.',
    '- Only include matches with confidence >= 0.75.',
    '',
    'Candidate safe profile:',
    JSON.stringify(safeProfile),
    '',
    'Unmatched form fields:',
    JSON.stringify(compactFields)
  ].join('\n');

  const result = await self.UJA.gemini.generateJson({ apiKey, model, prompt });
  if (!result.ok || !Array.isArray(result.data)) {
    return { ok: false, matches: [], error: result.error || 'Invalid Gemini match output.' };
  }

  const validUids = new Set(compactFields.map((f) => f.uid));
  const fieldOptionsByUid = new Map(compactFields.map((f) => [f.uid, f.options]));
  const matches = [];

  for (const item of result.data) {
    if (!item || !validUids.has(item.uid)) continue;
    const conf = Number(item.confidence || 0);
    const val = item.value !== undefined && item.value !== null ? String(item.value).trim() : '';
    if (!val || conf < 0.75) continue;

    // Validate option exists when options were supplied
    const opts = fieldOptionsByUid.get(item.uid) || [];
    if (opts.length > 0 && !opts.some((o) => o.toLowerCase().trim() === val.toLowerCase().trim())) {
      continue;
    }

    matches.push({
      uid: item.uid,
      key: String(item.key || 'geminiSemantic'),
      value: val,
      confidence: Math.min(0.99, conf),
      reason: String(item.reason || 'Gemini semantic match')
    });
  }

  return { ok: true, matches, model: result.model };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === 'UJA_INJECT') {
    injectContentScripts(message.tabId)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'UJA_GEMINI_DRAFT') {
    handleGeminiDraft(message.payload)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, text: '', error: err.message }));
    return true;
  }

  if (message.type === 'UJA_GEMINI_MATCH_FIELDS') {
    handleGeminiMatchFields(message.payload)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, matches: [], error: err.message }));
    return true;
  }

  if (message.type === 'UJA_SET_BADGE') {
    const pct = Number(message.percent);
    const tabId = message.tabId;
    if (chrome.action && Number.isFinite(pct)) {
      const text = `${Math.max(0, Math.min(100, Math.round(pct)))}%`;
      const color = pct >= 70 ? '#16a34a' : pct >= 45 ? '#ea580c' : '#dc2626';
      const target = tabId ? { tabId } : {};
      chrome.action.setBadgeText({ ...target, text });
      chrome.action.setBadgeBackgroundColor({ ...target, color });
    }
    sendResponse({ ok: true });
    return true;
  }

  if (message.type === 'UJA_CLEAR_BADGE') {
    if (chrome.action) {
      const target = message.tabId ? { tabId: message.tabId } : {};
      chrome.action.setBadgeText({ ...target, text: '' });
    }
    sendResponse({ ok: true });
    return true;
  }

  if (message.type === 'UJA_CHECK_GEMINI_STATUS') {
    chrome.storage.local.get(['geminiApiKey', 'geminiModel']).then((stored) => {
      sendResponse({
        configured: Boolean(stored.geminiApiKey && String(stored.geminiApiKey).trim()),
        model: stored.geminiModel || self.UJA.gemini.DEFAULT_MODEL
      });
    });
    return true;
  }

  return false;
});
