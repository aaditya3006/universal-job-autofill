/**
 * successFactorsAdapter.js
 * Hostname detection for SAP SuccessFactors portals. Delegates to generic engine until verified live.
 */
(function (root) {
  'use strict';
  const UJA = (root.UJA = root.UJA || {});
  UJA.adapters = UJA.adapters || {};
  UJA.adapters.successFactorsAdapter = {
    platformName: 'SAP SuccessFactors',
    verificationStatus: 'not_yet_tested',
    notes: 'Detected by hostname pattern only; delegates to generic accessible-field engine (no unverified selectors).',
    detect(url) {
      if (url && /(^|\.)successfactors\.com$|(^|\.)successfactors\.eu$/i.test(url.hostname)) {
        return { matched: true, reason: `Hostname matches SAP SuccessFactors pattern (${url.hostname}).` };
      }
      return { matched: false };
    },
    getAdapterMappings() { return null; }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = UJA.adapters.successFactorsAdapter;
})(typeof globalThis !== 'undefined' ? globalThis : this);
