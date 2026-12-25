/**
 * answerLibrary.js
 * Stores user-approved written answers separately from the permanent candidate profile.
 * Clearly labels company-specific answers so they are never accidentally reused for another employer.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});

  function normalizeQuestion(q) {
    return String(q || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function createAnswerEntry({ question, answer, companySpecific = false, companyName = '', jobTitle = '', factsUsed = [] }) {
    return {
      id: `ans_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      question: String(question || '').trim(),
      normalizedQuestion: normalizeQuestion(question),
      answer: String(answer || '').trim(),
      companySpecific: !!companySpecific,
      companyName: companySpecific ? String(companyName || '').trim() : '',
      jobTitle: String(jobTitle || '').trim(),
      factsUsed: Array.isArray(factsUsed) ? factsUsed : [],
      wordCount: String(answer || '').trim().split(/\s+/).filter(Boolean).length,
      charCount: String(answer || '').trim().length,
      savedAt: new Date().toISOString()
    };
  }

  /**
   * Find a previously approved answer matching this question.
   * NEVER returns a company-specific answer for a different company.
   */
  function findApprovedAnswer(library, question, currentCompany = '') {
    if (!Array.isArray(library)) return null;
    const nq = normalizeQuestion(question);
    const nc = normalizeQuestion(currentCompany);
    return library.find((entry) => {
      if (!entry || entry.normalizedQuestion !== nq) return false;
      if (entry.companySpecific) {
        return nc && normalizeQuestion(entry.companyName) === nc;
      }
      return true;
    }) || null;
  }

  UJA.answerLibrary = {
    createAnswerEntry,
    findApprovedAnswer,
    normalizeQuestion
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.answerLibrary;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
