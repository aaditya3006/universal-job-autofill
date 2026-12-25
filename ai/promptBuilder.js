/**
 * promptBuilder.js
 * Builds minimal-data prompts for Gemini for open-ended written application questions ONLY.
 * Never includes phone, email, residential address, DOB, or demographic disclosures.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});

  const DISALLOWED_QUESTION_PATTERNS = [
    /\b(email|phone|mobile|address|date\s*of\s*birth|dob|ssn|pan|aadhaar|passport)\b/i,
    /\b(work\s*authorization|visa\s*sponsorship|legally\s+authorized)\b/i,
    /\b(salary|ctc|compensation|expected\s+pay|current\s+pay)\b/i,
    /\b(consent|terms\s+and\s+conditions|i\s+agree|declaration|signature|gender|race|ethnicity|veteran|disability)\b/i
  ];

  function isEligibleForGemini(question) {
    const q = String(question || '').trim();
    if (!q || q.length < 8) return false;
    return !DISALLOWED_QUESTION_PATTERNS.some((re) => re.test(q));
  }

  function countWords(text) {
    return String(text || '').trim().split(/\s+/).filter(Boolean).length;
  }

  function buildPrompt({ question, maxChars = 0, maxWords = 0, jobTitle = '', jobDescription = '', companyName = '', safeFacts = {} }) {
    const limits = [];
    if (maxWords > 0) limits.push(`Maximum ${maxWords} words.`);
    if (maxChars > 0) limits.push(`Maximum ${maxChars} characters.`);

    const lines = [
      'Write an authentic, first-person response to a job application question using ONLY the verified candidate facts provided below.',
      'Style rules:',
      '- Natural, clear, conversational English.',
      '- Specific to the role and company when provided.',
      '- Concise and direct; avoid buzzwords, exaggeration, or generic corporate filler.',
      '- Do NOT invent dates, achievements, skills, employers, or qualifications.',
      '- Do NOT include contact details, addresses, or placeholders.',
      limits.length ? `Length constraint: ${limits.join(' ')}` : 'Length: concise (about 80-150 words).',
      '',
      `Question: ${question}`,
      companyName ? `Company: ${companyName}` : '',
      jobTitle ? `Job title: ${jobTitle}` : '',
      jobDescription ? `Relevant job description: ${String(jobDescription).slice(0, 1200)}` : '',
      '',
      'Verified candidate facts (JSON):',
      JSON.stringify(safeFacts, null, 2)
    ].filter((l) => l !== null && l !== undefined);

    return lines.join('\n');
  }

  UJA.promptBuilder = {
    isEligibleForGemini,
    buildPrompt,
    countWords
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.promptBuilder;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
