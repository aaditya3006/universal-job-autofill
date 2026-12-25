/**
 * workdayAdapter.js
 * Hostname detection for Workday portals. Delegates field matching to generic accessible-field engine
 * until verified against a sanitized live Workday DOM snapshot.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});
  UJA.adapters = UJA.adapters || {};

  UJA.adapters.workdayAdapter = {
    platformName: 'Workday',
    verificationStatus: 'not_yet_tested',
    notes: 'Detected by hostname pattern only; delegates to generic accessible-field engine (no unverified selectors).',
    detect(url) {
      if (url && /(^|\.)myworkdayjobs\.com$|(^|\.)workday\.com$/i.test(url.hostname)) {
        return { matched: true, reason: `Hostname matches Workday pattern (${url.hostname}).` };
      }
      return { matched: false };
    },
    getAdapterMappings() {
      return null;
    }
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.adapters.workdayAdapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
