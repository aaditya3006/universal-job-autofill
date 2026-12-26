/**
 * reportManager.js
 * Aggregates verified field statuses into a structured completion report.
 * Calculates completion percentage strictly from actually VERIFIED filled fields, not merely attempted ones.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});

  const STATUS_LABELS = {
    filled_verified: 'Filled and verified',
    already_had_value: 'Already had a value',
    filled_after_approval: 'Filled after approval',
    needs_decision: 'Needs my decision',
    not_found: 'Not found',
    failed_verification: 'Failed verification',
    unsupported: 'Unsupported field',
    manual: 'Manual action required'
  };

  /**
   * Build the completion report from verified items.
   */
  function buildReport(items, meta = {}) {
    const counts = {
      filled_verified: 0,
      already_had_value: 0,
      filled_after_approval: 0,
      needs_decision: 0,
      not_found: 0,
      failed_verification: 0,
      unsupported: 0,
      manual: 0
    };

    const normalizedItems = (items || []).map((item) => {
      const status = Object.prototype.hasOwnProperty.call(counts, item.status) ? item.status : 'unsupported';
      counts[status]++;
      return {
        ...item,
        status,
        statusLabel: STATUS_LABELS[status]
      };
    });

    const verifiedFilled = counts.filled_verified + counts.filled_after_approval;
    const filledTotal = verifiedFilled + counts.already_had_value;
    const totalFields = normalizedItems.length;
    const remainingStatuses = new Set(['needs_decision', 'not_found', 'failed_verification', 'unsupported', 'manual']);
    const remainingItems = normalizedItems.filter((it) => remainingStatuses.has(it.status));
    const remainingCount = remainingItems.length;
    // Actionable denominator excludes manual-only and unsupported fields, and counts verified + already-filled + unresolved
    const actionableTotal = verifiedFilled + counts.already_had_value + counts.needs_decision + counts.not_found + counts.failed_verification;
    const completionPercent = actionableTotal > 0
      ? Math.round(((verifiedFilled + counts.already_had_value) / actionableTotal) * 100)
      : 0;
    const verifiedOnlyPercent = totalFields > 0
      ? Math.round((verifiedFilled / totalFields) * 100)
      : 0;

    return {
      timestamp: new Date().toISOString(),
      website: meta.website || '',
      platform: meta.platform || 'Generic HTML Form',
      platformStatus: meta.platformStatus || 'not_yet_tested',
      section: meta.section || 'Application Form',
      totalFields,
      actionableTotal,
      verifiedFilled,
      filledTotal,
      remainingCount,
      remainingItems,
      completionPercent,
      verifiedOnlyPercent,
      counts,
      items: normalizedItems,
      manualNotice: counts.manual > 0
        ? `${counts.manual} manual item(s) (e.g., consent, declarations, signatures, demographics) were intentionally left untouched.`
        : '',
      duplicateSummary: meta.duplicateSummary || null,
      aiNote: meta.aiNote || ''
    };
  }

  UJA.reportManager = {
    STATUS_LABELS,
    buildReport
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.reportManager;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
