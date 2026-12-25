/**
 * greenhouseAdapter.js
 * Hostname detection for Greenhouse portals. Delegates to generic accessible-field engine
 * until verified against a sanitized live Greenhouse DOM snapshot.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});
  UJA.adapters = UJA.adapters || {};

  UJA.adapters.greenhouseAdapter = {
    platformName: 'Greenhouse',
    verificationStatus: 'not_yet_tested',
    notes: 'Detected by hostname pattern only; delegates to generic accessible-field engine (no unverified selectors).',
    detect(url) {
      if (url && /(^|\.)greenhouse\.io$/i.test(url.hostname)) {
        return { matched: true, reason: `Hostname matches Greenhouse pattern (${url.hostname}).` };
      }
      return { matched: false };
    },
    getAdapterMappings() {
      return null;
    }
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.adapters.greenhouseAdapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
