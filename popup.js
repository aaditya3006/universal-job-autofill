'use strict';

let currentTab = null;
let loadedProfile = null;
let resumeAsset = null;
let lastScanResult = null;
let lastReport = null;
let lastJobScore = null;

const el = (id) => document.getElementById(id);

function showMessage(text, kind = '') {
  const box = el('messageBox');
  box.textContent = text;
  box.className = `message ${kind}`.trim();
  box.classList.remove('hidden');
}

function setBadge(target, text, kind = 'neutral', dotId = '') {
  target.textContent = text;
  if (dotId) {
    const dot = el(dotId);
    if (dot) dot.className = `dot dot-${kind}`;
  }
}

function statusBadgeKind(status) {
  if (status === 'filled_verified' || status === 'filled_after_approval' || status === 'ready') return 'ok';
  if (status === 'needs_decision' || status === 'already_had_value' || status === 'manual') return 'warn';
  if (status === 'failed_verification') return 'err';
  return 'neutral';
}

function statusLabel(status) {
  const map = {
    filled_verified: 'Filled and verified',
    already_had_value: 'Already had a value',
    filled_after_approval: 'Filled after approval',
    needs_decision: 'Needs my decision',
    not_found: 'Not found',
    failed_verification: 'Failed verification',
    unsupported: 'Unsupported field',
    manual: 'Manual action required',
    ready: 'Ready'
  };
  return map[status] || status;
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs && tabs[0] ? tabs[0] : null;
}

async function ensureInjected(tabId) {
  const res = await chrome.runtime.sendMessage({ type: 'UJA_INJECT', tabId });
  if (!res || !res.ok) {
    throw new Error((res && res.error) || 'Could not inject content script on this page.');
  }
}

async function init() {
  currentTab = await getActiveTab();
  if (currentTab && currentTab.url) {
    try {
      const u = new URL(currentTab.url);
      el('websiteLabel').textContent = u.hostname || u.protocol;
    } catch (_) {
      el('websiteLabel').textContent = 'Active tab';
    }
  }

  const stored = await chrome.storage.local.get(['universalProfile', 'resumeAsset', 'preferences']);
  loadedProfile = stored.universalProfile || null;
  resumeAsset = stored.resumeAsset || null;

  if (stored.preferences && typeof stored.preferences.overwriteDefault === 'boolean') {
    el('overwriteToggle').checked = stored.preferences.overwriteDefault;
  }

  if (loadedProfile) {
    const summary = UJA.profileManager.summarizeProfile(loadedProfile);
    setBadge(el('profileBadge'), summary.loaded ? 'Connected' : 'Invalid', summary.loaded ? 'ok' : 'err', 'profileDot');
  } else {
    setBadge(el('profileBadge'), 'Not imported', 'warn', 'profileDot');
  }

  try {
    const gemStatus = await chrome.runtime.sendMessage({ type: 'UJA_CHECK_GEMINI_STATUS' });
    if (gemStatus && gemStatus.configured) {
      setBadge(el('geminiBadge'), 'Configured', 'ok', 'geminiDot');
    } else {
      setBadge(el('geminiBadge'), 'Optional / Off', 'neutral', 'geminiDot');
    }
  } catch (_) {
    setBadge(el('geminiBadge'), 'Unavailable', 'neutral', 'geminiDot');
  }

  // Automatically compute Selection Chance % in nav bar & toolbar icon on any website
  if (loadedProfile && currentTab && currentTab.id) {
    refreshJobScore();
  }
}

async function refreshJobScore() {
  if (!loadedProfile || !currentTab || !currentTab.id) return;
  const pill = el('chancePill');
  if (pill) {
    pill.textContent = '...';
    pill.className = 'chance-pill chance-neutral';
    pill.classList.remove('hidden');
  }
  try {
    // Extract page text directly via scripting API (works on Workday & any tab, zero content-script version drift)
    const results = await chrome.scripting.executeScript({
      target: { tabId: currentTab.id },
      func: () => ({
        text: (document.body && (document.body.innerText || document.body.textContent)) || '',
        title: document.title || '',
        hostname: window.location.hostname || '',
        pathname: window.location.pathname || ''
      })
    });
    const pageInfo = results && results[0] && results[0].result ? results[0].result : null;
    if (!pageInfo || !pageInfo.text) {
      if (pill) pill.classList.add('hidden');
      chrome.runtime.sendMessage({ type: 'UJA_CLEAR_BADGE', tabId: currentTab.id }).catch(() => {});
      return;
    }

    lastJobScore = UJA.jobScorer.scoreJobMatch(pageInfo.text, loadedProfile, {
      title: pageInfo.title,
      hostname: pageInfo.hostname,
      pathname: pageInfo.pathname
    });

    if (!lastJobScore.isJobPage) {
      if (pill) pill.classList.add('hidden');
      chrome.runtime.sendMessage({ type: 'UJA_CLEAR_BADGE', tabId: currentTab.id }).catch(() => {});
      return;
    }
    const pct = lastJobScore.chancePercent;
    if (pill) {
      pill.textContent = `${pct}% Match`;
      pill.className = `chance-pill ${pct >= 70 ? 'chance-high' : pct >= 45 ? 'chance-mid' : 'chance-low'}`;
      pill.title = `${lastJobScore.label} · Skills ${lastJobScore.matchedSkills.length}/${lastJobScore.totalSkills} · Profile ${lastJobScore.profileMatchedCount}/${lastJobScore.profileTotalCount} (click for details)`;
      pill.classList.remove('hidden');
    }

    chrome.runtime.sendMessage({
      type: 'UJA_SET_BADGE',
      tabId: currentTab.id,
      percent: pct
    }).catch(() => {});
  } catch (err) {
    if (pill) {
      pill.textContent = 'N/A';
      pill.title = `Cannot score this page: ${err.message}`;
    }
  }
}

function renderJobScore() {
  if (!lastJobScore) return;
  const s = lastJobScore;
  const panel = el('panelArea');
  panel.innerHTML = '';

  const title = document.createElement('h2');
  title.textContent = `Selection Chance: ${s.chancePercent}% — ${s.label}`;
  panel.appendChild(title);

  const bar = document.createElement('div');
  bar.className = 'progress-bar';
  const fill = document.createElement('div');
  fill.className = 'progress-fill';
  fill.style.width = `${s.chancePercent}%`;
  fill.style.background = s.chancePercent >= 70 ? '#16a34a' : s.chancePercent >= 45 ? '#ea580c' : '#dc2626';
  bar.appendChild(fill);
  panel.appendChild(bar);

  const meta = document.createElement('div');
  meta.className = 'item-meta';
  meta.style.marginBottom = '8px';
  meta.textContent = `Skills: ${s.matchedSkills.length}/${s.totalSkills} (${s.skillPercent}%) · Profile: ${s.profileMatchedCount}/${s.profileTotalCount} (${s.profilePercent}%)`;
  panel.appendChild(meta);

  // Skills breakdown
  const skillsRow = document.createElement('div');
  skillsRow.className = 'item-row';
  const st = document.createElement('div');
  st.className = 'item-top';
  st.innerHTML = `<span class="item-title">Skills Matched</span><span class="badge badge-${s.matchedSkills.length > 0 ? 'ok' : 'neutral'}">${s.matchedSkills.length} / ${s.totalSkills}</span>`;
  skillsRow.appendChild(st);

  if (s.matchedSkills.length > 0) {
    const wrap = document.createElement('div');
    wrap.className = 'chip-wrap';
    for (const sk of s.matchedSkills.slice(0, 24)) {
      const chip = document.createElement('span');
      chip.className = 'chip chip-ok';
      chip.textContent = sk;
      wrap.appendChild(chip);
    }
    skillsRow.appendChild(wrap);
  }
  if (s.missingSkills.length > 0) {
    const missLabel = document.createElement('div');
    missLabel.className = 'item-meta';
    missLabel.style.marginTop = '5px';
    missLabel.textContent = `Not mentioned on page (${s.missingSkills.length}):`;
    skillsRow.appendChild(missLabel);
    const wrap = document.createElement('div');
    wrap.className = 'chip-wrap';
    for (const sk of s.missingSkills.slice(0, 14)) {
      const chip = document.createElement('span');
      chip.className = 'chip chip-miss';
      chip.textContent = sk;
      wrap.appendChild(chip);
    }
    skillsRow.appendChild(wrap);
  }
  panel.appendChild(skillsRow);

  // Profile categories breakdown
  for (const cat of s.profileBreakdown) {
    const row = document.createElement('div');
    row.className = 'item-row';
    const top = document.createElement('div');
    top.className = 'item-top';
    const name = document.createElement('span');
    name.className = 'item-title';
    name.textContent = cat.category;
    const badge = document.createElement('span');
    badge.className = `badge badge-${cat.matched > 0 ? 'ok' : 'neutral'}`;
    badge.textContent = `${cat.matched} / ${cat.total}`;
    top.appendChild(name);
    top.appendChild(badge);
    row.appendChild(top);
    if (cat.matchedItems.length > 0) {
      const info = document.createElement('div');
      info.className = 'item-meta';
      info.textContent = `Matched: ${cat.matchedItems.join(', ')}`;
      row.appendChild(info);
    }
    panel.appendChild(row);
  }

  panel.classList.remove('hidden');
}

async function handleScan() {
  if (!currentTab || !currentTab.id) {
    showMessage('No active tab available.', 'err');
    return;
  }
  if (!loadedProfile) {
    showMessage('Import your universal profile JSON in Options first.', 'warn');
  }

  el('scanBtn').disabled = true;
  showMessage('Scanning current application page...', '');

  try {
    await ensureInjected(currentTab.id);
    const res = await chrome.tabs.sendMessage(currentTab.id, {
      type: 'UJA_SCAN',
      profile: loadedProfile
    });
    if (!res || !res.ok) throw new Error((res && res.error) || 'Scan failed.');

    lastScanResult = res;
    el('websiteLabel').textContent = res.website || el('websiteLabel').textContent;
    el('platformLabel').textContent = res.platform || 'Generic HTML Form';
    el('sectionLabel').textContent = res.section || 'Application Form';

    const pKind = res.platformStatus === 'verified_live' ? 'ok' : res.platformStatus === 'verified_mock' ? 'ok' : 'warn';
    const shortEngine = res.platformStatus === 'verified_live'
      ? 'Verified'
      : res.platformStatus === 'verified_mock'
        ? 'Generic'
        : 'Fallback';
    setBadge(el('platformBadge'), shortEngine, pKind, 'engineDot');

    el('detectedCount').textContent = String(res.stats.detected);
    el('matchedCount').textContent = String(res.stats.matched);
    el('reviewCount').textContent = String(res.stats.needsReview);
    el('manualCount').textContent = String(res.stats.manual);
    el('newValuesCount').textContent = String(res.stats.newValues || 0);

    el('previewBtn').disabled = res.preview.length === 0;
    el('fillBtn').disabled = !loadedProfile || (res.stats.matched === 0 && res.stats.aiQuestions === 0);
    el('aiReviewBtn').disabled = res.stats.aiQuestions === 0;

    let scanMsg = `Scanned ${res.stats.detected} field(s): ${res.stats.matched} ready to fill, ${res.stats.needsReview} need review, ${res.stats.manual} manual.`;
    if (Array.isArray(res.geminiCandidates) && res.geminiCandidates.length > 0 && loadedProfile) {
      showMessage(`${scanMsg} Checking ${res.geminiCandidates.length} paraphrased field(s) with Gemini...`, '');
      renderPreview();
      try {
        const gemRes = await chrome.runtime.sendMessage({
          type: 'UJA_GEMINI_MATCH_FIELDS',
          payload: { fields: res.geminiCandidates }
        });
        if (gemRes && gemRes.ok && Array.isArray(gemRes.matches) && gemRes.matches.length > 0) {
          const appliedRes = await chrome.tabs.sendMessage(currentTab.id, {
            type: 'UJA_APPLY_GEMINI_MATCHES',
            matches: gemRes.matches
          });
          if (appliedRes && appliedRes.ok) {
            res.preview = appliedRes.preview;
            res.stats = { ...res.stats, ...appliedRes.stats };
            res.geminiCandidates = [];
            lastScanResult = res;
            el('matchedCount').textContent = String(res.stats.matched);
            el('reviewCount').textContent = String(res.stats.needsReview);
            el('manualCount').textContent = String(res.stats.manual);
            el('fillBtn').disabled = !loadedProfile || res.stats.matched === 0;
            scanMsg = `Scanned ${res.stats.detected} field(s): ${res.stats.matched} ready to fill, ${res.stats.needsReview} need review, ${res.stats.manual} manual. Gemini matched ${appliedRes.applied} paraphrased field(s).`;
            showMessage(scanMsg, 'ok');
            renderPreview();
            return;
          }
        } else if (gemRes && gemRes.error) {
          scanMsg += ` Gemini: ${gemRes.error}`;
          showMessage(scanMsg, 'warn');
          renderPreview();
          return;
        } else {
          scanMsg += ' Gemini found 0 additional matches.';
        }
      } catch (gemErr) {
        scanMsg += ` Gemini error: ${gemErr.message}`;
        showMessage(scanMsg, 'warn');
        renderPreview();
        return;
      }
    }
    showMessage(scanMsg, 'ok');
    renderPreview();
  } catch (err) {
    showMessage(`Scan error: ${err.message}`, 'err');
  } finally {
    el('scanBtn').disabled = false;
    // Also refresh selection chance % on scan (helpful on SPA sites like Workday)
    if (loadedProfile) refreshJobScore();
  }
}

function renderPreview() {
  if (!lastScanResult) return;
  const panel = el('panelArea');
  panel.innerHTML = '';

  const title = document.createElement('h2');
  title.textContent = `Field Match Preview (${lastScanResult.preview.length})`;
  panel.appendChild(title);

  for (const item of lastScanResult.preview) {
    const row = document.createElement('div');
    row.className = 'item-row';

    const top = document.createElement('div');
    top.className = 'item-top';

    const name = document.createElement('span');
    name.className = 'item-title';
    name.textContent = item.label;

    const badge = document.createElement('span');
    badge.className = `badge badge-${statusBadgeKind(item.status)}`;
    badge.textContent = statusLabel(item.status);

    top.appendChild(name);
    top.appendChild(badge);
    row.appendChild(top);

    const meta = document.createElement('div');
    meta.className = 'item-meta';
    const conf = item.confidence > 0 ? ` · ${Math.round(item.confidence * 100)}%` : '';
    meta.textContent = `${item.controlType}${conf} · ${item.reason}`;
    row.appendChild(meta);

    if (item.proposedValue) {
      const val = document.createElement('div');
      val.className = 'item-value';
      val.textContent = `→ ${item.proposedValue}`;
      row.appendChild(val);
    }

    panel.appendChild(row);
  }

  panel.classList.remove('hidden');
}

async function handleFill() {
  if (!currentTab || !currentTab.id || !loadedProfile) return;
  el('fillBtn').disabled = true;

  // If there are unresolved paraphrased fields or technical MCQs, ask Gemini before filling
  if (lastScanResult && Array.isArray(lastScanResult.geminiCandidates) && lastScanResult.geminiCandidates.length > 0) {
    showMessage(`Solving ${lastScanResult.geminiCandidates.length} question(s) with Gemini...`, '');
    try {
      const gemRes = await chrome.runtime.sendMessage({
        type: 'UJA_GEMINI_MATCH_FIELDS',
        payload: { fields: lastScanResult.geminiCandidates }
      });
      if (gemRes && gemRes.ok && Array.isArray(gemRes.matches) && gemRes.matches.length > 0) {
        const appliedRes = await chrome.tabs.sendMessage(currentTab.id, {
          type: 'UJA_APPLY_GEMINI_MATCHES',
          matches: gemRes.matches
        });
        if (appliedRes && appliedRes.ok) {
          lastScanResult.preview = appliedRes.preview;
          lastScanResult.stats = { ...lastScanResult.stats, ...appliedRes.stats };
          lastScanResult.geminiCandidates = [];
        }
      }
    } catch (_) {
      // Continue filling matched fields
    }
  }

  const aiDrafts = {};
  const aiItems = lastScanResult && Array.isArray(lastScanResult.preview)
    ? lastScanResult.preview.filter((p) => p.action === 'ai_draft')
    : [];

  if (aiItems.length > 0) {
    showMessage(`Drafting human-centric answers for all ${aiItems.length} question(s) with Gemini...`, '');
    try {
      const batchRes = await chrome.runtime.sendMessage({
        type: 'UJA_GEMINI_DRAFT_BATCH',
        payload: {
          questions: aiItems.map((q) => ({ uid: q.uid, label: q.label, maxChars: q.maxChars, maxWords: q.maxWords })),
          companyName: (lastScanResult && lastScanResult.companyName) || '',
          jobTitle: (lastScanResult && lastScanResult.jobTitle) || ''
        }
      });
      if (batchRes && batchRes.ok && batchRes.drafts) {
        Object.assign(aiDrafts, batchRes.drafts);
      }
    } catch (_) {
      // Fall back to per-question drafting below
    }

    // Fallback for any single question missed by the batch
    for (let i = 0; i < aiItems.length; i++) {
      const q = aiItems[i];
      if (aiDrafts[q.uid]) continue;
      showMessage(`Drafting remaining answer (${i + 1}/${aiItems.length}) with Gemini...`, '');
      try {
        const draftRes = await chrome.runtime.sendMessage({
          type: 'UJA_GEMINI_DRAFT',
          payload: {
            question: q.label,
            maxChars: q.maxChars,
            maxWords: q.maxWords,
            companyName: (lastScanResult && lastScanResult.companyName) || '',
            jobTitle: (lastScanResult && lastScanResult.jobTitle) || ''
          }
        });
        if (draftRes && draftRes.ok && draftRes.text) {
          aiDrafts[q.uid] = draftRes.text;
        }
      } catch (_) {
        // Skip failed draft cleanly without blocking other fields
      }
    }
  }

  showMessage('Filling and verifying fields on this page...', '');

  try {
    await ensureInjected(currentTab.id);
    let res = await chrome.tabs.sendMessage(currentTab.id, {
      type: 'UJA_FILL',
      profile: loadedProfile,
      overwrite: el('overwriteToggle').checked,
      resumeAsset,
      aiDrafts
    });
    if (!res || !res.ok) throw new Error((res && res.error) || 'Fill failed.');

    if (res.started) {
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 350));
        const poll = await chrome.tabs.sendMessage(currentTab.id, { type: 'UJA_GET_LAST_REPORT' });
        if (poll && poll.error) throw new Error(poll.error);
        if (poll && !poll.inProgress && poll.report) {
          res = { ok: true, report: poll.report };
          break;
        }
      }
      if (!res.report) throw new Error('Fill timed out waiting for completion report.');
    }

    lastReport = res.report;
    el('reportBtn').disabled = false;

    const remBanner = el('remainingBanner');
    if (remBanner) {
      const rem = typeof lastReport.remainingCount === 'number' ? lastReport.remainingCount : 0;
      const filled = typeof lastReport.filledTotal === 'number' ? lastReport.filledTotal : lastReport.verifiedFilled;
      remBanner.innerHTML = '';
      const rTitle = document.createElement('div');
      rTitle.className = 'remaining-title';
      const rSub = document.createElement('div');
      rSub.className = 'remaining-sub';

      if (rem === 0) {
        remBanner.className = 'remaining-banner done-all';
        rTitle.textContent = `All ${lastReport.totalFields} filled — 0 left`;
        rSub.textContent = 'Ready to review and submit.';
      } else {
        remBanner.className = 'remaining-banner';
        rTitle.textContent = `${rem} left to fill (${filled}/${lastReport.totalFields} done)`;
        const c = lastReport.counts || {};
        const parts = [];
        if (c.needs_decision) parts.push(`${c.needs_decision} review`);
        if (c.not_found) parts.push(`${c.not_found} missing`);
        if (c.failed_verification) parts.push(`${c.failed_verification} failed`);
        if (c.unsupported) parts.push(`${c.unsupported} unsupported`);
        if (c.manual) parts.push(`${c.manual} manual`);
        rSub.textContent = parts.join(' · ') || 'Check report below.';
      }
      remBanner.appendChild(rTitle);
      remBanner.appendChild(rSub);
      remBanner.classList.remove('hidden');
    }

    showMessage(
      `Done: ${lastReport.verifiedFilled} verified filled (${lastReport.completionPercent}% of actionable fields).`,
      lastReport.counts.failed_verification > 0 ? 'warn' : 'ok'
    );
    renderReport();
  } catch (err) {
    showMessage(`Fill error: ${err.message}`, 'err');
  } finally {
    el('fillBtn').disabled = false;
  }
}

function renderReport() {
  if (!lastReport) return;
  const panel = el('panelArea');
  panel.innerHTML = '';

  const title = document.createElement('h2');
  title.textContent = `Completion Report — ${lastReport.completionPercent}% Verified`;
  panel.appendChild(title);

  const bar = document.createElement('div');
  bar.className = 'progress-bar';
  const fill = document.createElement('div');
  fill.className = 'progress-fill';
  fill.style.width = `${lastReport.completionPercent}%`;
  bar.appendChild(fill);
  panel.appendChild(bar);

  const summary = document.createElement('div');
  summary.className = 'item-meta';
  summary.style.marginBottom = '8px';
  const c = lastReport.counts;
  summary.textContent = `Verified: ${c.filled_verified + c.filled_after_approval} · Existing: ${c.already_had_value} · Review: ${c.needs_decision} · Not found: ${c.not_found} · Failed: ${c.failed_verification} · Unsupported: ${c.unsupported} · Manual: ${c.manual}`;
  panel.appendChild(summary);

  const sortedItems = [...lastReport.items].sort((a, b) => {
    const isDone = (s) => s === 'filled_verified' || s === 'filled_after_approval' || s === 'already_had_value';
    return Number(isDone(a.status)) - Number(isDone(b.status));
  });

  for (const item of sortedItems) {
    const row = document.createElement('div');
    row.className = 'item-row';

    const top = document.createElement('div');
    top.className = 'item-top';
    const name = document.createElement('span');
    name.className = 'item-title';
    name.textContent = item.label;
    const badge = document.createElement('span');
    badge.className = `badge badge-${statusBadgeKind(item.status)}`;
    badge.textContent = item.statusLabel || statusLabel(item.status);
    top.appendChild(name);
    top.appendChild(badge);
    row.appendChild(top);

    const meta = document.createElement('div');
    meta.className = 'item-meta';
    meta.textContent = item.reason;
    row.appendChild(meta);

    panel.appendChild(row);
  }

  panel.classList.remove('hidden');
}

async function renderAIReview() {
  if (!lastScanResult) return;
  const aiItems = lastScanResult.preview.filter((i) => i.action === 'ai_draft');
  const panel = el('panelArea');
  panel.innerHTML = '';

  const title = document.createElement('h2');
  title.textContent = `Written Questions (${aiItems.length}) — Approval Required`;
  panel.appendChild(title);

  if (aiItems.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'item-meta';
    empty.textContent = 'No open-ended written questions detected on this page.';
    panel.appendChild(empty);
    panel.classList.remove('hidden');
    return;
  }

  const stored = await chrome.storage.local.get(['answerLibrary']);
  const library = Array.isArray(stored.answerLibrary) ? stored.answerLibrary : [];
  const currentCompany = (loadedProfile && loadedProfile.applicationContext && loadedProfile.applicationContext.companyName) || '';

  for (const item of aiItems) {
    const card = document.createElement('div');
    card.className = 'ai-card';

    const qTitle = document.createElement('div');
    qTitle.className = 'item-title';
    qTitle.textContent = item.label;
    card.appendChild(qTitle);

    const saved = UJA.answerLibrary.findApprovedAnswer(library, item.label, currentCompany);
    const textarea = document.createElement('textarea');
    textarea.placeholder = 'Click "Generate Draft" or type your own answer here...';
    textarea.value = item.proposedValue || (saved ? saved.answer : '');
    card.appendChild(textarea);

    const stats = document.createElement('div');
    stats.className = 'item-meta';
    const updateStats = () => {
      const txt = textarea.value.trim();
      const words = txt ? txt.split(/\s+/).length : 0;
      const limitStr = item.maxWords ? ` / ${item.maxWords}w` : item.maxChars ? ` / ${item.maxChars}c` : '';
      stats.textContent = `${words} words · ${txt.length} chars${limitStr}`;
    };
    textarea.addEventListener('input', updateStats);
    updateStats();
    card.appendChild(stats);

    const factsNote = document.createElement('div');
    factsNote.className = 'item-meta';
    card.appendChild(factsNote);

    const btnBar = document.createElement('div');
    btnBar.style.display = 'flex';
    btnBar.style.gap = '6px';
    btnBar.style.flexWrap = 'wrap';

    const genBtn = document.createElement('button');
    genBtn.className = 'btn btn-dark btn-sm';
    genBtn.textContent = 'Generate / Regenerate';
    genBtn.addEventListener('click', async () => {
      genBtn.disabled = true;
      factsNote.textContent = 'Calling Gemini API...';
      const draft = await chrome.runtime.sendMessage({
        type: 'UJA_GEMINI_DRAFT',
        payload: {
          question: item.label,
          maxChars: item.maxChars,
          maxWords: item.maxWords
        }
      });
      genBtn.disabled = false;
      if (!draft || !draft.ok) {
        factsNote.textContent = (draft && draft.error) || 'Failed to generate draft.';
        return;
      }
      textarea.value = draft.text;
      updateStats();
      factsNote.textContent = `Draft ready (${draft.model}). Facts used: ${(draft.factsUsed || []).join(', ') || 'none'}.`;
    });

    const insertBtn = document.createElement('button');
    insertBtn.className = 'btn btn-emerald btn-sm';
    insertBtn.textContent = 'Insert';
    insertBtn.addEventListener('click', async () => {
      const val = textarea.value.trim();
      if (!val) {
        factsNote.textContent = 'Enter or generate an answer first.';
        return;
      }
      const res = await chrome.tabs.sendMessage(currentTab.id, {
        type: 'UJA_INSERT_APPROVED',
        uid: item.uid,
        text: val
      });
      if (res && res.ok) {
        factsNote.textContent = 'Inserted and verified after approval.';
        // Save to separate answer library
        const entry = UJA.answerLibrary.createAnswerEntry({
          question: item.label,
          answer: val,
          companySpecific: /\b(company|join|this role|why us|our team)\b/i.test(item.label),
          companyName: currentCompany || lastScanResult.website
        });
        const cur = await chrome.storage.local.get(['answerLibrary']);
        const lib = Array.isArray(cur.answerLibrary) ? cur.answerLibrary : [];
        lib.unshift(entry);
        await chrome.storage.local.set({ answerLibrary: lib.slice(0, 100) });
      } else {
        factsNote.textContent = (res && res.error) || 'Could not verify inserted answer.';
      }
    });

    const skipBtn = document.createElement('button');
    skipBtn.className = 'btn btn-dark btn-sm';
    skipBtn.textContent = 'Skip';
    skipBtn.addEventListener('click', () => card.remove());

    btnBar.appendChild(genBtn);
    btnBar.appendChild(insertBtn);
    btnBar.appendChild(skipBtn);
    card.appendChild(btnBar);

    panel.appendChild(card);
  }

  panel.classList.remove('hidden');
}

async function handleCaptureNewValues() {
  if (!currentTab || !currentTab.id) {
    showMessage('No active tab available.', 'err');
    return;
  }
  if (!loadedProfile) {
    showMessage('Import your universal profile JSON in Options first.', 'warn');
    return;
  }

  el('captureBtn').disabled = true;
  showMessage('Fetching newly filled or unmatched values from this page...', '');

  try {
    await ensureInjected(currentTab.id);
    const res = await chrome.tabs.sendMessage(currentTab.id, {
      type: 'UJA_CAPTURE_FILLED',
      profile: loadedProfile
    });
    if (!res || !res.ok) {
      throw new Error((res && res.error) || 'Please refresh the job application tab once after reloading the extension, then try again.');
    }

    const captured = Array.isArray(res.captured) ? res.captured : [];
    el('newValuesCount').textContent = String(captured.length);
    const panel = el('panelArea');
    panel.innerHTML = '';

    const title = document.createElement('h2');
    title.textContent = `New / Updated Values (${captured.length})`;
    panel.appendChild(title);

    if (captured.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'item-meta';
      empty.textContent = 'No newly filled or unmatched values detected. Fill any missing fields on the page first, then click Fetch New Values again.';
      panel.appendChild(empty);
      panel.classList.remove('hidden');
      showMessage('No new values found to add.', '');
      return;
    }

    const rowControls = [];
    for (const item of captured) {
      const row = document.createElement('div');
      row.className = 'item-row';

      const top = document.createElement('label');
      top.className = 'item-top';
      top.style.cursor = 'pointer';

      const left = document.createElement('span');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '6px';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = true;

      const name = document.createElement('span');
      name.className = 'item-title';
      name.textContent = item.label;

      left.appendChild(cb);
      left.appendChild(name);

      const badge = document.createElement('span');
      badge.className = 'badge badge-warn';
      badge.textContent = item.isNew ? 'New field' : item.isMissing ? 'Was empty' : 'Changed';

      top.appendChild(left);
      top.appendChild(badge);
      row.appendChild(top);

      const val = document.createElement('div');
      val.className = 'item-value';
      val.textContent = item.currentValue;
      row.appendChild(val);

      const scopeSel = document.createElement('select');
      scopeSel.style.fontSize = '11px';
      scopeSel.style.padding = '3px 5px';
      scopeSel.style.borderRadius = '5px';
      scopeSel.style.border = '1px solid var(--border)';
      const optPerm = document.createElement('option');
      optPerm.value = 'permanent';
      optPerm.textContent = `Save to profile: ${item.suggestedPath}`;
      const optComp = document.createElement('option');
      optComp.value = 'company';
      optComp.textContent = 'Company-specific answer (review before reuse)';
      scopeSel.appendChild(optPerm);
      scopeSel.appendChild(optComp);
      row.appendChild(scopeSel);

      panel.appendChild(row);
      rowControls.push({ item, cb, scopeSel });
    }

    const saveBtn = document.createElement('button');
    saveBtn.className = 'btn btn-emerald';
    saveBtn.style.marginTop = '8px';
    saveBtn.style.width = '100%';
    saveBtn.textContent = 'Save Selected to Profile JSON';
    saveBtn.addEventListener('click', async () => {
      const selected = rowControls.filter((r) => r.cb.checked);
      if (selected.length === 0) {
        showMessage('Select at least one field to save.', 'warn');
        return;
      }

      let updated = loadedProfile;
      for (const r of selected) {
        const companySpecific = r.scopeSel.value === 'company';
        updated = UJA.profileManager.addOrUpdateLearnedField(updated, {
          label: r.item.label,
          key: r.item.key,
          value: r.item.currentValue,
          valuePath: companySpecific
            ? `applicationContext.answersForThisApplication.${r.item.key}`
            : r.item.suggestedPath,
          aliases: r.item.aliases,
          companySpecific
        });
      }

      await chrome.storage.local.set({ universalProfile: updated });
      loadedProfile = updated;
      showMessage(`Saved ${selected.length} value(s) to your local profile JSON. They will autofill on future forms!`, 'ok');
      panel.classList.add('hidden');
      // Re-scan so metrics reflect the newly learned fields
      handleScan();
    });

    panel.appendChild(saveBtn);
    panel.classList.remove('hidden');
    showMessage(`Found ${captured.length} filled value(s) to review and add to your JSON.`, 'ok');
  } catch (err) {
    showMessage(`Fetch error: ${err.message}`, 'err');
  } finally {
    el('captureBtn').disabled = false;
  }
}

el('openOptionsBtn').addEventListener('click', () => chrome.runtime.openOptionsPage());
el('chancePill').addEventListener('click', renderJobScore);
el('scanBtn').addEventListener('click', handleScan);
el('previewBtn').addEventListener('click', renderPreview);
el('fillBtn').addEventListener('click', handleFill);
el('reportBtn').addEventListener('click', renderReport);
el('aiReviewBtn').addEventListener('click', renderAIReview);
el('captureBtn').addEventListener('click', handleCaptureNewValues);

init();
