/**
 * customPortalAdapter.js
 * Detects common additional ATS hostnames (iCIMS, Ashby, Zoho Recruit, LinkedIn Easy Apply)
 * and custom company career portals. Delegates to generic accessible-field engine until verified live.
 */
(function (root) {
  'use strict';
  const UJA = (root.UJA = root.UJA || {});
  UJA.adapters = UJA.adapters || {};
  UJA.adapters.customPortalAdapter = {
    platformName: 'Custom Career Portal',
    verificationStatus: 'not_yet_tested',
    notes: 'Detected by URL pattern; delegates to generic accessible-field engine (no unverified selectors).',
    detect(url) {
      if (!url) return { matched: false };
      const host = url.hostname || '';
      const path = url.pathname || '';
      if (/(^|\.)icims\.com$/i.test(host)) return { matched: true, reason: `Hostname matches iCIMS (${host}).` };
      if (/(^|\.)ashbyhq\.com$/i.test(host)) return { matched: true, reason: `Hostname matches Ashby (${host}).` };
      if (/(^|\.)zohorecruit\.(com|in|eu)$/i.test(host)) return { matched: true, reason: `Hostname matches Zoho Recruit (${host}).` };
      if (/(^|\.)linkedin\.com$/i.test(host) && /\/jobs\//i.test(path)) {
        return { matched: true, reason: 'LinkedIn Jobs page (generic fallback; manual review required).' };
      }
      if (/^\/?(careers|jobs|apply|recruitment)/i.test(path) || /(careers|jobs)\./i.test(host)) {
        return { matched: true, reason: `Career portal URL pattern (${host}${path}).` };
      }
      return { matched: false };
    },
    getAdapterMappings() { return null; }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = UJA.adapters.customPortalAdapter;
})(typeof globalThis !== 'undefined' ? globalThis : this);
