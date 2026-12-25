/**
 * leverAdapter.js
 * Hostname detection for Lever portals. Delegates to generic accessible-field engine
 * until verified against a sanitized live Lever DOM snapshot.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});
  UJA.adapters = UJA.adapters || {};

  UJA.adapters.leverAdapter = {
    platformName: 'Lever',
    verificationStatus: 'not_yet_tested',
    notes: 'Detected by hostname pattern only; delegates to generic accessible-field engine (no unverified selectors).',
    detect(url) {
      if (url && /(^|\.)lever\.co$/i.test(url.hostname)) {
        return { matched: true, reason: `Hostname matches Lever pattern (${url.hostname}).` };
      }
      return { matched: false };
    },
    getAdapterMappings() {
      return null;
    }
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.adapters.leverAdapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
