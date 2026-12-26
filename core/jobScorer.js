/**
 * jobScorer.js
 * Calculates an estimated "Chance of Selection" percentage on ANY webpage
 * by comparing the visible page/job description text against:
 *  - Every skill in the candidate's profile JSON
 *  - Education, Experience, Certifications, Projects, Languages, and Location/Work Auth
 *
 * Pure read-only analysis — never modifies the webpage DOM.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});
  const pm = UJA.profileManager || (typeof require === 'function' ? require('./profileManager') : null);

  function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function normText(str) {
    return String(str || '').toLowerCase().replace(/\s+/g, ' ');
  }

  /**
   * Check whether a skill or keyword appears in text cleanly (handles C++, C#, CI/CD, Node.js, etc.).
   */
  function termMatches(haystackLower, term, originalText = '') {
    const raw = String(term || '').trim();
    if (!raw || raw.length < 1) return false;
    // Single-letter skills (e.g. "C", "R") must match uppercase only and not follow degree symbol / punctuation like "17°C"
    if (raw.length === 1 && /[a-z]/i.test(raw) && originalText) {
      const upper = raw.toUpperCase();
      return new RegExp(`(?:^|[\\s,;/|(])${escapeRegExp(upper)}(?:$|[\\s,;/|)])`).test(originalText);
    }
    const lower = raw.toLowerCase();
    const escaped = escapeRegExp(lower);
    const left = /[a-z0-9]/.test(lower[0]) ? '(?:^|[^a-z0-9_])' : '(?:^|\\s|[^a-z0-9_])';
    const right = /[a-z0-9]/.test(lower[lower.length - 1]) ? '(?:$|[^a-z0-9_+#])' : '(?:$|\\s|[^a-z0-9_])';
    return new RegExp(`${left}${escaped}${right}`, 'i').test(haystackLower);
  }

  const KNOWN_JOB_HOST_RE = /(linkedin\.com|myworkdayjobs\.com|workday\.com|greenhouse\.io|lever\.co|indeed\.|naukri\.com|internshala\.com|smartrecruiters\.com|taleo\.net|icims\.com|ashbyhq\.com|wellfound\.com|glassdoor\.|ziprecruiter\.com|monster\.|foundit\.in|unstop\.com)/i;
  const JOB_URL_RE = /\/(jobs?|careers?|positions?|openings?|internship|apply)\b/i;
  const JOB_TEXT_SIGNALS = [
    /\bjob\s+description\b/i,
    /\bresponsibilities\b/i,
    /\bwhat\s+you\s+will\s+(do|bring)\b/i,
    /\bqualifications?\b/i,
    /\brequirements?\b/i,
    /\babout\s+the\s+(role|opportunity|job|position)\b/i,
    /\bfull[- ]?time\b/i,
    /\binternship\b/i,
    /\bapply\s+(now|here)\b/i,
    /\bstipend\b/i,
    /\bsalary\b/i,
    /\bequal\s+opportunity\s+employer\b/i
  ];
  const NON_JOB_HOST_RE = /(web\.whatsapp\.com|mail\.google\.com|youtube\.com|netflix\.com|instagram\.com|facebook\.com|x\.com|twitter\.com|reddit\.com|chatgpt\.com|claude\.ai|gemini\.google\.com|docs\.google\.com|drive\.google\.com)/i;

  function detectIsJobPage(pageText, meta = {}) {
    const host = String(meta.hostname || '').toLowerCase();
    const path = String(meta.pathname || '').toLowerCase();
    const urlStr = `${host}${path}`;
    if (NON_JOB_HOST_RE.test(host)) return false;
    if (KNOWN_JOB_HOST_RE.test(host) && (JOB_URL_RE.test(path) || !/linkedin\.com/i.test(host))) return true;
    if (JOB_URL_RE.test(urlStr)) return true;

    const text = String(pageText || '');
    let hits = 0;
    for (const re of JOB_TEXT_SIGNALS) {
      if (re.test(text)) hits++;
      if (hits >= 2) return true;
    }
    return false;
  }

  function uniqueNonEmpty(arr) {
    const seen = new Set();
    const out = [];
    for (const item of arr || []) {
      const s = String(item || '').trim();
      if (!s) continue;
      const key = s.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
    }
    return out;
  }

  /**
   * Score any page text against the candidate's universal profile JSON.
   */
  function scoreJobMatch(pageText, profile, meta = {}) {
    const originalText = String(pageText || '');
    const text = normText(originalText);
    const isJobPage = detectIsJobPage(originalText, meta);
    const cp = (profile && profile.candidateProfile) || {};

    if (!isJobPage && !meta.forceScore) {
      return {
        isJobPage: false,
        chancePercent: 0,
        label: 'Not a job page',
        matchedSkills: [],
        missingSkills: [],
        totalSkills: 0,
        skillPercent: 0,
        profileMatchedCount: 0,
        profileTotalCount: 0,
        profilePercent: 0,
        profileBreakdown: [],
        pageTitle: meta.title || '',
        hostname: meta.hostname || ''
      };
    }

    // 1. Skills matching
    const rawSkills = pm && typeof pm.flattenSkills === 'function'
      ? pm.flattenSkills(cp.skills)
      : Array.isArray(cp.skills) ? cp.skills : [];
    const skills = uniqueNonEmpty(rawSkills);
    const matchedSkills = [];
    const missingSkills = [];

    for (const skill of skills) {
      if (text && termMatches(text, skill, originalText)) {
        matchedSkills.push(skill);
      } else {
        missingSkills.push(skill);
      }
    }

    // 2. Profile attribute categories matching
    const profileBreakdown = [];

    const checkCategory = (category, items) => {
      const cleanItems = uniqueNonEmpty(items);
      if (cleanItems.length === 0) return;
      const matched = text ? cleanItems.filter((it) => termMatches(text, it)) : [];
      profileBreakdown.push({
        category,
        matched: matched.length,
        total: cleanItems.length,
        matchedItems: matched,
        missingItems: cleanItems.filter((it) => !matched.includes(it))
      });
    };

    // Education keywords
    const eduTerms = [];
    if (Array.isArray(cp.education)) {
      for (const e of cp.education) {
        if (!e) continue;
        if (e.degree) {
          eduTerms.push(e.degree);
          if (/bachelor/i.test(e.degree)) eduTerms.push('B.Tech');
        }
        if (e.fieldOfStudy) {
          const cleanField = e.fieldOfStudy.replace(/\(.*?\)/g, '').trim();
          eduTerms.push(cleanField);
          if (/computer\s+science/i.test(cleanField)) eduTerms.push('Computer Science');
          if (/information\s+technology/i.test(cleanField)) eduTerms.push('Information Technology');
          if (/engineering/i.test(cleanField)) eduTerms.push('Engineering');
        }
        if (e.specialization) eduTerms.push(e.specialization);
        if (e.expectedGraduationYear) eduTerms.push(String(e.expectedGraduationYear));
      }
    }
    checkCategory('Education', eduTerms);

    // Experience / Role titles
    const expTerms = [];
    if (Array.isArray(cp.workExperience)) {
      for (const w of cp.workExperience) {
        if (!w) continue;
        if (w.jobTitle) expTerms.push(w.jobTitle);
        if (w.employmentType) expTerms.push(w.employmentType);
        if (w.workMode) expTerms.push(w.workMode);
      }
    }
    checkCategory('Experience', expTerms);

    // Certifications
    const certTerms = [];
    if (Array.isArray(cp.certifications)) {
      for (const c of cp.certifications) {
        if (!c) continue;
        if (c.name) certTerms.push(c.name.replace(/certification/i, '').trim());
      }
    }
    checkCategory('Certifications', certTerms);

    // Languages
    const langTerms = [];
    if (Array.isArray(cp.languages)) {
      for (const l of cp.languages) {
        if (typeof l === 'string') langTerms.push(l);
        else if (l && (l.language || l.name)) langTerms.push(l.language || l.name);
      }
    }
    checkCategory('Languages', langTerms);

    // Location & Work Authorization
    const locTerms = [];
    if (cp.personal && cp.personal.address && cp.personal.address.city) locTerms.push(cp.personal.address.city);
    if (cp.workAuthorization && cp.workAuthorization.country) locTerms.push(cp.workAuthorization.country);
    if (cp.careerPreferences && Array.isArray(cp.careerPreferences.preferredLocations)) {
      for (const loc of cp.careerPreferences.preferredLocations) {
        if (loc && !/^anywhere$/i.test(loc)) locTerms.push(loc);
      }
    }
    checkCategory('Location & Auth', locTerms);

    // Role & Domain Relevance (matches job title / role keywords against candidate's profile)
    const roleTerms = [];
    if (cp.careerPreferences && Array.isArray(cp.careerPreferences.availabilityType)) {
      for (const a of cp.careerPreferences.availabilityType) {
        if (/intern/i.test(a)) roleTerms.push('Intern', 'Internship');
        if (/full[- ]?time/i.test(a)) roleTerms.push('Full time', 'Full-time');
      }
    }
    if (cp.professionalSummary) {
      for (const kw of ['Software', 'Backend', 'Full-stack', 'Developer', 'Development', 'Data', 'AI', 'Engineering']) {
        if (termMatches(normText(cp.professionalSummary), kw, cp.professionalSummary)) roleTerms.push(kw);
      }
    }
    checkCategory('Role & Domain', roleTerms);

    const profileMatchedCount = profileBreakdown.reduce((sum, c) => sum + c.matched, 0);
    const profileTotalCount = profileBreakdown.reduce((sum, c) => sum + c.total, 0);

    // Realistic skill denominator: a typical JD only lists ~6-10 skills, not all 45+ skills on a full resume.
    const skillTarget = skills.length > 0 ? Math.min(skills.length, Math.max(6, matchedSkills.length + 2)) : 0;
    const skillRatio = skillTarget > 0 ? Math.min(1, matchedSkills.length / skillTarget) : 0;
    const profileRatio = profileTotalCount > 0 ? profileMatchedCount / profileTotalCount : 0;

    // Weighted selection chance: 55% skills match + 45% role & profile attributes match
    let chancePercent = 0;
    if (skills.length > 0 && profileTotalCount > 0) {
      chancePercent = Math.round((skillRatio * 0.55 + profileRatio * 0.45) * 100);
    } else if (skills.length > 0) {
      chancePercent = Math.round(skillRatio * 100);
    } else if (profileTotalCount > 0) {
      chancePercent = Math.round(profileRatio * 100);
    }
    chancePercent = Math.max(0, Math.min(100, chancePercent));

    const label = chancePercent >= 70 ? 'Strong Match' : chancePercent >= 45 ? 'Good Match' : chancePercent >= 20 ? 'Partial Match' : 'Low Match';

    return {
      isJobPage: true,
      chancePercent,
      label,
      matchedSkills,
      missingSkills,
      totalSkills: skills.length,
      skillPercent: Math.round(skillRatio * 100),
      profileMatchedCount,
      profileTotalCount,
      profilePercent: Math.round(profileRatio * 100),
      profileBreakdown,
      pageTitle: meta.title || '',
      hostname: meta.hostname || ''
    };
  }

  /**
   * Extract visible text from the current document safely (no DOM modification).
   */
  function extractPageText(doc) {
    if (!doc || !doc.body) return '';
    return String(doc.body.innerText || doc.body.textContent || '');
  }

  UJA.jobScorer = {
    scoreJobMatch,
    extractPageText,
    termMatches,
    detectIsJobPage
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.jobScorer;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
