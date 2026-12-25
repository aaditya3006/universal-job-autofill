/**
 * profileManager.js
 * Validates, loads, queries, and safely updates the universal candidate profile JSON.
 * Never hard-codes personal details. Preserves empty strings/arrays as "not supplied" (no null fabrication).
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});

  const ALLOWED_STATUSES = new Set(['ready', 'review', 'needs_input', 'manual']);
  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const REQUIRED_ROOT_SECTIONS = ['candidateProfile'];

  function isPlainObject(val) {
    return val !== null && typeof val === 'object' && !Array.isArray(val);
  }

  /**
   * Deep clone with prototype-pollution protection and optional null->empty string normalization.
   */
  function sanitizeValue(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeValue(item));
    }
    if (isPlainObject(value)) {
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        if (FORBIDDEN_KEYS.has(k)) continue;
        out[k] = sanitizeValue(v);
      }
      return out;
    }
    return '';
  }

  /**
   * Detect script-like payloads in imported profile strings (defense in depth).
   * Note: values are never executed as code, only assigned to form inputs/textContent.
   */
  function containsDangerousPayload(value, path = '') {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (/^javascript\s*:/i.test(trimmed) || /^data\s*:\s*text\/html/i.test(trimmed)) {
        return `Unsafe URI scheme detected at ${path || 'root'}`;
      }
      if (/<script\b[^>]*>/i.test(trimmed)) {
        return `Embedded <script> tag detected at ${path || 'root'}`;
      }
      return null;
    }
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const err = containsDangerousPayload(value[i], `${path}[${i}]`);
        if (err) return err;
      }
    } else if (isPlainObject(value)) {
      for (const [k, v] of Object.entries(value)) {
        if (FORBIDDEN_KEYS.has(k)) {
          return `Forbidden object key "${k}" detected at ${path || 'root'}`;
        }
        const err = containsDangerousPayload(v, path ? `${path}.${k}` : k);
        if (err) return err;
      }
    }
    return null;
  }

  /**
   * Validate an imported profile JSON object or string.
   * Returns { valid: boolean, errors: string[], warnings: string[], profile: object|null }
   */
  function validateProfile(input) {
    const errors = [];
    const warnings = [];
    let parsed = input;

    if (typeof input === 'string') {
      if (input.length > 5 * 1024 * 1024) {
        return { valid: false, errors: ['Profile JSON exceeds 5 MB size limit.'], warnings, profile: null };
      }
      try {
        parsed = JSON.parse(input);
      } catch (e) {
        return { valid: false, errors: [`Invalid JSON: ${e.message}`], warnings, profile: null };
      }
    }

    if (!isPlainObject(parsed)) {
      return { valid: false, errors: ['Root of profile JSON must be an object.'], warnings, profile: null };
    }

    for (const sec of REQUIRED_ROOT_SECTIONS) {
      if (!isPlainObject(parsed[sec])) {
        errors.push(`Missing required object section: "${sec}".`);
      }
    }

    // Security check before sanitizing
    const danger = containsDangerousPayload(parsed);
    if (danger) {
      errors.push(danger);
    }

    if (errors.length > 0) {
      return { valid: false, errors, warnings, profile: null };
    }

    const sanitized = sanitizeValue(parsed);

    // Ensure canonical sections exist without inventing values
    sanitized.candidateProfile = isPlainObject(sanitized.candidateProfile) ? sanitized.candidateProfile : {};
    const cp = sanitized.candidateProfile;
    if (!isPlainObject(cp.personal)) cp.personal = {};
    if (!Array.isArray(cp.education)) cp.education = [];
    if (!Array.isArray(cp.workExperience)) cp.workExperience = [];
    if (!Array.isArray(cp.projects)) cp.projects = [];
    if (!Array.isArray(cp.certifications)) cp.certifications = [];
    if (!Array.isArray(cp.achievements)) cp.achievements = [];
    if (!Array.isArray(cp.languages)) cp.languages = [];
    if (cp.skills === undefined) cp.skills = [];
    if (!isPlainObject(cp.careerPreferences)) cp.careerPreferences = {};
    if (!isPlainObject(cp.workAuthorization)) cp.workAuthorization = {};
    if (!isPlainObject(cp.employmentRestrictions)) cp.employmentRestrictions = {};
    if (cp.professionalSummary === undefined) cp.professionalSummary = '';
    if (cp.interviewAnswers === undefined) cp.interviewAnswers = {};

    if (!isPlainObject(sanitized.applicationContext)) {
      sanitized.applicationContext = {
        companyName: '',
        jobTitle: '',
        jobDescription: '',
        answersForThisApplication: {}
      };
      warnings.push('Added empty "applicationContext" section.');
    }

    if (!Array.isArray(sanitized.questionBank)) {
      sanitized.questionBank = [];
      warnings.push('No "questionBank" array found; semantic aliases will rely on built-in rules.');
    } else {
      sanitized.questionBank = sanitized.questionBank.filter((entry, idx) => {
        if (!isPlainObject(entry) || !entry.key || !entry.valuePath) {
          warnings.push(`Skipped invalid questionBank entry at index ${idx}.`);
          return false;
        }
        if (entry.status && !ALLOWED_STATUSES.has(entry.status)) {
          warnings.push(`Unknown status "${entry.status}" on questionBank["${entry.key}"]; defaulting to "review".`);
          entry.status = 'review';
        }
        if (!Array.isArray(entry.aliases)) entry.aliases = [];
        return true;
      });
    }

    if (!isPlainObject(sanitized.automationGuidance)) {
      sanitized.automationGuidance = {
        autofillOnlyWhen: [],
        alwaysAskBeforeFilling: [
          'Company-specific referral source',
          'Prior employment or application history with the employer',
          'Role-specific eligibility and certifications',
          'Security clearance',
          'Salary fields when the portal asks for a different pay period or structure',
          'Any question whose meaning is ambiguous'
        ],
        alwaysManual: [
          'Electronic signatures',
          'Consent checkboxes',
          'Terms and conditions',
          'Accuracy declarations',
          'Voluntary demographic disclosures',
          'Final application submission'
        ]
      };
    }

    return { valid: true, errors, warnings, profile: sanitized };
  }

  /**
   * Read a value using a dot/bracket JSON path, e.g.:
   * "candidateProfile.personal.firstName"
   * "candidateProfile.education[0].university"
   */
  function getByPath(obj, pathStr) {
    if (!obj || typeof pathStr !== 'string' || !pathStr.trim()) return undefined;
    const tokens = pathStr
      .replace(/\[(\d+)\]/g, '.$1')
      .split('.')
      .map((t) => t.trim())
      .filter(Boolean);

    let curr = obj;
    for (const token of tokens) {
      if (FORBIDDEN_KEYS.has(token)) return undefined;
      if (curr === null || curr === undefined) return undefined;
      if (Array.isArray(curr)) {
        const idx = Number(token);
        if (!Number.isInteger(idx) || idx < 0 || idx >= curr.length) return undefined;
        curr = curr[idx];
      } else if (typeof curr === 'object' && Object.prototype.hasOwnProperty.call(curr, token)) {
        curr = curr[token];
      } else {
        return undefined;
      }
    }
    return curr;
  }

  /**
   * Set a value at a dot/bracket path immutably on a shallow-cloned root or in-place copy.
   * Only called after explicit user confirmation.
   */
  function setByPath(profile, pathStr, value) {
    if (!isPlainObject(profile) || typeof pathStr !== 'string') return profile;
    const copy = sanitizeValue(profile);
    const tokens = pathStr
      .replace(/\[(\d+)\]/g, '.$1')
      .split('.')
      .map((t) => t.trim())
      .filter(Boolean);

    let curr = copy;
    for (let i = 0; i < tokens.length - 1; i++) {
      const token = tokens[i];
      if (FORBIDDEN_KEYS.has(token)) return copy;
      const nextToken = tokens[i + 1];
      const nextIsIndex = /^\d+$/.test(nextToken);
      if (curr[token] === undefined || typeof curr[token] !== 'object') {
        curr[token] = nextIsIndex ? [] : {};
      }
      curr = curr[token];
    }
    const last = tokens[tokens.length - 1];
    if (!FORBIDDEN_KEYS.has(last)) {
      curr[last] = sanitizeValue(value);
    }
    return copy;
  }

  /**
   * Check whether a value is considered "supplied" (not empty string, empty array, null, undefined).
   */
  function isSupplied(val) {
    if (val === null || val === undefined) return false;
    if (typeof val === 'string') return val.trim().length > 0;
    if (Array.isArray(val)) return val.length > 0;
    if (typeof val === 'boolean') return true;
    if (typeof val === 'number') return Number.isFinite(val);
    if (typeof val === 'object') return Object.keys(val).length > 0;
    return false;
  }

  /**
   * Flatten skills whether stored as array of strings or categorized object.
   */
  function flattenSkills(skills) {
    if (!skills) return [];
    if (Array.isArray(skills)) {
      return skills
        .map((s) => (typeof s === 'string' ? s.trim() : s && (s.name || s.skill || '')))
        .filter(Boolean);
    }
    if (isPlainObject(skills)) {
      const out = [];
      for (const val of Object.values(skills)) {
        out.push(...flattenSkills(val));
      }
      return Array.from(new Set(out));
    }
    return [];
  }

  /**
   * Look up a questionBank entry by key.
   */
  function getQuestionEntry(profile, key) {
    if (!profile || !Array.isArray(profile.questionBank)) return null;
    return profile.questionBank.find((q) => q && q.key === key) || null;
  }

  /**
   * Export profile stripped of any accidental API keys/secrets.
   */
  function exportProfile(profile) {
    const clean = sanitizeValue(profile);
    delete clean.geminiApiKey;
    delete clean.apiKey;
    delete clean.resumeDataUrl;
    return JSON.stringify(clean, null, 2);
  }

  /**
   * Summarize profile stats for UI display (no PII logged).
   */
  function summarizeProfile(profile) {
    if (!isPlainObject(profile) || !isPlainObject(profile.candidateProfile)) {
      return { loaded: false, questionBankCount: 0, educationCount: 0, workCount: 0, skillCount: 0 };
    }
    const cp = profile.candidateProfile;
    const p = isPlainObject(cp.personal) ? cp.personal : {};
    const displayName = p.fullName || [p.firstName, p.lastName].filter(Boolean).join(' ') || 'Loaded profile';
    return {
      loaded: true,
      displayName,
      questionBankCount: Array.isArray(profile.questionBank) ? profile.questionBank.length : 0,
      educationCount: Array.isArray(cp.education) ? cp.education.length : 0,
      workCount: Array.isArray(cp.workExperience) ? cp.workExperience.length : 0,
      projectCount: Array.isArray(cp.projects) ? cp.projects.length : 0,
      certificationCount: Array.isArray(cp.certifications) ? cp.certifications.length : 0,
      skillCount: flattenSkills(cp.skills).length
    };
  }

  /**
   * Extract minimal non-PII facts for Gemini prompts (excludes phone, email, address, DOB, demographics).
   */
  function getSafeFactsForAI(profile) {
    if (!isPlainObject(profile) || !isPlainObject(profile.candidateProfile)) return {};
    const cp = profile.candidateProfile;
    const p = isPlainObject(cp.personal) ? cp.personal : {};
    return {
      headline: p.headline || p.title || '',
      summary: typeof cp.professionalSummary === 'string'
        ? cp.professionalSummary
        : (cp.professionalSummary && (cp.professionalSummary.short || cp.professionalSummary.long)) || '',
      education: (Array.isArray(cp.education) ? cp.education : []).map((e) => ({
        degree: e.degree || e.level || '',
        fieldOfStudy: e.fieldOfStudy || e.branch || e.major || '',
        institution: e.university || e.institution || e.college || '',
        graduationYear: e.graduationYear || e.endYear || e.endDate || '',
        cgpa: e.cgpa || e.gpa || ''
      })),
      workExperience: (Array.isArray(cp.workExperience) ? cp.workExperience : []).map((w) => ({
        title: w.title || w.designation || w.role || '',
        company: w.company || w.employer || '',
        employmentType: w.employmentType || w.type || '',
        startDate: w.startDate || '',
        endDate: w.endDate || '',
        highlights: w.responsibilities || w.highlights || w.description || ''
      })),
      skills: flattenSkills(cp.skills).slice(0, 40),
      projects: (Array.isArray(cp.projects) ? cp.projects : []).map((pr) => ({
        name: pr.name || pr.title || '',
        description: pr.description || pr.summary || '',
        technologies: pr.technologies || pr.techStack || []
      })),
      certifications: (Array.isArray(cp.certifications) ? cp.certifications : []).map((c) =>
        typeof c === 'string' ? c : (c.name || c.title || '')
      ).filter(Boolean),
      achievements: (Array.isArray(cp.achievements) ? cp.achievements : []).map((a) =>
        typeof a === 'string' ? a : (a.title || a.description || '')
      ).filter(Boolean)
    };
  }

  /**
   * Generate a safe camelCase key from a field label.
   */
  function makeSafeKey(label) {
    const cleaned = String(label || '')
      .replace(/[^a-zA-Z0-9\s]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (cleaned.length === 0) return 'customField';
    return cleaned
      .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
      .join('')
      .slice(0, 48);
  }

  /**
   * Add or update a user-approved newly captured field value in the universal profile JSON.
   * Updates the target path (existing empty valuePath or candidateProfile.customFields.<key>
   * or applicationContext.answersForThisApplication.<key>) and ensures a matching questionBank entry.
   */
  function addOrUpdateLearnedField(profile, item) {
    if (!isPlainObject(profile) || !item || !item.label) return profile;
    const key = item.key || makeSafeKey(item.label);
    const valuePath = item.valuePath || (
      item.companySpecific
        ? `applicationContext.answersForThisApplication.${key}`
        : `candidateProfile.customFields.${key}`
    );

    const updated = setByPath(profile, valuePath, item.value);
    if (!Array.isArray(updated.questionBank)) updated.questionBank = [];

    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    const nLabel = norm(item.label);
    const aliasesToAdd = Array.from(new Set(
      [item.label, ...(Array.isArray(item.aliases) ? item.aliases : [])].filter(Boolean)
    ));

    const existing = updated.questionBank.find(
      (q) => q && (q.key === key || norm(q.label) === nLabel || q.valuePath === valuePath)
    );

    if (existing) {
      existing.valuePath = valuePath;
      existing.status = item.companySpecific ? 'review' : 'ready';
      existing.aliases = Array.from(new Set([...(existing.aliases || []), ...aliasesToAdd]));
    } else {
      updated.questionBank.push({
        key,
        label: String(item.label).trim(),
        aliases: aliasesToAdd,
        valuePath,
        status: item.companySpecific ? 'review' : 'ready',
        note: item.companySpecific
          ? 'Captured from application form (company-specific — review before reuse).'
          : 'Captured from user-filled application form.'
      });
    }

    return updated;
  }

  UJA.profileManager = {
    validateProfile,
    getByPath,
    setByPath,
    addOrUpdateLearnedField,
    makeSafeKey,
    isSupplied,
    flattenSkills,
    getQuestionEntry,
    exportProfile,
    summarizeProfile,
    getSafeFactsForAI,
    sanitizeValue
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.profileManager;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
