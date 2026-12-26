/**
 * gemini.js
 * Official Gemini API client executed ONLY in the extension service worker.
 * Never automates the Gemini website. Handles missing keys, HTTP errors, and rate limits gracefully.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});
  const DEFAULT_MODEL = 'gemini-2.5-flash';
  const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

  /**
   * Generate a draft written answer using the official Gemini REST API.
   * Returns { ok: boolean, text: string, error: string, model: string }
   */
  async function generateAnswer({ apiKey, model, prompt, fetchFn }) {
    if (!apiKey || !String(apiKey).trim()) {
      return {
        ok: false,
        text: '',
        model: model || DEFAULT_MODEL,
        error: 'Gemini API key is not configured. Add it in Options to generate draft answers.'
      };
    }

    const selectedModel = (model || DEFAULT_MODEL).trim();
    const url = `${API_BASE}/${encodeURIComponent(selectedModel)}:generateContent`;
    const doFetch = fetchFn || (typeof fetch === 'function' ? fetch : null);
    if (!doFetch) {
      return { ok: false, text: '', model: selectedModel, error: 'Fetch API unavailable in this environment.' };
    }

    try {
      const response = await doFetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': String(apiKey).trim()
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: String(prompt || '') }] }],
          generationConfig: {
            temperature: 0.65,
            maxOutputTokens: 1500
          }
        })
      });

      if (!response.ok) {
        if (response.status === 429) {
          return { ok: false, text: '', model: selectedModel, error: 'Gemini API rate limit reached (HTTP 429). Please wait and try again.' };
        }
        if (response.status === 400 || response.status === 403) {
          return { ok: false, text: '', model: selectedModel, error: `Gemini API rejected the request (HTTP ${response.status}). Check your API key and model name.` };
        }
        return { ok: false, text: '', model: selectedModel, error: `Gemini API error (HTTP ${response.status}).` };
      }

      const data = await response.json();
      const text = data &&
        data.candidates &&
        data.candidates[0] &&
        data.candidates[0].content &&
        data.candidates[0].content.parts &&
        data.candidates[0].content.parts[0] &&
        typeof data.candidates[0].content.parts[0].text === 'string'
        ? data.candidates[0].content.parts[0].text.trim()
        : '';

      if (!text) {
        return { ok: false, text: '', model: selectedModel, error: 'Gemini returned an empty response.' };
      }

      return { ok: true, text, model: selectedModel, error: '' };
    } catch (err) {
      return {
        ok: false,
        text: '',
        model: selectedModel,
        error: `Network error calling Gemini API: ${err.message}`
      };
    }
  }

  /**
   * Call Gemini expecting a strict JSON response (used for semantic field & option matching).
   * Returns { ok: boolean, data: any, model: string, error: string }
   */
  async function generateJson({ apiKey, model, prompt, fetchFn, maxOutputTokens = 4096 }) {
    if (!apiKey || !String(apiKey).trim()) {
      return {
        ok: false,
        data: null,
        model: model || DEFAULT_MODEL,
        error: 'Gemini API key is not configured.'
      };
    }

    const selectedModel = (model || DEFAULT_MODEL).trim();
    const url = `${API_BASE}/${encodeURIComponent(selectedModel)}:generateContent`;
    const doFetch = fetchFn || (typeof fetch === 'function' ? fetch : null);
    if (!doFetch) {
      return { ok: false, data: null, model: selectedModel, error: 'Fetch API unavailable.' };
    }

    try {
      const response = await doFetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': String(apiKey).trim()
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: String(prompt || '') }] }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens,
            responseMimeType: 'application/json'
          }
        })
      });

      if (!response.ok) {
        return { ok: false, data: null, model: selectedModel, error: `Gemini API error (HTTP ${response.status}).` };
      }

      const raw = await response.json();
      const text = raw &&
        raw.candidates &&
        raw.candidates[0] &&
        raw.candidates[0].content &&
        raw.candidates[0].content.parts &&
        raw.candidates[0].content.parts[0] &&
        typeof raw.candidates[0].content.parts[0].text === 'string'
        ? raw.candidates[0].content.parts[0].text.trim()
        : '';

      if (!text) {
        return { ok: false, data: null, model: selectedModel, error: 'Gemini returned empty JSON.' };
      }

      const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      return { ok: true, data: parsed, model: selectedModel, error: '' };
    } catch (err) {
      return { ok: false, data: null, model: selectedModel, error: err.message };
    }
  }

  UJA.gemini = {
    DEFAULT_MODEL,
    generateAnswer,
    generateJson
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.gemini;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
