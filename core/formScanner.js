/**
 * formScanner.js
 * Detects the recruitment platform using hostname patterns + verified DOM structure signals,
 * selects the appropriate adapter (falling back safely to genericAdapter),
 * and optionally observes dynamic DOM updates with bounded timeouts.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});

  function getAdapters() {
    return UJA.adapters || {};
  }

  /**
   * Detect the platform for the current URL + document.
   * Never guesses based on company logo or branding alone.
   */
  function detectPlatform(urlStr, doc) {
    const adapters = getAdapters();
    const order = [
      'workdayAdapter',
      'greenhouseAdapter',
      'leverAdapter',
      'smartRecruitersAdapter',
      'successFactorsAdapter',
      'oracleAdapter',
      'taleoAdapter',
      'customPortalAdapter',
      'genericAdapter'
    ];

    let parsedUrl = null;
    try {
      parsedUrl = new URL(urlStr || 'about:blank');
    } catch (_) {
      parsedUrl = null;
    }

    for (const key of order) {
      const adapter = adapters[key];
      if (!adapter || typeof adapter.detect !== 'function') continue;
      if (key === 'genericAdapter') continue;
      const hit = adapter.detect(parsedUrl, doc);
      if (hit && hit.matched) {
        return {
          adapterKey: key,
          platformName: adapter.platformName || key,
          verificationStatus: adapter.verificationStatus || 'not_yet_tested',
          detectionReason: hit.reason || 'Hostname/URL pattern match',
          adapter
        };
      }
    }

    const generic = adapters.genericAdapter || {
      platformName: 'Generic HTML Form',
      verificationStatus: 'verified_mock',
      getAdapterMappings: () => null
    };

    return {
      adapterKey: 'genericAdapter',
      platformName: generic.platformName || 'Generic HTML Form',
      verificationStatus: generic.verificationStatus || 'verified_mock',
      detectionReason: 'No platform-specific signature detected; using generic accessible-field engine.',
      adapter: generic
    };
  }

  /**
   * Wait for dynamically rendered form elements using MutationObserver with a hard timeout.
   */
  function waitForDynamicFields(rootEl, timeoutMs = 1500) {
    return new Promise((resolve) => {
      if (typeof MutationObserver === 'undefined' || !rootEl) {
        resolve(false);
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          observer.disconnect();
          resolve(false);
        }
      }, timeoutMs);

      const observer = new MutationObserver(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          observer.disconnect();
          resolve(true);
        }
      });

      observer.observe(rootEl, { childList: true, subtree: true });
    });
  }

  UJA.formScanner = {
    detectPlatform,
    waitForDynamicFields
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.formScanner;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
