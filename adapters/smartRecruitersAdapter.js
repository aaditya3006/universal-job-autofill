/**
 * smartRecruitersAdapter.js
 * Hostname detection for SmartRecruiters portals. Delegates to generic accessible-field engine
 * until verified against a sanitized live SmartRecruiters DOM snapshot.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});
  UJA.adapters = UJA.adapters || {};

  UJA.adapters.smartRecruitersAdapter = {
    platformName: 'SmartRecruiters',
    verificationStatus: 'not_yet_tested',
    notes: 'Detected by hostname pattern only; delegates to generic accessible-field engine (no unverified selectors).',
    detect(url) {
      if (url && /(^|\.)smartrecruiters\.com$/i.test(url.hostname)) {
        return { matched: true, reason: `Hostname matches SmartRecruiters pattern (${url.hostname}).` };
      }
      return { matched: false };
    },
    getAdapterMappings() {
      return null;
    }
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.adapters.smartRecruitersAdapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
