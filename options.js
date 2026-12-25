'use strict';

const el = (id) => document.getElementById(id);

function showBanner(msg, kind = 'ok') {
  const b = el('statusBanner');
  b.textContent = msg;
  b.className = `banner ${kind}`;
  b.classList.remove('hidden');
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function renderProfileSummary(profile) {
  if (!profile) {
    el('profileSummary').textContent = 'No profile imported yet.';
    return;
  }
  const s = UJA.profileManager.summarizeProfile(profile);
  el('profileSummary').textContent =
    `Connected: ${s.displayName} | Education: ${s.educationCount} | Work: ${s.workCount} | Skills: ${s.skillCount} | Projects: ${s.projectCount} | QuestionBank: ${s.questionBankCount}`;
}

function renderResumeSummary(resumeAsset) {
  if (!resumeAsset || !resumeAsset.fileName) {
    el('resumeSummary').textContent = 'No resume PDF stored.';
    return;
  }
  el('resumeSummary').textContent = `Stored PDF: ${resumeAsset.fileName} (${formatBytes(resumeAsset.sizeBytes)})`;
}

function renderLibrary(library) {
  const container = el('answerLibraryList');
  container.innerHTML = '';
  if (!Array.isArray(library) || library.length === 0) {
    container.textContent = 'No approved answers saved yet.';
    return;
  }
  for (const item of library) {
    const div = document.createElement('div');
    div.className = 'lib-item';

    const header = document.createElement('strong');
    header.textContent = item.question;
    const pill = document.createElement('span');
    pill.className = `pill ${item.companySpecific ? 'pill-company' : ''}`;
    pill.textContent = item.companySpecific ? `Company-specific: ${item.companyName || 'Unknown'}` : 'Reusable';
    header.appendChild(pill);
    div.appendChild(header);

    const body = document.createElement('p');
    body.style.margin = '6px 0 0';
    body.textContent = item.answer;
    div.appendChild(body);

    const meta = document.createElement('div');
    meta.className = 'lib-meta';
    meta.textContent = `${item.wordCount} words · ${item.charCount} chars · Saved ${new Date(item.savedAt).toLocaleString()}`;
    div.appendChild(meta);

    container.appendChild(div);
  }
}

async function loadState() {
  const stored = await chrome.storage.local.get([
    'universalProfile',
    'resumeAsset',
    'geminiApiKey',
    'geminiModel',
    'preferences',
    'answerLibrary'
  ]);

  if (stored.universalProfile) {
    renderProfileSummary(stored.universalProfile);
    el('profileEditor').value = JSON.stringify(stored.universalProfile, null, 2);
  } else {
    renderProfileSummary(null);
  }

  renderResumeSummary(stored.resumeAsset || null);
  el('geminiApiKey').value = stored.geminiApiKey || '';
  el('geminiModel').value = stored.geminiModel || UJA.gemini.DEFAULT_MODEL;
  el('overwriteDefault').checked = Boolean(stored.preferences && stored.preferences.overwriteDefault);
  renderLibrary(stored.answerLibrary || []);
}

el('profileFileInput').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const res = UJA.profileManager.validateProfile(text);
    if (!res.valid) {
      showBanner(`Profile validation failed: ${res.errors.join(' ')}`, 'err');
      return;
    }
    await chrome.storage.local.set({ universalProfile: res.profile });
    el('profileEditor').value = JSON.stringify(res.profile, null, 2);
    renderProfileSummary(res.profile);
    const warnMsg = res.warnings.length ? ` (${res.warnings.length} warning(s))` : '';
    showBanner(`Imported universal profile "${file.name}" successfully${warnMsg}.`, 'ok');
  } catch (err) {
    showBanner(`Failed to import profile: ${err.message}`, 'err');
  }
});

el('saveProfileBtn').addEventListener('click', async () => {
  const res = UJA.profileManager.validateProfile(el('profileEditor').value);
  if (!res.valid) {
    showBanner(`Invalid profile JSON: ${res.errors.join(' ')}`, 'err');
    return;
  }
  await chrome.storage.local.set({ universalProfile: res.profile });
  renderProfileSummary(res.profile);
  showBanner('Universal profile validated and saved locally.', 'ok');
});

el('exportProfileBtn').addEventListener('click', async () => {
  const stored = await chrome.storage.local.get(['universalProfile']);
  if (!stored.universalProfile) {
    showBanner('No profile to export.', 'err');
    return;
  }
  const json = UJA.profileManager.exportProfile(stored.universalProfile);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Universal_Job_Profile_Export.json';
  a.click();
  URL.revokeObjectURL(url);
  showBanner('Exported profile (API keys and resume data excluded).', 'ok');
});

el('deleteProfileBtn').addEventListener('click', async () => {
  await chrome.storage.local.remove(['universalProfile']);
  el('profileEditor').value = '';
  renderProfileSummary(null);
  showBanner('Local profile deleted.', 'ok');
});

el('resumeFileInput').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  if (file.size > 4 * 1024 * 1024) {
    showBanner('Resume PDF exceeds 4 MB local storage limit.', 'err');
    return;
  }
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  const base64 = btoa(binary);
  const resumeAsset = {
    fileName: file.name,
    mimeType: file.type || 'application/pdf',
    sizeBytes: file.size,
    base64,
    updatedAt: new Date().toISOString()
  };
  await chrome.storage.local.set({ resumeAsset });
  renderResumeSummary(resumeAsset);
  showBanner(`Stored resume "${file.name}" locally.`, 'ok');
});

el('deleteResumeBtn').addEventListener('click', async () => {
  await chrome.storage.local.remove(['resumeAsset']);
  el('resumeFileInput').value = '';
  renderResumeSummary(null);
  showBanner('Stored resume deleted.', 'ok');
});

el('saveGeminiBtn').addEventListener('click', async () => {
  const key = el('geminiApiKey').value.trim();
  const model = el('geminiModel').value.trim() || UJA.gemini.DEFAULT_MODEL;

  if (key && chrome.permissions && chrome.permissions.request) {
    try {
      await chrome.permissions.request({ origins: ['https://generativelanguage.googleapis.com/*'] });
    } catch (_) {
      // Optional permission request may be declined; handled gracefully when calling API
    }
  }

  await chrome.storage.local.set({ geminiApiKey: key, geminiModel: model });
  showBanner(key ? `Gemini settings saved (model: ${model}).` : 'Gemini API key cleared.', 'ok');
});

el('clearGeminiBtn').addEventListener('click', async () => {
  await chrome.storage.local.remove(['geminiApiKey']);
  el('geminiApiKey').value = '';
  showBanner('Gemini API key removed from local storage.', 'ok');
});

el('savePrefsBtn').addEventListener('click', async () => {
  await chrome.storage.local.set({
    preferences: { overwriteDefault: el('overwriteDefault').checked }
  });
  showBanner('Preferences saved.', 'ok');
});

el('clearLibraryBtn').addEventListener('click', async () => {
  await chrome.storage.local.remove(['answerLibrary']);
  renderLibrary([]);
  showBanner('Approved answer library cleared.', 'ok');
});

el('clearAllDataBtn').addEventListener('click', async () => {
  await chrome.storage.local.clear();
  el('profileEditor').value = '';
  el('geminiApiKey').value = '';
  el('geminiModel').value = UJA.gemini.DEFAULT_MODEL;
  el('overwriteDefault').checked = false;
  renderProfileSummary(null);
  renderResumeSummary(null);
  renderLibrary([]);
  showBanner('All local extension data cleared.', 'ok');
});

loadState();
