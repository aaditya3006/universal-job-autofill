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

  function stripMarkdown(text) {
    return String(text || '')
      .replace(/\*\*([\s\S]*?)\*\*/g, '$1')
      .replace(/__([\s\S]*?)__/g, '$1')
      .replace(/(^|\s)\*([^*\n]+)\*(?=\s|[.,!?;:]|$)/g, '$1$2')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s*[-*•]\s+/gm, '')
      .replace(/\*\*/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function sanitizeDraft(text, { maxChars = 0, maxWords = 0 } = {}) {
    let out = stripMarkdown(text);
    if (maxWords > 0) {
      const words = out.split(/\s+/).filter(Boolean);
      if (words.length > maxWords) {
        out = words.slice(0, maxWords).join(' ');
      }
    }
    if (maxChars > 0 && out.length > maxChars) {
      out = out.slice(0, maxChars);
      const lastSpace = out.lastIndexOf(' ');
      if (lastSpace > Math.floor(maxChars * 0.6)) {
        out = out.slice(0, lastSpace);
      }
      out = out.trim();
    }
    return out;
  }

  function buildPrompt({ question, maxChars = 0, maxWords = 0, jobTitle = '', jobDescription = '', companyName = '', safeFacts = {} }) {
    const limits = [];
    if (maxWords > 0) limits.push(`Maximum ${maxWords} words.`);
    if (maxChars > 0) limits.push(`Maximum ${maxChars} characters.`);

    const lines = [
      'Write a natural, human-sounding, first-person response to this job application question using ONLY the verified candidate facts below.',
      'Humanization & style rules:',
      '- Sound like a real student/developer writing thoughtfully in plain, conversational English — NOT like an AI.',
      '- Vary sentence length naturally. Use contractions where natural (I\'ve, I\'m, I\'d).',
      '- Mention concrete details from the candidate\'s real work (e.g., specific project names, technologies, or hackathon/internship experience) when relevant.',
      '- AVOID robotic AI clichés such as: "I am thrilled", "I am eager to leverage", "testament to", "delve into", "aligns seamlessly", "foster innovation", "dynamic environment", "hit the ground running", or bulleted lists unless asked.',
      '- Specific to the company and role when provided.',
      '- Plain text ONLY: NEVER use Markdown formatting (**bold**, *italic*, # headings, backticks, or bullet lists).',
      '- Do NOT invent dates, achievements, skills, employers, or qualifications.',
      '- Do NOT include phone numbers, email, addresses, or placeholders.',
      limits.length ? `Strict length limit: ${limits.join(' ')} Never exceed it.` : 'Length: concise and natural (around 60-120 words).',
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
    countWords,
    stripMarkdown,
    sanitizeDraft
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.promptBuilder;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
