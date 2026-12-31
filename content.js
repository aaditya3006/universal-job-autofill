/**
 * content.js
 * On-demand content script injected only after the user clicks the extension action.
 * Never submits forms, never clicks Next/Continue/Apply/Submit, never touches consent/declarations.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});
  const CONTENT_VERSION = '3.5.0';
  if (UJA.__contentVersion === CONTENT_VERSION) return;
  if (UJA.__messageListener && chrome && chrome.runtime && chrome.runtime.onMessage) {
    try { chrome.runtime.onMessage.removeListener(UJA.__messageListener); } catch (_) { }
  }
  UJA.__contentVersion = CONTENT_VERSION;

  const runGuard = UJA.duplicateDetector.createRunGuard();
  let lastScan = null;
  let lastReport = null;
  let fillInProgress = false;
  let lastFillError = '';

  function serializeMatch(match) {
    const f = match.field || {};
    return {
      uid: f.uid || '',
      label: f.label || '',
      controlType: f.controlType || '',
      section: f.section || '',
      blockType: f.blockType || '',
      blockIndex: f.blockIndex || 0,
      required: !!f.required,
      hasValue: !!f.hasValue,
      currentValue: f.currentValue || '',
      maxChars: f.maxChars || 0,
      maxWords: f.maxWords || 0,
      status: match.status || 'not_found',
      action: match.action || 'skip',
      confidence: match.confidence || 0,
      key: match.key || '',
      valuePath: match.valuePath || '',
      proposedValue: match.proposedValue || '',
      reason: match.reason || ''
    };
  }

  async function scanPage(profile) {
    const platformInfo = UJA.formScanner.detectPlatform(window.location.href, document);
    const fields = UJA.fieldDetector.detectFields(document);
    const section = UJA.fieldDetector.detectCurrentSection(document);
    const adapterMappings = platformInfo.adapter && typeof platformInfo.adapter.getAdapterMappings === 'function'
      ? platformInfo.adapter.getAdapterMappings()
      : null;

    const matches = profile ? UJA.fieldMatcher.matchAllFields(fields, profile, adapterMappings) : [];

    // Collect candidates that need Gemini semantic matching (paraphrased labels or options)
    // Returned to popup.js which calls background.js directly (avoids content->SW message dropouts)
    const geminiCandidates = [];
    if (profile) {
      for (const m of matches) {
        const f = m.field || {};
        if (!f.uid || f.controlType === 'file' || f.controlType === 'password') continue;
        if (m.status === 'manual' || m.action === 'manual' || m.action === 'ai_draft') continue;
        if (/^field\s*\d+$/i.test(String(f.label || '').trim())) continue;
        if (/captcha|below\s+image\s+text/i.test(String(f.label || ''))) continue;
        if (m.key === 'review' && /previously|prior|referral|how\s+did\s+you\s+hear|payroll|former\s+employee/i.test(f.label || '')) continue;

        const optionTexts = Array.isArray(f.options)
          ? f.options
            .filter((o) => !o.disabled && String(o.text || o.label || '').trim() !== '' && (f.controlType !== 'select' || o.value !== ''))
            .map((o) => String(o.text || o.label).trim())
          : [];

        const isUnmatched = m.status === 'not_found' || (m.status === 'needs_decision' && !m.proposedValue);
        const hasUnmatchedOption = (f.controlType === 'select' || f.controlType === 'radio') &&
          optionTexts.length > 0 &&
          m.proposedValue &&
          !UJA.fieldFiller.findBestOption(f.options, m.proposedValue);

        if (isUnmatched || hasUnmatchedOption) {
          geminiCandidates.push({
            uid: f.uid,
            label: f.label,
            controlType: f.controlType,
            section: f.section || '',
            options: optionTexts
          });
        }
      }
    }

    // Check duplicate status for repeating blocks
    const duplicateSummary = {};
    if (profile && profile.candidateProfile) {
      for (const bt of ['education', 'workExperience', 'certifications', 'languages']) {
        const entries = profile.candidateProfile[bt];
        if (Array.isArray(entries) && entries.length > 0) {
          duplicateSummary[bt] = UJA.duplicateDetector.findMissingEntries(fields, bt, entries);
        }
      }
    }

    const pageHeading = (document.querySelector('h1, h2') && document.querySelector('h1, h2').textContent || '').trim();
    lastScan = {
      url: window.location.href,
      website: window.location.hostname || 'local-page',
      platform: platformInfo.platformName,
      platformKey: platformInfo.adapterKey,
      platformStatus: platformInfo.verificationStatus,
      detectionReason: platformInfo.detectionReason,
      section,
      jobTitle: section || pageHeading || document.title || '',
      companyName: (profile && profile.applicationContext && profile.applicationContext.companyName) || '',
      fields,
      matches,
      duplicateSummary
    };

    const stats = {
      detected: fields.length,
      matched: matches.filter((m) => m.status === 'ready' && m.action !== 'skip').length,
      needsReview: matches.filter((m) => m.status === 'needs_decision').length,
      manual: matches.filter((m) => m.status === 'manual').length,
      aiQuestions: matches.filter((m) => m.action === 'ai_draft').length,
      newValues: matches.filter((m) => {
        const f = m.field || {};
        if (!f.element || f.controlType === 'file' || f.controlType === 'password') return false;
        if (m.status === 'manual' || m.action === 'manual') return false;
        const liveVal = UJA.fieldDetector.readControlValue(f.element, f.controlType);
        if (!liveVal || !String(liveVal).trim()) return false;
        const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
        const isMissingOrUnmatched =
          m.status === 'not_found' ||
          (m.status === 'needs_decision' && !m.proposedValue) ||
          (m.action === 'review' && !m.proposedValue);
        const isChanged = Boolean(m.proposedValue) && norm(m.proposedValue) !== norm(liveVal);
        return isMissingOrUnmatched || isChanged;
      }).length
    };

    return {
      ok: true,
      website: lastScan.website,
      platform: lastScan.platform,
      platformStatus: lastScan.platformStatus,
      detectionReason: lastScan.detectionReason,
      section: lastScan.section,
      stats,
      jobTitle: lastScan.jobTitle,
      companyName: lastScan.companyName,
      geminiCandidates,
      preview: matches.map(serializeMatch),
      duplicateSummary: Object.fromEntries(
        Object.entries(duplicateSummary).map(([k, v]) => [k, {
          existingCount: v.existingCount,
          missingCount: v.missing.length,
          skippedDuplicates: v.skippedDuplicates.length
        }])
      )
    };
  }

  async function fillCurrentPage({ profile, overwrite = false, resumeAsset = null, aiDrafts = {} }) {
    if (!lastScan || !Array.isArray(lastScan.matches) || lastScan.matches.length === 0) {
      await scanPage(profile);
    }

    const runFillPass = async (matchesList, allowDrafts) => {
      const results = [];
      for (const match of matchesList) {
        try {
          const uid = match.field && match.field.uid;
          const draftedText = uid && allowDrafts && typeof allowDrafts[uid] === 'string' ? allowDrafts[uid].trim() : '';
          const fillOpts = draftedText && match.action === 'ai_draft'
            ? { overwrite, approved: true, overrideValue: draftedText, resumeAsset, runGuard, useCursor: true }
            : { overwrite, resumeAsset, runGuard, useCursor: true };

          const res = await UJA.fieldFiller.fillFieldAsync(match, fillOpts);
          results.push(res);
        } catch (err) {
          results.push({
            match,
            outcome: 'failed_verification',
            message: `Unexpected error: ${err.message}`
          });
        }
      }
      return results;
    };

    // Pass 1
    let fillResults = await runFillPass(lastScan.matches, aiDrafts);
    let verifiedItems = await UJA.fieldVerifier.verifyAll(fillResults, { settleMs: 120 });

    // Auto-retry pass for any fields that failed verification or were re-rendered by React/Zoho/Angular
    const failedIndices = [];
    for (let i = 0; i < verifiedItems.length; i++) {
      if (verifiedItems[i].status === 'failed_verification') {
        failedIndices.push(i);
      }
    }
    if (failedIndices.length > 0) {
      await new Promise((r) => setTimeout(r, 250));
      // Refresh live DOM references while preserving Gemini matches/drafts
      const freshFields = UJA.fieldDetector.detectFields(document);
      for (const idx of failedIndices) {
        const prevItem = verifiedItems[idx];
        const prevMatch = fillResults[idx] && fillResults[idx].match;
        if (!prevMatch) continue;
        const freshField = freshFields.find((ff) =>
          (prevMatch.field && ff.signature === prevMatch.field.signature) ||
          (prevItem.label && ff.label === prevItem.label && ff.controlType === prevItem.controlType)
        );
        if (freshField) prevMatch.field = freshField;
        const retryRes = await runFillPass([prevMatch], aiDrafts);
        const retryVerified = await UJA.fieldVerifier.verifyAll(retryRes, { settleMs: 90 });
        if (retryVerified[0]) {
          verifiedItems[idx] = retryVerified[0];
        }
      }
    }

    if (UJA.cursorAgent && typeof UJA.cursorAgent.finish === 'function') {
      UJA.cursorAgent.finish(document, 650);
    }

    lastReport = UJA.reportManager.buildReport(verifiedItems, {
      website: lastScan.website,
      platform: lastScan.platform,
      platformStatus: lastScan.platformStatus,
      section: lastScan.section
    });

    return { ok: true, report: lastReport };
  }

  async function insertApprovedAnswer({ uid, text }) {
    if (!lastScan || !lastScan.matches) {
      return { ok: false, error: 'Please scan the page first.' };
    }
    const match = lastScan.matches.find((m) => m.field && m.field.uid === uid);
    if (!match) {
      return { ok: false, error: 'Target field no longer found on the page.' };
    }
    const fillRes = await UJA.fieldFiller.fillFieldAsync(match, {
      overwrite: true,
      approved: true,
      overrideValue: text,
      runGuard
    });
    const verified = await UJA.fieldVerifier.verifyAll([fillRes], { settleMs: 40 });
    const item = verified[0];
    return { ok: item.status === 'filled_after_approval', item };
  }

  /**
   * Capture live values filled by the user on the current page that are missing,
   * unmatched, or different from the imported profile JSON so the user can save them.
   * Never captures manual/sensitive fields (consent, signatures, DOB, IDs, demographics, files).
   */
  async function captureFilledNewValues(profile) {
    await scanPage(profile);
    const captured = [];

    for (const match of lastScan.matches) {
      const f = match.field || {};
      if (!f.element || f.controlType === 'file' || f.controlType === 'password') continue;
      if (match.status === 'manual' || match.action === 'manual') continue;

      const liveVal = UJA.fieldDetector.readControlValue(f.element, f.controlType);
      if (!liveVal || !String(liveVal).trim()) continue;

      const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
      const isMissingOrUnmatched =
        match.status === 'not_found' ||
        (match.status === 'needs_decision' && !match.proposedValue) ||
        (match.action === 'review' && !match.proposedValue);
      const isChangedFromProfile =
        Boolean(match.proposedValue) && norm(match.proposedValue) !== norm(liveVal);

      if (!isMissingOrUnmatched && !isChangedFromProfile) continue;

      const safeKey = (match.key && match.key !== 'review' && match.key !== 'openEnded' && match.key !== 'manual')
        ? match.key
        : UJA.profileManager.makeSafeKey(f.label);

      const suggestedPath = (match.valuePath && !match.valuePath.startsWith('computed.') && !match.valuePath.startsWith('local.'))
        ? match.valuePath
        : `candidateProfile.customFields.${safeKey}`;

      const isEphemeral = UJA.fieldDetector.isEphemeralId;
      const cleanAliases = [f.label, f.name, f.id].filter(
        (a) => a && String(a).trim().length >= 2 && !isEphemeral(a)
      );

      captured.push({
        uid: f.uid,
        label: f.label,
        controlType: f.controlType,
        currentValue: String(liveVal).trim(),
        key: safeKey,
        aliases: Array.from(new Set(cleanAliases)),
        suggestedPath,
        isNew: match.status === 'not_found',
        isMissing: isMissingOrUnmatched && match.status !== 'not_found',
        isDifferent: isChangedFromProfile
      });
    }

    return { ok: true, captured };
  }

  const messageListener = (message, sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'UJA_SCAN') {
      scanPage(message.profile)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (message.type === 'UJA_FILL') {
      fillInProgress = true;
      lastFillError = '';
      lastReport = null;
      fillCurrentPage({
        profile: message.profile,
        overwrite: !!message.overwrite,
        resumeAsset: message.resumeAsset || null,
        aiDrafts: message.aiDrafts || {}
      })
        .catch((err) => { lastFillError = err.message || 'Fill failed.'; })
        .finally(() => { fillInProgress = false; });
      sendResponse({ ok: true, started: true });
      return true;
    }

    if (message.type === 'UJA_INSERT_APPROVED') {
      insertApprovedAnswer({ uid: message.uid, text: message.text })
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (message.type === 'UJA_CAPTURE_FILLED') {
      captureFilledNewValues(message.profile)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (message.type === 'UJA_APPLY_GEMINI_MATCHES') {
      if (!lastScan || !Array.isArray(lastScan.matches)) {
        sendResponse({ ok: false, error: 'Please scan the page first.' });
        return true;
      }
      const incoming = Array.isArray(message.matches) ? message.matches : [];
      const byUid = new Map(incoming.map((g) => [g.uid, g]));
      let applied = 0;
      for (const m of lastScan.matches) {
        const g = m.field && byUid.get(m.field.uid);
        if (!g) continue;
        m.status = 'ready';
        m.action = 'fill';
        m.key = g.key || m.key || 'geminiSemantic';
        m.proposedValue = g.value;
        m.confidence = g.confidence;
        m.reason = `Gemini semantic match: ${g.reason}`;
        m.source = 'gemini_semantic';
        applied++;
      }
      const stats = {
        detected: lastScan.fields.length,
        matched: lastScan.matches.filter((m) => m.status === 'ready' && m.action !== 'skip').length,
        needsReview: lastScan.matches.filter((m) => m.status === 'needs_decision').length,
        manual: lastScan.matches.filter((m) => m.status === 'manual').length,
        aiQuestions: lastScan.matches.filter((m) => m.action === 'ai_draft').length
      };
      sendResponse({ ok: true, applied, stats, preview: lastScan.matches.map(serializeMatch) });
      return true;
    }

    if (message.type === 'UJA_SCORE_JOB') {
      try {
        const text = UJA.jobScorer.extractPageText(document);
        const score = UJA.jobScorer.scoreJobMatch(text, message.profile, {
          title: document.title || '',
          hostname: window.location.hostname || ''
        });
        sendResponse({ ok: true, score });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
      return true;
    }

    if (message.type === 'UJA_GET_LAST_REPORT') {
      sendResponse({ ok: true, inProgress: fillInProgress, error: lastFillError, report: lastReport });
      return true;
    }

    return false;
  };

  UJA.__messageListener = messageListener;
  chrome.runtime.onMessage.addListener(messageListener);
})(typeof globalThis !== 'undefined' ? globalThis : this);
