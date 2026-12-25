/**
 * oracleAdapter.js
 * Hostname detection for Oracle Recruiting Cloud portals. Delegates to generic engine until verified live.
 */
(function (root) {
  'use strict';
  const UJA = (root.UJA = root.UJA || {});
  UJA.adapters = UJA.adapters || {};
  UJA.adapters.oracleAdapter = {
    platformName: 'Oracle Recruiting Cloud',
    verificationStatus: 'not_yet_tested',
    notes: 'Detected by hostname pattern only; delegates to generic accessible-field engine (no unverified selectors).',
    detect(url) {
      if (url && /(^|\.)oraclecloud\.com$/i.test(url.hostname) && /candidateexperience|hcmui|recruiting/i.test(url.pathname || '')) {
        return { matched: true, reason: `URL matches Oracle Recruiting Cloud pattern (${url.hostname}).` };
      }
      return { matched: false };
    },
    getAdapterMappings() { return null; }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = UJA.adapters.oracleAdapter;
})(typeof globalThis !== 'undefined' ? globalThis : this);
