/**
 * taleoAdapter.js
 * Hostname detection for Taleo portals. Delegates to generic engine until verified live.
 */
(function (root) {
  'use strict';
  const UJA = (root.UJA = root.UJA || {});
  UJA.adapters = UJA.adapters || {};
  UJA.adapters.taleoAdapter = {
    platformName: 'Taleo',
    verificationStatus: 'not_yet_tested',
    notes: 'Detected by hostname pattern only; delegates to generic accessible-field engine (no unverified selectors).',
    detect(url) {
      if (url && /(^|\.)taleo\.net$/i.test(url.hostname)) {
        return { matched: true, reason: `Hostname matches Taleo pattern (${url.hostname}).` };
      }
      return { matched: false };
    },
    getAdapterMappings() { return null; }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = UJA.adapters.taleoAdapter;
})(typeof globalThis !== 'undefined' ? globalThis : this);
