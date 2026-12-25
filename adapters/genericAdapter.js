/**
 * genericAdapter.js
 * Accessible-field generic adapter used when no platform-specific verified adapter matches
 * or as the fallback engine for untested recruitment portals.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});
  UJA.adapters = UJA.adapters || {};

  UJA.adapters.genericAdapter = {
    platformName: 'Generic HTML Form',
    verificationStatus: 'verified_mock',
    notes: 'Uses accessible labels, aria-label, aria-labelledby, autocomplete, input types, placeholders, and section headings.',
    detect() {
      return { matched: true, reason: 'Default generic accessible-field engine.' };
    },
    getAdapterMappings() {
      return null; // Defers to core semantic matcher
    }
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.adapters.genericAdapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
