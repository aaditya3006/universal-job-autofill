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

  const cleanText = self.UJA.promptBuilder.sanitizeDraft(result.text, { maxChars, maxWords });
  return {
    ok: true,
    text: cleanText,
    model: result.model,
    wordCount: self.UJA.promptBuilder.countWords(cleanText),
    charCount: cleanText.length,
    factsUsed: Object.keys(safeFacts).filter((k) => {
      const v = safeFacts[k];
      return Array.isArray(v) ? v.length > 0 : Boolean(v);
    })
  };
}

async function handleGeminiDraftBatch(payload) {
  const { questions, companyName, jobTitle, jobDescription } = payload || {};
  if (!Array.isArray(questions) || questions.length === 0) {
    return { ok: true, drafts: {} };
  }

  const eligible = questions.filter((q) => q && q.uid && self.UJA.promptBuilder.isEligibleForGemini(q.label));
  if (eligible.length === 0) {
    return { ok: true, drafts: {} };
  }

  const stored = await chrome.storage.local.get(['geminiApiKey', 'geminiModel', 'universalProfile']);
  const apiKey = stored.geminiApiKey || '';
  const model = stored.geminiModel || self.UJA.gemini.DEFAULT_MODEL;
  const profile = stored.universalProfile || null;

  if (!apiKey) {
    return { ok: false, drafts: {}, error: 'Gemini API key is missing. Configure it in Options.' };
  }

  const safeFacts = profile ? self.UJA.profileManager.getSafeFactsForAI(profile) : {};
  const ctxCompany = companyName || (profile && profile.applicationContext && profile.applicationContext.companyName) || '';
  const ctxTitle = jobTitle || (profile && profile.applicationContext && profile.applicationContext.jobTitle) || '';
  const ctxDesc = jobDescription || (profile && profile.applicationContext && profile.applicationContext.jobDescription) || '';

  const prompt = [
    'Answer ALL of the following job application questions in a natural, human-sounding, first-person voice using ONLY the verified candidate facts below.',
    'Humanization & style rules:',
    '- Sound like a real student/developer writing thoughtfully in plain, conversational English — NOT like an AI.',
    '- Vary sentence length naturally and use contractions where natural (I\'ve, I\'m, I\'d).',
    '- Mention concrete details from the candidate\'s real projects/experience/achievements when relevant.',
    '- AVOID AI clichés ("I am thrilled", "leverage my skills", "testament to", "delve into", "aligns seamlessly", "foster innovation", "hit the ground running").',
    '- Plain text ONLY: NEVER use Markdown formatting (**bold**, *italic*, # headings, backticks, or bullet symbols).',
    '- Do NOT invent dates, achievements, skills, employers, or qualifications.',
    '- Do NOT include phone numbers, email, residential addresses, or placeholders.',
    '- Strictly respect each question\'s maxChars / maxWords if > 0; otherwise keep each answer concise (60-120 words).',
    '- Return a JSON array with an entry for EVERY question: [{ "uid": string, "answer": string }].',
    '',
    ctxCompany ? `Company: ${ctxCompany}` : '',
    ctxTitle ? `Job title: ${ctxTitle}` : '',
    ctxDesc ? `Job description: ${String(ctxDesc).slice(0, 1000)}` : '',
    '',
    'Verified candidate facts (JSON):',
    JSON.stringify(safeFacts),
    '',
    'Questions to answer (answer EVERY single one):',
    JSON.stringify(eligible.map((q) => ({ uid: q.uid, question: q.label, maxChars: q.maxChars || 0, maxWords: q.maxWords || 0 })))
  ].filter(Boolean).join('\n');

  const result = await self.UJA.gemini.generateJson({ apiKey, model, prompt, maxOutputTokens: 4096 });
  if (!result.ok || !Array.isArray(result.data)) {
    return { ok: false, drafts: {}, error: result.error || 'Batch draft failed.' };
  }

  const qByUid = new Map(eligible.map((q) => [q.uid, q]));
  const drafts = {};
  for (const item of result.data) {
    if (item && item.uid && typeof item.answer === 'string' && item.answer.trim()) {
      const q = qByUid.get(item.uid) || {};
      drafts[item.uid] = self.UJA.promptBuilder.sanitizeDraft(item.answer, {
        maxChars: q.maxChars || 0,
        maxWords: q.maxWords || 0
      });
    }
  }
  return { ok: true, drafts, model: result.model };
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
    'You are an expert technical & job-application assistant.',
    'For each unmatched field below, determine the single most accurate answer:',
    '',
    'Case A — Objective Technical / Coding / CS / Aptitude / Logic MCQs (fields with "options" asking about algorithms, time/space complexity, data structures, programming languages, SQL, databases, OOP, web/API concepts, math, or output prediction):',
    '- Carefully solve the technical question and set "value" to the EXACT matching option string from "options" with utmost accuracy.',
    '- Set "key" to "technicalMcq" and confidence >= 0.90 when you are sure of the technical answer.',
    '',
    'Case B — Candidate / Personal / Preference fields (relocation, work mode, notice period, education, work authorization, etc.):',
    '- Match ONLY when safeProfile clearly supports the answer. Do NOT guess missing personal facts (e.g. passport, marital status, company-specific prior employment) — omit them.',
    '- For fields with non-empty "options", set "value" to the EXACT option string from "options".',
    '- Do NOT match gender unless safeProfile.gender is explicitly non-empty.',
    '',
    'Output format:',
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
  const rawList = Array.isArray(result.data)
    ? result.data
    : (result.data && (result.data.matches || result.data.results || result.data.answers || result.data.items)) || null;

  if (!result.ok || !Array.isArray(rawList)) {
    return { ok: false, matches: [], error: result.error || 'Invalid Gemini match output.' };
  }

  const validUids = new Set(compactFields.map((f) => f.uid));
  const fieldOptionsByUid = new Map(compactFields.map((f) => [f.uid, f.options]));
  const matches = [];

  for (const item of rawList) {
    if (!item || !validUids.has(item.uid)) continue;
    const conf = Number(item.confidence || 0);
    let val = item.value !== undefined && item.value !== null ? String(item.value).trim() : '';
    if (!val || conf < 0.75) continue;

    // Validate option exists when options were supplied (exact first, then unambiguous match)
    const opts = fieldOptionsByUid.get(item.uid) || [];
    if (opts.length > 0) {
      const exactOpt = opts.find((o) => o.toLowerCase().trim() === val.toLowerCase().trim());
      if (exactOpt) {
        val = exactOpt;
      } else {
        const fuzzyOpts = opts.filter((o) => {
          const lo = o.toLowerCase().trim();
          const lv = val.toLowerCase().trim();
          return lo.includes(lv) || lv.includes(lo);
        });
        if (fuzzyOpts.length === 1) {
          val = fuzzyOpts[0];
        } else {
          continue;
        }
      }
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

  if (message.type === 'UJA_GEMINI_DRAFT_BATCH') {
    handleGeminiDraftBatch(message.payload)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, drafts: {}, error: err.message }));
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
