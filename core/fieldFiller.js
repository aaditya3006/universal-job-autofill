/**
 * fieldFiller.js
 * Fills native inputs, React/Angular/Vue controlled inputs (via native prototype value setters),
 * native <select> dropdowns, custom dropdowns/comboboxes, radio groups, checkboxes, contenteditable,
 * and resume file inputs (using DataTransfer where permitted by browser).
 *
 * Never clicks Next/Continue/Apply/Submit/Finish.
 * Never overwrites existing values unless overwrite=true.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});
  const fd = UJA.fieldDetector || (typeof require === 'function' ? require('./fieldDetector') : null);
  const cursor = UJA.cursorAgent || (typeof require === 'function' ? (() => { try { return require('./cursorAgent'); } catch (_) { return null; } })() : null);

  function norm(val) {
    return String(val || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /**
   * Dispatch framework-compatible events so React, Angular, Vue detect programmatic updates.
   */
  function dispatchInputEvents(el, events = ['input', 'change', 'blur']) {
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    const Ev = win && win.Event ? win.Event : (typeof Event !== 'undefined' ? Event : null);
    if (!Ev) return;
    for (const type of events) {
      el.dispatchEvent(new Ev(type, { bubbles: true, cancelable: true }));
    }
  }

  /**
   * Set value using the native prototype setter so React's internal value tracker updates cleanly.
   */
  function setNativeValue(el, value) {
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    const tag = (el.tagName || '').toUpperCase();
    let proto = null;
    if (win) {
      if (tag === 'TEXTAREA' && win.HTMLTextAreaElement) proto = win.HTMLTextAreaElement.prototype;
      else if (tag === 'INPUT' && win.HTMLInputElement) proto = win.HTMLInputElement.prototype;
      else if (tag === 'SELECT' && win.HTMLSelectElement) proto = win.HTMLSelectElement.prototype;
    }
    const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
  }

  /**
   * Enforce maxlength / word limits before inserting text.
   */
  function enforceLimits(text, field) {
    let out = String(text || '');
    if (field.maxChars && field.maxChars > 0 && out.length > field.maxChars) {
      out = out.slice(0, field.maxChars).trim();
    }
    if (field.maxWords && field.maxWords > 0) {
      const words = out.split(/\s+/).filter(Boolean);
      if (words.length > field.maxWords) {
        out = words.slice(0, field.maxWords).join(' ');
      }
    }
    return out;
  }

  /**
   * Dispatch a realistic mouse/pointer click sequence so React, Radix, Downshift,
   * Select2, MUI, and custom Yes/No button components all register the selection.
   */
  function simulateClickSequence(el) {
    if (!el) return;
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    const PointerEv = win && win.PointerEvent ? win.PointerEvent : null;
    const MouseEv = win && win.MouseEvent ? win.MouseEvent : null;
    const Ev = (win && win.Event) || (typeof Event !== 'undefined' ? Event : null);

    const fire = (type, kind) => {
      try {
        let ev = null;
        if (kind === 'pointer' && PointerEv) {
          ev = new PointerEv(type, { bubbles: true, cancelable: true, composed: true, button: 0 });
        } else if (kind === 'mouse' && MouseEv) {
          ev = new MouseEv(type, { bubbles: true, cancelable: true, composed: true, button: 0 });
        } else if (Ev) {
          ev = new Ev(type, { bubbles: true, cancelable: true });
        }
        if (ev && typeof el.dispatchEvent === 'function') el.dispatchEvent(ev);
      } catch (_) {
        // Ignore synthetic event errors on restricted elements
      }
    };

    fire('pointerdown', 'pointer');
    fire('mousedown', 'mouse');
    fire('pointerup', 'pointer');
    fire('mouseup', 'mouse');
    if (typeof el.click === 'function') {
      el.click();
    } else {
      fire('click', 'mouse');
    }
  }

  function dispatchKey(el, key, keyCode) {
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    const KeyEv = win && win.KeyboardEvent ? win.KeyboardEvent : null;
    if (!KeyEv || typeof el.dispatchEvent !== 'function') return;
    try {
      el.dispatchEvent(new KeyEv('keydown', { key, code: key, keyCode, which: keyCode, bubbles: true, cancelable: true }));
      el.dispatchEvent(new KeyEv('keyup', { key, code: key, keyCode, which: keyCode, bubbles: true, cancelable: true }));
    } catch (_) {
      // Ignore
    }
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Collect candidate listbox options from the combobox's linked listbox or common portal containers.
   */
  function findDropdownOptionNodes(el) {
    const doc = el.ownerDocument;
    if (!doc) return [];

    const containers = [];
    const listId = el.getAttribute && (el.getAttribute('aria-controls') || el.getAttribute('aria-owns'));
    if (listId && doc.getElementById) {
      for (const id of listId.trim().split(/\s+/)) {
        const node = doc.getElementById(id);
        if (node) containers.push(node);
      }
    }

    if (doc.querySelectorAll) {
      const commonSelectors = [
        '[role="listbox"]',
        '.select2-results__options',
        '.MuiAutocomplete-listbox',
        '.dropdown-menu.show',
        '.choices__list--dropdown',
        '[data-radix-popper-content-wrapper]',
        '.pac-container'
      ];
      for (const sel of commonSelectors) {
        const found = doc.querySelectorAll(sel);
        for (const c of found || []) {
          if (!containers.includes(c)) containers.push(c);
        }
      }
    } else if (doc.querySelector) {
      const single = doc.querySelector('[role="listbox"]');
      if (single) containers.push(single);
    }

    const optionNodes = [];
    const seen = new Set();
    for (const container of containers) {
      if (!container || typeof container.querySelectorAll !== 'function') continue;
      const items = container.querySelectorAll('[role="option"], li, .select2-results__option, .dropdown-item, .choices__item--choice, .pac-item');
      for (const node of items || []) {
        if (seen.has(node)) continue;
        seen.add(node);
        const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        optionNodes.push({
          text,
          value: (node.getAttribute && node.getAttribute('data-value')) || text,
          disabled: node.getAttribute && (node.getAttribute('aria-disabled') === 'true' || node.getAttribute('disabled') !== null),
          node
        });
      }
    }
    return optionNodes;
  }

  const OPTION_SYNONYM_GROUPS = [
    // Education / Degree levels
    ['b tech', 'btech', 'b e', 'be', 'bachelor of technology', 'bachelor of engineering', 'bachelors', 'bachelor', 'bachelor s degree', 'bachelors degree', 'b s', 'bs', 'b sc', 'bsc', 'undergraduate'],
    ['m tech', 'mtech', 'm e', 'me', 'master of technology', 'master of engineering', 'masters', 'master', 'master s degree', 'masters degree', 'm s', 'ms', 'm sc', 'msc', 'mca', 'mba', 'postgraduate'],
    ['phd', 'ph d', 'doctorate', 'doctor of philosophy', 'doctoral'],
    ['high school', '10th', 'ssc', 'secondary school', 'matriculation'],
    ['higher secondary', '12th', 'hsc', 'intermediate', 'senior secondary'],
    ['diploma', 'polytechnic'],
    // Work mode
    ['remote', 'work from home', 'wfh', 'remote work from home', 'fully remote'],
    ['onsite', 'on site', 'work from office', 'wfo', 'office', 'in office', 'in person'],
    ['hybrid', 'flexible hybrid'],
    ['any', 'open to any', 'flexible', 'no preference'],
    // Notice period / Availability
    ['immediate', 'immediate joiner', 'immediately', 'immediately available', '0 days', 'available now'],
    ['15 days', '15 days or less', '2 weeks', 'two weeks', 'less than 15 days'],
    ['30 days', '1 month', 'one month', '4 weeks'],
    ['60 days', '2 months', 'two months'],
    ['90 days', '3 months', 'three months'],
    ['serving notice', 'currently serving notice period', 'serving', 'on notice'],
    // Marital status
    ['single', 'unmarried', 'never married'],
    ['married'],
    ['divorced', 'separated', 'separated divorced']
  ];

  function hasWordPhrase(haystack, phrase) {
    if (haystack === phrase) return true;
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(haystack);
  }

  function matchesSynonymGroup(targetNorm, optionNorm) {
    for (const group of OPTION_SYNONYM_GROUPS) {
      const targetInGroup = group.some((g) => hasWordPhrase(targetNorm, g));
      const optInGroup = group.some((g) => hasWordPhrase(optionNorm, g));
      if (targetInGroup && optInGroup) return true;
    }
    return false;
  }

  /**
   * Match an option inside a native <select> or custom dropdown by exact, semantic, or unambiguous match.
   */
  function findBestOption(options, targetValue) {
    const rawTarget = String(targetValue || '').trim().toLowerCase();
    const target = norm(targetValue);
    if ((!rawTarget && !target) || !Array.isArray(options)) return null;

    const enabled = options.filter((o) => !o.disabled && String(o.text || o.label || o.value || '').trim() !== '');
    // 0. Exact raw case-insensitive match (preserves punctuation like C++ vs C, O(log n), == vs ===)
    if (rawTarget) {
      const exactRaw = enabled.find((o) => String(o.text || o.label || '').trim().toLowerCase() === rawTarget);
      if (exactRaw) return { option: exactRaw, reason: 'exact option match' };
      const exactRawVal = enabled.find((o) => String(o.value || '').trim().toLowerCase() === rawTarget);
      if (exactRawVal) return { option: exactRawVal, reason: 'exact value match' };
    }

    // 1. Exact normalized text/label match
    const exactText = enabled.find((o) => norm(o.text || o.label) === target);
    if (exactText) return { option: exactText, reason: 'exact option text' };

    // 2. Exact value match
    const exactVal = enabled.find((o) => norm(o.value) === target);
    if (exactVal) return { option: exactVal, reason: 'exact option value' };

    // 3. Unambiguous startsWith match (e.g. "India" -> "India (+91)" when unique)
    const startsHits = enabled.filter((o) => {
      const ot = norm(o.text || o.label);
      return ot.length >= 2 && ot.startsWith(target);
    });
    if (startsHits.length === 1) {
      return { option: startsHits[0], reason: 'unambiguous prefix match' };
    }

    // 4. Unambiguous substring/word-boundary match (only if exactly one option matches; prevents "ba" matching "bachelor")
    const containsHits = enabled.filter((o) => {
      const ot = norm(o.text || o.label);
      return ot.length >= 2 && (ot.includes(target) || hasWordPhrase(target, ot));
    });
    if (containsHits.length === 1) {
      return { option: containsHits[0], reason: 'unambiguous partial match' };
    }

    // 5. Semantic synonym match (e.g. "B.Tech" -> "Bachelor's Degree", "WFH" -> "Remote")
    const synHits = enabled.filter((o) => matchesSynonymGroup(target, norm(o.text || o.label)));
    if (synHits.length === 1) {
      return { option: synHits[0], reason: 'semantic synonym match' };
    }

    // 6. Disambiguated affirmative "Yes" when multiple "Yes, ..." options exist (e.g. relocation)
    if (target === 'yes' && startsHits.length > 1) {
      const generalYes = startsHits.find((o) => /\b(anywhere|open to any|open|any|all locations)\b/.test(norm(o.text || o.label)));
      if (generalYes) {
        return { option: generalYes, reason: 'best general affirmative match' };
      }
      return { option: startsHits[0], reason: 'first affirmative match' };
    }

    // 7. Disambiguated negative "No" when multiple "No, ..." options exist
    if (target === 'no' && startsHits.length > 1) {
      return { option: startsHits[0], reason: 'first negative match' };
    }

    return null;
  }

  /**
   * Fill a native <select> element.
   */
  function fillSelect(el, value) {
    const options = fd.getSelectOptions(el);
    const hit = findBestOption(options, value);
    if (!hit) {
      return { filled: false, status: 'needs_decision', message: `No valid dropdown option matched "${value}".` };
    }
    setNativeValue(el, hit.option.value);
    dispatchInputEvents(el, ['input', 'change', 'blur']);
    return {
      filled: true,
      expectedValue: hit.option.text || hit.option.value,
      message: `Selected "${hit.option.text || hit.option.value}" (${hit.reason}).`
    };
  }

  /**
   * Async native <select> fill with animated cursor takeover and visual option selection.
   */
  async function fillSelectAsync(el, value, opts = {}) {
    const { useCursor = true } = opts;
    const options = fd.getSelectOptions(el);
    const hit = findBestOption(options, value);
    if (!hit) {
      return { filled: false, status: 'needs_decision', message: `No valid dropdown option matched "${value}".` };
    }

    const apply = () => {
      setNativeValue(el, hit.option.value);
      dispatchInputEvents(el, ['input', 'change', 'blur']);
    };

    if (useCursor && cursor && cursor.canRender(el.ownerDocument)) {
      await cursor.animateSelectChoice(el, options, hit.option, apply);
    } else {
      apply();
    }

    return {
      filled: true,
      expectedValue: hit.option.text || hit.option.value,
      message: `Selected "${hit.option.text || hit.option.value}" (${hit.reason}).`
    };
  }

  /**
   * Fill a radio button group (supports styled Yes/No labels and React-controlled radios).
   */
  function fillRadio(el, value) {
    const options = fd.getRadioOptions(el);
    const hit = findBestOption(options, value);
    if (!hit || !hit.option.element) {
      return { filled: false, status: 'needs_decision', message: `No matching radio option for "${value}".` };
    }
    const targetRadio = hit.option.element;
    // Try clicking associated label if present (handles hidden/styled Yes-No buttons)
    const doc = targetRadio.ownerDocument;
    if (targetRadio.id && doc && typeof doc.querySelector === 'function') {
      const lbl = doc.querySelector(`label[for="${targetRadio.id}"]`);
      if (lbl) simulateClickSequence(lbl);
    }
    if (!targetRadio.checked) {
      simulateClickSequence(targetRadio);
      targetRadio.checked = true;
    }
    dispatchInputEvents(targetRadio, ['input', 'change', 'blur']);
    return {
      filled: true,
      expectedValue: hit.option.label || hit.option.value,
      message: `Selected radio "${hit.option.label || hit.option.value}".`
    };
  }

  /**
   * Async radio fill with animated cursor movement and click ripple on the visible Yes/No label button.
   */
  async function fillRadioAsync(el, value, opts = {}) {
    const { useCursor = true } = opts;
    const options = fd.getRadioOptions(el);
    const hit = findBestOption(options, value);
    if (!hit || !hit.option.element) {
      return { filled: false, status: 'needs_decision', message: `No matching radio option for "${value}".` };
    }
    const targetRadio = hit.option.element;
    const doc = targetRadio.ownerDocument;
    let lbl = null;
    if (targetRadio.id && doc && typeof doc.querySelector === 'function') {
      lbl = doc.querySelector(`label[for="${targetRadio.id}"]`);
    }
    const clickTarget = lbl || targetRadio;
    const displayLabel = hit.option.label || hit.option.value;

    const applyClick = () => {
      if (lbl) simulateClickSequence(lbl);
      if (!targetRadio.checked) {
        simulateClickSequence(targetRadio);
        targetRadio.checked = true;
      }
      dispatchInputEvents(targetRadio, ['input', 'change', 'blur']);
    };

    if (useCursor && cursor && cursor.canRender(doc)) {
      await cursor.animateOptionClick(clickTarget, displayLabel, applyClick);
    } else {
      applyClick();
    }

    return {
      filled: true,
      expectedValue: displayLabel,
      message: `Selected radio "${displayLabel}".`
    };
  }

  /**
   * Fill a checkbox only when value is an explicit boolean/yes/no (never for manual consent checkboxes).
   */
  function fillCheckbox(el, value) {
    const nv = norm(value);
    if (nv === 'true' || nv === 'yes' || nv === 'checked' || value === true) {
      el.checked = true;
      dispatchInputEvents(el, ['input', 'change', 'blur']);
      return { filled: true, expectedValue: 'checked', message: 'Checked checkbox.' };
    }
    if (nv === 'false' || nv === 'no' || nv === 'unchecked' || value === false) {
      el.checked = false;
      dispatchInputEvents(el, ['input', 'change', 'blur']);
      return { filled: true, expectedValue: '', message: 'Unchecked checkbox.' };
    }
    return { filled: false, status: 'needs_decision', message: `Checkbox value "${value}" is ambiguous.` };
  }

  /**
   * Synchronous custom combobox fill (retained for sync callers / fast unit tests).
   */
  function fillCustomCombobox(el, value) {
    if (typeof el.focus === 'function') el.focus();
    simulateClickSequence(el);
    setNativeValue(el, value);
    dispatchInputEvents(el, ['input', 'change']);

    const opts = findDropdownOptionNodes(el);
    if (opts.length > 0) {
      const hit = findBestOption(opts, value);
      if (hit && hit.option.node) {
        if (typeof hit.option.node.scrollIntoView === 'function') {
          try { hit.option.node.scrollIntoView({ block: 'nearest' }); } catch (_) {}
        }
        simulateClickSequence(hit.option.node);
        dispatchInputEvents(el, ['change', 'blur']);
        return {
          filled: true,
          expectedValue: hit.option.text,
          message: `Selected custom option "${hit.option.text}" (${hit.reason}).`
        };
      }
      return {
        filled: false,
        status: 'needs_decision',
        message: `Typed "${value}", but no unambiguous option was found in the dropdown list.`
      };
    }

    return {
      filled: true,
      expectedValue: value,
      message: `Entered "${value}" in combobox (verify selection manually if dropdown appears).`
    };
  }

  /**
   * Async custom combobox fill: clicks to open, types, polls for async/portal-rendered listbox
   * options (React, Select2, Choices, MUI, Radix, etc.), and dispatches full pointer+mouse+click.
   */
  async function fillCustomComboboxAsync(el, value, options = {}) {
    const { timeoutMs = 900, intervalMs = 75, useCursor = true } = options;

    if (useCursor && cursor && cursor.canRender(el.ownerDocument)) {
      await cursor.moveToElement(el, `Opening dropdown...`, 260);
    }

    if (typeof el.focus === 'function') el.focus();
    simulateClickSequence(el);
    setNativeValue(el, value);
    dispatchInputEvents(el, ['input', 'change']);
    dispatchKey(el, 'ArrowDown', 40);

    const deadline = Date.now() + timeoutMs;
    let sawOptions = false;
    while (Date.now() <= deadline) {
      const opts = findDropdownOptionNodes(el);
      if (opts.length > 0) {
        sawOptions = true;
        const hit = findBestOption(opts, value);
        if (hit && hit.option.node) {
          if (typeof hit.option.node.scrollIntoView === 'function') {
            try { hit.option.node.scrollIntoView({ block: 'nearest' }); } catch (_) {}
          }
          const clickOpt = () => {
            simulateClickSequence(hit.option.node);
            dispatchInputEvents(el, ['change', 'blur']);
          };
          if (useCursor && cursor && cursor.canRender(el.ownerDocument)) {
            await cursor.animateOptionClick(hit.option.node, hit.option.text, clickOpt);
          } else {
            clickOpt();
          }
          return {
            filled: true,
            expectedValue: hit.option.text,
            message: `Selected custom option "${hit.option.text}" (${hit.reason}).`
          };
        }
      }
      await delay(intervalMs);
    }

    if (sawOptions) {
      return {
        filled: false,
        status: 'needs_decision',
        message: `Typed "${value}", but no unambiguous option was found in the dropdown list.`
      };
    }

    return {
      filled: true,
      expectedValue: value,
      message: `Entered "${value}" in combobox (no dynamic dropdown list detected).`
    };
  }

  /**
   * Attach stored resume PDF to a verified file input using browser-supported DataTransfer.
   * Never bypasses website upload restrictions.
   */
  function fillResumeFile(el, resumeAsset) {
    if (!resumeAsset || !resumeAsset.base64 || !resumeAsset.fileName) {
      return {
        filled: false,
        status: 'needs_decision',
        message: 'No resume PDF uploaded in Options. Please upload it in Options or attach manually.'
      };
    }

    const win = el.ownerDocument && el.ownerDocument.defaultView;
    const DT = (win && win.DataTransfer) || (typeof DataTransfer !== 'undefined' ? DataTransfer : null);
    const FileCtor = (win && win.File) || (typeof File !== 'undefined' ? File : null);
    if (!DT || !FileCtor) {
      return {
        filled: false,
        status: 'unsupported',
        message: 'Programmatic file attachment is not supported in this context. Please upload your resume manually.'
      };
    }

    try {
      const binary = atob(resumeAsset.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const file = new FileCtor([bytes], resumeAsset.fileName, { type: resumeAsset.mimeType || 'application/pdf' });
      const dt = new DT();
      dt.items.add(file);
      el.files = dt.files;
      dispatchInputEvents(el, ['input', 'change']);
      return {
        filled: true,
        expectedValue: resumeAsset.fileName,
        message: `Attached "${resumeAsset.fileName}".`
      };
    } catch (err) {
      return {
        filled: false,
        status: 'manual',
        message: `Browser blocked programmatic resume attachment (${err.message}). Please upload manually.`
      };
    }
  }

  /**
   * Fill a single matched field safely.
   */
  function fillField(match, options = {}) {
    const { overwrite = false, resumeAsset = null, approved = false, runGuard = null } = options;
    const field = match.field;
    const el = field && field.element;

    if (!el || !el.isConnected) {
      return { match, outcome: 'failed_verification', message: 'Field was removed or replaced in DOM before filling.' };
    }

    // Never touch manual fields
    if (match.status === 'manual' || match.action === 'manual') {
      return { match, outcome: 'manual', message: match.reason || 'Manual action required.' };
    }

    // Skip unsupported / not_found
    if (match.status === 'unsupported') {
      return { match, outcome: 'unsupported', message: match.reason || 'Unsupported field.' };
    }
    if (match.status === 'not_found') {
      return { match, outcome: 'not_found', message: match.reason || 'No profile match found.' };
    }

    // Skip review / AI draft unless explicitly approved
    if ((match.action === 'review' || match.action === 'ai_draft' || match.action === 'needs_input') && !approved) {
      return { match, outcome: 'needs_decision', message: match.reason || 'Needs candidate decision.' };
    }

    // Preserve existing value unless overwrite is enabled
    const liveValue = fd.readControlValue(el, field.controlType);
    if (liveValue && !overwrite && !approved) {
      return {
        match,
        outcome: 'already_had_value',
        actualValue: liveValue,
        message: 'Field already had a value (Overwrite disabled).'
      };
    }

    // Handle resume attachment with duplicate-upload guard
    if (match.action === 'upload_resume') {
      const guardKey = `${field.id || field.name || field.uid}`;
      if (runGuard && runGuard.hasUploadedResume(guardKey) && !overwrite) {
        return { match, outcome: 'already_had_value', message: 'Resume already attached in this session.' };
      }
      if (el.files && el.files.length > 0 && !overwrite) {
        return { match, outcome: 'already_had_value', actualValue: el.files[0].name, message: 'Resume file already attached.' };
      }
      const res = fillResumeFile(el, resumeAsset);
      if (res.filled && runGuard) runGuard.markUploadedResume(guardKey);
      return {
        match,
        outcome: res.filled ? (approved ? 'filled_after_approval' : 'attempted') : (res.status || 'failed_verification'),
        expectedValue: res.expectedValue || '',
        message: res.message
      };
    }

    // Prevent filling empty string on action=fill
    const rawTarget = options.overrideValue !== undefined ? options.overrideValue : match.proposedValue;
    if (rawTarget === '' || rawTarget === undefined || rawTarget === null) {
      return { match, outcome: 'needs_decision', message: 'No value available to fill.' };
    }

    const valueToFill = enforceLimits(rawTarget, field);

    try {
      let res;
      if (field.controlType === 'select') {
        res = fillSelect(el, valueToFill);
      } else if (field.controlType === 'radio') {
        res = fillRadio(el, valueToFill);
      } else if (field.controlType === 'checkbox') {
        res = fillCheckbox(el, valueToFill);
      } else if (field.controlType === 'custom-combobox' || field.controlType === 'custom-dropdown') {
        res = fillCustomCombobox(el, valueToFill);
      } else if (field.controlType === 'contenteditable') {
        el.textContent = valueToFill;
        dispatchInputEvents(el, ['input', 'change', 'blur']);
        res = { filled: true, expectedValue: valueToFill, message: 'Inserted approved text.' };
      } else {
        setNativeValue(el, valueToFill);
        dispatchInputEvents(el, ['input', 'change', 'blur']);
        res = { filled: true, expectedValue: valueToFill, message: 'Filled value.' };
      }

      if (!res.filled) {
        return { match, outcome: res.status || 'needs_decision', message: res.message };
      }

      if (runGuard) runGuard.markFilled(field.signature);

      return {
        match,
        outcome: approved ? 'filled_after_approval' : 'attempted',
        expectedValue: res.expectedValue,
        message: res.message
      };
    } catch (err) {
      // One failed field must NEVER stop other fields from being filled
      return { match, outcome: 'failed_verification', message: `Error filling field: ${err.message}` };
    }
  }

  /**
   * Type text in real time (character-by-character for normal inputs, fast natural bursts for long paragraphs)
   * while moving the virtual cursor to the field and firing framework-compatible input events.
   */
  async function typeTextRealtimeAsync(el, value, opts = {}) {
    const { useCursor = true, isContentEditable = false } = opts;
    // Strip any stray markdown bold/italic/heading/backtick syntax before typing into plain form boxes
    const text = String(value || '')
      .replace(/\*\*([\s\S]*?)\*\*/g, '$1')
      .replace(/__([\s\S]*?)__/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/\*\*/g, '');

    if (useCursor && cursor && cursor.canRender(el.ownerDocument)) {
      await cursor.moveToElement(el, 'Typing...', 200);
    }

    if (typeof el.focus === 'function') {
      try { el.focus(); } catch (_) {}
    }
    simulateClickSequence(el);

    // Clear first so overwrite/typing starts cleanly
    if (isContentEditable) el.textContent = '';
    else setNativeValue(el, '');
    dispatchInputEvents(el, ['input']);

    // Adaptive chunk size & delay: char-by-char for short inputs, 3-char bursts for long essays
    const len = text.length;
    const chunkSize = len > 180 ? 4 : len > 60 ? 2 : 1;
    const charDelay = len > 180 ? 14 : len > 60 ? 16 : 22;

    for (let i = chunkSize; i <= len + chunkSize - 1; i += chunkSize) {
      const slice = text.slice(0, Math.min(i, len));
      if (isContentEditable) {
        el.textContent = slice;
      } else {
        setNativeValue(el, slice);
      }
      dispatchInputEvents(el, ['input']);
      if (i < len) {
        await delay(charDelay);
      }
    }

    // Ensure exact final value is committed
    if (isContentEditable) {
      el.textContent = text;
    } else {
      setNativeValue(el, text);
    }
    dispatchInputEvents(el, ['input', 'change', 'blur']);

    if (useCursor && cursor && cursor.canRender(el.ownerDocument)) {
      cursor.setBadge('Typed ✓');
      await delay(90);
    }
  }

  /**
   * Async fill wrapper used by content.js so native <select>, custom dropdowns, Yes/No radios,
   * and text/textarea inputs use animated cursor takeover, real-time typing, and real events.
   */
  async function fillFieldAsync(match, options = {}) {
    const field = match && match.field;
    const el = field && field.element;
    const isSelect = field && field.controlType === 'select';
    const isRadio = field && field.controlType === 'radio';
    const isCustomDropdown = field && (field.controlType === 'custom-combobox' || field.controlType === 'custom-dropdown');
    const isTypeable = field && ['text', 'email', 'tel', 'url', 'number', 'textarea', 'contenteditable'].includes(field.controlType);

    if ((!isSelect && !isRadio && !isCustomDropdown && !isTypeable) || !el || !el.isConnected) {
      return fillField(match, options);
    }

    const { overwrite = false, approved = false, runGuard = null, useCursor = true } = options;
    if (match.status === 'manual' || match.action === 'manual') {
      return { match, outcome: 'manual', message: match.reason || 'Manual action required.' };
    }
    if (match.status === 'unsupported') return { match, outcome: 'unsupported', message: match.reason || 'Unsupported field.' };
    if (match.status === 'not_found') return { match, outcome: 'not_found', message: match.reason || 'No profile match found.' };
    if ((match.action === 'review' || match.action === 'ai_draft' || match.action === 'needs_input') && !approved) {
      return { match, outcome: 'needs_decision', message: match.reason || 'Needs candidate decision.' };
    }

    const liveValue = fd.readControlValue(el, field.controlType);
    if (liveValue && !overwrite && !approved) {
      return { match, outcome: 'already_had_value', actualValue: liveValue, message: 'Field already had a value (Overwrite disabled).' };
    }

    const rawTarget = options.overrideValue !== undefined ? options.overrideValue : match.proposedValue;
    if (rawTarget === '' || rawTarget === undefined || rawTarget === null) {
      return { match, outcome: 'needs_decision', message: 'No value available to fill.' };
    }

    const valueToFill = enforceLimits(rawTarget, field);
    try {
      let res;
      if (isSelect) {
        res = await fillSelectAsync(el, valueToFill, { useCursor });
      } else if (isRadio) {
        res = await fillRadioAsync(el, valueToFill, { useCursor });
      } else if (isCustomDropdown) {
        res = await fillCustomComboboxAsync(el, valueToFill, { ...options, useCursor });
      } else {
        await typeTextRealtimeAsync(el, valueToFill, {
          useCursor,
          isContentEditable: field.controlType === 'contenteditable'
        });
        res = { filled: true, expectedValue: valueToFill, message: 'Typed value in real time.' };
      }

      if (!res.filled) {
        return { match, outcome: res.status || 'needs_decision', message: res.message };
      }
      if (runGuard) runGuard.markFilled(field.signature);
      return {
        match,
        outcome: approved ? 'filled_after_approval' : 'attempted',
        expectedValue: res.expectedValue,
        message: res.message
      };
    } catch (err) {
      return { match, outcome: 'failed_verification', message: `Error filling field: ${err.message}` };
    }
  }

  UJA.fieldFiller = {
    fillField,
    fillFieldAsync,
    fillSelect,
    fillSelectAsync,
    fillRadio,
    fillRadioAsync,
    fillCheckbox,
    fillCustomCombobox,
    fillCustomComboboxAsync,
    typeTextRealtimeAsync,
    fillResumeFile,
    simulateClickSequence,
    findDropdownOptionNodes,
    setNativeValue,
    dispatchInputEvents,
    findBestOption,
    enforceLimits
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.fieldFiller;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
