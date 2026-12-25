/**
 * duplicateDetector.js
 * Prevents duplicate entries for repeating blocks (education, workExperience, certifications, languages, projects).
 * Running the extension multiple times must never create duplicates.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});

  function norm(val) {
    return String(val || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .trim();
  }

  /**
   * Produce a canonical deduplication key for a profile entry.
   */
  function getEntryFingerprint(blockType, entry) {
    if (!entry) return '';
    if (typeof entry === 'string') return norm(entry);

    if (blockType === 'education') {
      return [
        norm(entry.university || entry.institution || entry.college || entry.school),
        norm(entry.degree || entry.qualification),
        norm(entry.graduationYear || entry.endYear || entry.endDate)
      ].join('|');
    }
    if (blockType === 'workExperience') {
      return [
        norm(entry.company || entry.employer || entry.organization),
        norm(entry.title || entry.designation || entry.role),
        norm(entry.startDate)
      ].join('|');
    }
    if (blockType === 'certifications') {
      return [norm(entry.name || entry.title), norm(entry.issuer || entry.organization)].join('|');
    }
    if (blockType === 'languages') {
      return norm(entry.name || entry.language);
    }
    if (blockType === 'projects') {
      return norm(entry.name || entry.title);
    }
    return norm(JSON.stringify(entry));
  }

  /**
   * Build fingerprints for existing repeating blocks currently rendered in the DOM.
   */
  function extractExistingBlockFingerprints(fields, blockType) {
    const byBlock = new Map();
    for (const f of fields || []) {
      if (f.blockType !== blockType) continue;
      if (!byBlock.has(f.blockIndex)) byBlock.set(f.blockIndex, {});
      const rec = byBlock.get(f.blockIndex);
      const val = f.currentValue || '';
      if (!val) continue;
      const lbl = (f.label || '').toLowerCase();
      if (/university|college|institution/.test(lbl)) rec.university = val;
      else if (/degree|qualification/.test(lbl)) rec.degree = val;
      else if (/grad|passing|end\s*year/.test(lbl)) rec.graduationYear = val;
      else if (/company|employer|organization/.test(lbl)) rec.company = val;
      else if (/title|designation|role/.test(lbl)) rec.title = val;
      else if (/start\s*date/.test(lbl)) rec.startDate = val;
      else if (/language/.test(lbl)) rec.language = val;
      else if (/certif|name/.test(lbl)) rec.name = val;
      else if (/issuer/.test(lbl)) rec.issuer = val;
    }

    const fingerprints = new Set();
    for (const rec of byBlock.values()) {
      const fp = getEntryFingerprint(blockType, rec);
      if (fp && fp.replace(/\|/g, '').length > 0) {
        fingerprints.add(fp);
      }
    }
    return { count: byBlock.size, fingerprints };
  }

  /**
   * Determine which profile entries are missing from the page (never duplicates existing ones).
   */
  function findMissingEntries(fields, blockType, profileEntries) {
    if (!Array.isArray(profileEntries) || profileEntries.length === 0) {
      return { existingCount: 0, missing: [], skippedDuplicates: [] };
    }
    const existing = extractExistingBlockFingerprints(fields, blockType);
    const seen = new Set(existing.fingerprints);
    const missing = [];
    const skippedDuplicates = [];

    for (const entry of profileEntries) {
      const fp = getEntryFingerprint(blockType, entry);
      if (!fp || fp.replace(/\|/g, '').length === 0) continue;
      if (seen.has(fp)) {
        skippedDuplicates.push(entry);
      } else {
        seen.add(fp);
        missing.push(entry);
      }
    }

    return {
      existingCount: existing.count,
      missing,
      skippedDuplicates
    };
  }

  /**
   * Track filled signatures during a session to avoid double-filling or double-uploading resume.
   */
  function createRunGuard() {
    const filledSignatures = new Set();
    const uploadedResumes = new Set();
    return {
      hasFilled: (sig) => filledSignatures.has(sig),
      markFilled: (sig) => { if (sig) filledSignatures.add(sig); },
      hasUploadedResume: (key) => uploadedResumes.has(key),
      markUploadedResume: (key) => { if (key) uploadedResumes.add(key); },
      reset: () => { filledSignatures.clear(); uploadedResumes.clear(); }
    };
  }

  UJA.duplicateDetector = {
    getEntryFingerprint,
    extractExistingBlockFingerprints,
    findMissingEntries,
    createRunGuard
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.duplicateDetector;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
