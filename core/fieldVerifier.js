/**
 * fieldVerifier.js
 * Re-reads every attempted control after filling (including after async framework re-renders)
 * and confirms whether the live value actually matches the expected value.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});
  const fd = UJA.fieldDetector || (typeof require === 'function' ? require('./fieldDetector') : null);

  function norm(val) {
    return String(val || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  /**
   * Verify a single fill attempt result.
   * Returns a normalized report item with one of the 8 official statuses:
   *  - filled_verified
   *  - already_had_value
   *  - filled_after_approval
   *  - needs_decision
   *  - not_found
   *  - failed_verification
   *  - unsupported
   *  - manual
   */
  function verifyFillResult(fillResult) {
    const { match, outcome, expectedValue, actualValue, message } = fillResult;
    const field = match.field || {};
    const base = {
      uid: field.uid || '',
      label: field.label || '',
      section: field.section || '',
      controlType: field.controlType || '',
      key: match.key || '',
      valuePath: match.valuePath || '',
      confidence: match.confidence || 0,
      expectedValue: expectedValue !== undefined ? String(expectedValue) : String(match.proposedValue || ''),
      actualValue: actualValue !== undefined ? String(actualValue) : '',
      reason: message || match.reason || ''
    };

    // Pass through non-attempted statuses
    if (outcome !== 'attempted' && outcome !== 'filled_after_approval') {
      return { ...base, status: outcome };
    }

    const el = field.element;
    if (!el || !el.isConnected) {
      return {
        ...base,
        status: 'failed_verification',
        actualValue: '',
        reason: 'Element was detached or replaced during verification (possible framework re-render).'
      };
    }

    const live = fd.readControlValue(el, field.controlType);
    base.actualValue = live;

    const exp = norm(base.expectedValue);
    const act = norm(live);

    if (field.controlType === 'file') {
      if (act && (act === exp || act.includes(exp))) {
        return {
          ...base,
          status: outcome === 'filled_after_approval' ? 'filled_after_approval' : 'filled_verified',
          reason: `Verified attached file: "${live}".`
        };
      }
      return {
        ...base,
        status: 'failed_verification',
        reason: 'File input did not retain the attached resume.'
      };
    }

    if (field.controlType === 'checkbox') {
      if (act === exp) {
        return {
          ...base,
          status: outcome === 'filled_after_approval' ? 'filled_after_approval' : 'filled_verified',
          reason: 'Verified checkbox state.'
        };
      }
      return { ...base, status: 'failed_verification', reason: 'Checkbox state did not persist.' };
    }

    // Strict or normalized match check
    const matched = act === exp || (exp.length > 0 && act.length > 0 && (act.includes(exp) || exp.includes(act)));
    if (matched) {
      return {
        ...base,
        status: outcome === 'filled_after_approval' ? 'filled_after_approval' : 'filled_verified',
        reason: base.reason || 'Filled and verified.'
      };
    }

    return {
      ...base,
      status: 'failed_verification',
      reason: `Expected "${base.expectedValue}", but found "${live || '(empty)'}".`
    };
  }

  /**
   * Wait briefly (via microtask/timer) so React/Angular/Vue can re-render before verifying.
   */
  function waitForRender(ms = 40) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Verify all fill results after optional render settle delay.
   */
  async function verifyAll(fillResults, options = {}) {
    const { settleMs = 40 } = options;
    if (settleMs > 0) await waitForRender(settleMs);
    return (fillResults || []).map((r) => verifyFillResult(r));
  }

  UJA.fieldVerifier = {
    verifyFillResult,
    verifyAll,
    waitForRender
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.fieldVerifier;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
