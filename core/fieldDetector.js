/**
 * fieldDetector.js
 * Discovers visible form controls and extracts accessible metadata using stable attributes first.
 * Identifies section context, repeating block index, custom dropdowns, submit buttons (to avoid),
 * and sensitive/manual controls.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});

  const CONTROL_SELECTOR = [
    'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"])',
    'textarea',
    'select',
    '[role="combobox"]',
    '[role="listbox"]',
    '[contenteditable="true"]'
  ].join(', ');

  const SUBMIT_OR_NAV_PATTERN = /\b(submit|apply|next|continue|save\s*(and|&)\s*continue|finish|review\s*(and|&)\s*submit|send\s*application)\b/i;

  function cleanText(str) {
    return (str || '').replace(/\s+/g, ' ').replace(/\*/g, '').trim();
  }

  /**
   * Check whether a hidden native radio/checkbox has a visible associated <label> (styled toggle button).
   */
  function getVisibleAssociatedLabel(el) {
    if (!el || !el.ownerDocument) return null;
    const win = el.ownerDocument.defaultView;
    const isVisibleNode = (node) => {
      if (!node || node.nodeType !== 1 || node.hidden) return false;
      if (node.classList && typeof node.classList.contains === 'function' && node.classList.contains('hidden')) return false;
      const st = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle(node) : null;
      if (st && (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0')) return false;
      return true;
    };

    if (el.id && typeof el.ownerDocument.querySelector === 'function') {
      const explicit = el.ownerDocument.querySelector(`label[for="${escapeAttr(el.id)}"]`);
      if (explicit && isVisibleNode(explicit)) return explicit;
    }
    const wrapping = el.closest && el.closest('label');
    if (wrapping && isVisibleNode(wrapping)) return wrapping;
    return null;
  }

  function isElementVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.disabled || el.type === 'hidden') return false;
    const tag = (el.tagName || '').toUpperCase();
    const type = (el.getAttribute && el.getAttribute('type') || '').toLowerCase();
    const isStyledToggle = tag === 'INPUT' && (type === 'radio' || type === 'checkbox');

    const win = el.ownerDocument && el.ownerDocument.defaultView;
    let curr = el;
    while (curr && curr.nodeType === 1) {
      if (curr.hidden) return false;
      if (typeof curr.getAttribute === 'function' && curr.getAttribute('aria-hidden') === 'true') {
        return false;
      }
      if (curr.classList && typeof curr.classList.contains === 'function' && curr.classList.contains('hidden')) {
        return false;
      }
      const style = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle(curr) : null;
      if (style) {
        const hiddenSelf = style.display === 'none' || style.visibility === 'hidden' || (curr === el && style.opacity === '0');
        if (hiddenSelf) {
          // Styled Yes/No radio buttons hide the <input type="radio"> itself while keeping its <label> visible
          if (curr === el && isStyledToggle && getVisibleAssociatedLabel(el)) {
            curr = curr.parentElement;
            continue;
          }
          return false;
        }
      }
      curr = curr.parentElement;
    }
    return true;
  }

  /**
   * Resolve aria-labelledby or aria-describedby element text.
   */
  function getReferencedText(el, attrName) {
    const ids = (el.getAttribute(attrName) || '').trim();
    if (!ids || !el.ownerDocument) return '';
    return ids
      .split(/\s+/)
      .map((id) => {
        const ref = el.ownerDocument.getElementById(id);
        return ref ? cleanText(ref.textContent) : '';
      })
      .filter(Boolean)
      .join(' ');
  }

  /**
   * Detect ephemeral/auto-generated DOM IDs (e.g. React 18/19 useId like "_r_1r_", ":r2:", or UUIDs).
   * These must NEVER be used as saved profile field labels, keys, or aliases.
   */
  function isEphemeralId(str) {
    const s = String(str || '').trim();
    if (!s) return true;
    // React 18/19 useId patterns: :r1:, _r_1r_, _r_27_, :ra:, etc.
    if (/^[_:]+r[_a-z0-9]{1,8}[_:]*$/i.test(s)) return true;
    // Generic auto-generated numeric/UUID IDs
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true;
    if (/^(input|select|field|el|mui|radix|downshift)[-_]?\d+$/i.test(s)) return true;
    // Generic placeholder IDs used by component libraries (e.g. Zoho Lyte "inputId")
    if (/^(input|select|field|text|dropdown|combo|control|widget)(id|name|box|el)?$/i.test(s)) return true;
    // Zoho Recruit / ATS generated numeric IDs (e.g. rec-form_33873000000003149, 33873000000135037_1)
    if (/^rec-form[-_]\d+$/i.test(s)) return true;
    if (/^\d{8,}(_\d+)?$/.test(s)) return true;
    if (/^field[-_\s]?\d+$/i.test(s)) return true;
    return false;
  }

  /**
   * Detect whether a <select> is a Month or Year dropdown by inspecting its options.
   */
  function detectSelectTemporalKind(options) {
    if (!Array.isArray(options) || options.length < 4) return '';
    const monthNames = new Set([
      'january', 'february', 'march', 'april', 'may', 'june',
      'july', 'august', 'september', 'october', 'november', 'december',
      'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec'
    ]);
    let monthHits = 0;
    let yearHits = 0;
    for (const opt of options) {
      const txt = String((opt && (opt.text || opt.label || opt.value)) || '').trim().toLowerCase();
      if (monthNames.has(txt)) monthHits++;
      if (/^(19|20)\d{2}$/.test(txt)) yearHits++;
    }
    if (monthHits >= 6) return 'Month';
    if (yearHits >= 5) return 'Year';
    return '';
  }

  /**
   * Walk up a few parent wrappers to find a short visual group label directly preceding the control
   * (e.g., "From" or "To" placed above a pair of Month + Year <select> dropdowns).
   */
  function getNearbyVisualLabel(el) {
    let curr = el;
    for (let depth = 0; depth < 6 && curr && curr.nodeType === 1; depth++) {
      let prev = curr.previousElementSibling;
      let hops = 0;
      while (prev && hops < 3) {
        const tag = (prev.tagName || '').toUpperCase();
        if (['LABEL', 'SPAN', 'DIV', 'P', 'LEGEND', 'H3', 'H4', 'H5', 'H6', 'STRONG', 'CRUX-LABEL', 'LYTE-LABEL'].includes(tag)) {
          // Skip containers that hold form controls themselves
          const hasControls = prev.querySelector && prev.querySelector('input, select, textarea');
          if (!hasControls) {
            const txt = cleanText(prev.textContent);
            if (txt && txt.length >= 2 && txt.length <= 65 && !/^(clear|collapse|delete\d*|add\s*more|browse|none|-none-|₹|\(\+\d+\))$/i.test(txt)) {
              return txt;
            }
          }
        }
        prev = prev.previousElementSibling;
        hops++;
      }
      curr = curr.parentElement;
    }
    return '';
  }

  /**
   * Find associated <label> text for a control across standard HTML and ATS/custom web components
   * (including Zoho Recruit's crux- and lyte- wrappers and crc-form-row containers).
   */
  function getLabelText(el) {
    const doc = el.ownerDocument;
    if (el.id && doc) {
      const explicit = doc.querySelector(`label[for="${escapeAttr(el.id)}"]`);
      if (explicit) return cleanText(explicit.textContent);
    }
    const wrapping = el.closest && el.closest('label');
    if (wrapping) {
      const clone = wrapping.cloneNode(true);
      clone.querySelectorAll('input, select, textarea, button').forEach((n) => n.remove());
      const txt = cleanText(clone.textContent);
      if (txt) return txt;
    }

    // Check explicit label data attributes
    if (el.getAttribute) {
      const dataLbl = el.getAttribute('data-label') || el.getAttribute('data-field-label') || el.getAttribute('data-placeholder') || '';
      const cleaned = cleanText(dataLbl);
      if (cleaned && cleaned.length >= 2 && cleaned.length <= 80 && !/^-none-$/i.test(cleaned)) {
        return cleaned;
      }
    }

    // For checkboxes, check immediate next sibling text (e.g. "Currently pursuing", "I currently work here")
    const type = (el.getAttribute && el.getAttribute('type') || '').toLowerCase();
    if (type === 'checkbox') {
      if (el.nextElementSibling) {
        const sibTxt = cleanText(el.nextElementSibling.textContent);
        if (sibTxt && sibTxt.length >= 2 && sibTxt.length <= 80) return sibTxt;
      }
      if (el.parentElement && el.parentElement.querySelectorAll) {
        const sameInputs = el.parentElement.querySelectorAll('input:not([type="hidden"]), textarea, select').length;
        if (sameInputs === 1) {
          const clone = el.parentElement.cloneNode(true);
          if (clone.querySelectorAll) clone.querySelectorAll('input, select, textarea, button').forEach((n) => n.remove());
          const pTxt = cleanText(clone.textContent);
          if (pTxt && pTxt.length >= 2 && pTxt.length <= 80) return pTxt;
        }
      }
      // Never walk up to a multi-field section container for a checkbox
      return '';
    }

    // Check nearest SINGLE-field form-group / ATS row container (never hijack a whole section's first label!)
    const rowSelector = [
      '.field', '.form-group', '.form-field', '[data-field]', '.input-group', 'td', 'li',
      '.crc-form-row', '.zc-field', '.form-row', '.field-row', '.rec-field', '.lyteField',
      '.lyte-field', '.crc-rec-form-field',
      'crux-text-component', 'crux-email-component', 'crux-phone-component',
      'crux-picklist-component', 'crux-textarea-component', 'crux-checkbox-component',
      'crux-number-component', 'lyte-input', 'lyte-dropdown'
    ].join(', ');
    const labelSelector = 'label, .label, .field-label, .crc-form-label, .zc-label, .lyteLabel, crux-label, legend';

    let curr = el;
    for (let i = 0; i < 4 && curr && curr.closest; i++) {
      const container = curr.closest(rowSelector);
      if (!container) break;
      // Guard: stop walking up if this container holds more than 2 controls (it's a whole section/block, not a single field!)
      const controlCount = container.querySelectorAll
        ? container.querySelectorAll('input:not([type="hidden"]):not([type="button"]):not([type="submit"]), textarea, select').length
        : 1;
      if (controlCount > 2) break;
      const lbl = container.querySelector && container.querySelector(labelSelector);
      if (lbl && !lbl.contains(el)) {
        const txt = cleanText(lbl.textContent);
        if (txt && txt.length >= 2 && txt.length <= 80 && !/^-none-$/i.test(txt)) {
          return txt;
        }
      }
      curr = container.parentElement;
    }

    // Fallback to nearby visual label above/beside the control
    return getNearbyVisualLabel(el);
  }

  /**
   * Extract the group question label for a radio button group (e.g. "Are you open to occasional work travel?"
   * or "1. What is the worst-case time complexity...?"), avoiding option labels ("Yes", "O(1)") and category tags.
   */
  function getRadioGroupLabel(el) {
    const radioName = el.getAttribute && el.getAttribute('name');

    // Find the tightest ancestor container that wraps ONLY this radio group (not multiple questions)
    let singleGroupContainer = el.closest && el.closest('fieldset, .field, .form-group, .form-field, [data-field], .input-group, .question, .question-card, .mcq-card');
    if (!singleGroupContainer && el.parentElement) {
      let curr = el.parentElement;
      for (let depth = 0; depth < 5 && curr && curr.nodeType === 1 && curr.tagName !== 'FORM' && curr.tagName !== 'BODY'; depth++) {
        if (radioName && curr.querySelectorAll) {
          const allRadios = Array.from(curr.querySelectorAll('input[type="radio"]'));
          const distinctNames = new Set(allRadios.map((r) => r.getAttribute('name') || ''));
          if (distinctNames.size === 1 && allRadios.length >= 2) {
            singleGroupContainer = curr;
          } else if (distinctNames.size > 1) {
            break;
          }
        }
        curr = curr.parentElement;
      }
    }

    if (singleGroupContainer && typeof singleGroupContainer.querySelectorAll === 'function') {
      const candidates = singleGroupContainer.querySelectorAll(
        'legend, h1, h2, h3, h4, h5, h6, p, .question-title, .question-text, .prompt, .field-label, .label, label'
      );
      let best = '';
      for (const node of candidates) {
        const forAttr = typeof node.getAttribute === 'function' ? node.getAttribute('for') : '';
        if (forAttr) continue;
        if (node.contains && node.contains(el)) continue;
        if (node.querySelector && node.querySelector('input[type="radio"]')) continue;
        const txt = cleanText(node.textContent);
        if (!txt || txt.length < 4 || txt.length > 400) continue;
        // Prefer actual questions (contains '?', starts with number, or longer text) over short category tags like "DSA • Time Complexity"
        if (txt.includes('?') || /^\d+[\.)]\s+/.test(txt)) return txt;
        if (!best || txt.length > best.length) best = txt;
      }
      if (best) return best;
    }

    return getNearbyVisualLabel(el);
  }

  function escapeAttr(val) {
    return String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  /**
   * Find nearest section heading (fieldset legend, h1-h6, section title) for contextual disambiguation.
   */
  function getSectionContext(el) {
    let curr = el;
    while (curr && curr.nodeType === 1) {
      if (curr.tagName === 'FIELDSET') {
        const legend = curr.querySelector('legend');
        if (legend) return cleanText(legend.textContent);
      }
      const dataSection = curr.getAttribute && (curr.getAttribute('data-section') || curr.getAttribute('data-automation-id'));
      if (dataSection && /(education|experience|employment|work|skill|certif|language|project|personal|contact|address|salary|consent|disclosure|declaration|reference|referral)/i.test(dataSection)) {
        return cleanText(dataSection.replace(/[-_]/g, ' '));
      }
      // Look at preceding heading siblings
      let prev = curr.previousElementSibling;
      let hops = 0;
      while (prev && hops < 4) {
        if (/^H[1-6]$/.test(prev.tagName)) {
          return cleanText(prev.textContent);
        }
        prev = prev.previousElementSibling;
        hops++;
      }
      curr = curr.parentElement;
    }
    return '';
  }

  /**
   * Detect repeating block index (e.g., education[0], education[1], workExperience[0]).
   */
  function getRepeatingBlockInfo(el) {
    const block = el.closest && el.closest(
      '[data-block-type], [data-repeat-index], .education-entry, .experience-entry, .work-entry, .certification-entry, .language-entry, .repeating-block, fieldset'
    );
    if (!block) return { blockType: '', blockIndex: 0, blockElement: null };

    const explicitType = (block.getAttribute('data-block-type') || '').toLowerCase();
    const className = (block.className || '').toString().toLowerCase();
    const sectionText = getSectionContext(el).toLowerCase();
    const combined = `${explicitType} ${className} ${sectionText}`;

    let blockType = '';
    if (/education|academic|school|college|university/.test(combined)) blockType = 'education';
    else if (/experience|employment|work\s*history|career/.test(combined)) blockType = 'workExperience';
    else if (/certif|license/.test(combined)) blockType = 'certifications';
    else if (/language/.test(combined)) blockType = 'languages';
    else if (/project/.test(combined)) blockType = 'projects';

    let blockIndex = 0;
    const explicitIdx = block.getAttribute('data-repeat-index');
    if (explicitIdx !== null && /^\d+$/.test(explicitIdx)) {
      blockIndex = Number(explicitIdx);
    } else if (blockType && block.parentElement) {
      const siblings = Array.from(block.parentElement.children).filter((sib) => {
        const sType = (sib.getAttribute('data-block-type') || '').toLowerCase();
        const sCls = (sib.className || '').toString().toLowerCase();
        return sType === explicitType && (
          (blockType === 'education' && /education|academic/.test(`${sType} ${sCls}`)) ||
          (blockType === 'workExperience' && /experience|employment|work/.test(`${sType} ${sCls}`)) ||
          (blockType === 'certifications' && /certif/.test(`${sType} ${sCls}`)) ||
          (blockType === 'languages' && /language/.test(`${sType} ${sCls}`)) ||
          (blockType === 'projects' && /project/.test(`${sType} ${sCls}`))
        );
      });
      const idx = siblings.indexOf(block);
      if (idx >= 0) blockIndex = idx;
    }

    // Fallback: detect _1, _2, _3 repeating suffix on ATS IDs (e.g. Zoho Recruit) or Workday "Education 2" / "Work Experience 1" headings
    if (blockIndex === 0) {
      const elId = (el.id || el.getAttribute && el.getAttribute('name') || '').trim();
      const suffixMatch = elId.match(/_([1-9]\d*)$/);
      if (suffixMatch) {
        blockIndex = Number(suffixMatch[1]) - 1;
      } else {
        const headingMatch = sectionText.match(/\b(?:education|work\s*experience|experience)\s+([1-9]\d*)\b/i);
        if (headingMatch) {
          blockIndex = Number(headingMatch[1]) - 1;
        }
      }
    }

    return { blockType, blockIndex, blockElement: block };
  }

  /**
   * Read help text near the input.
   */
  function getHelpText(el) {
    const describedBy = getReferencedText(el, 'aria-describedby');
    if (describedBy) return describedBy;
    const parent = el.parentElement;
    if (parent) {
      const hint = parent.querySelector('.help-text, .hint, .description, small, .form-text');
      if (hint && !hint.contains(el)) return cleanText(hint.textContent);
    }
    return '';
  }

  /**
   * Detect current control kind.
   */
  function classifyControl(el) {
    const tag = (el.tagName || '').toUpperCase();
    const role = (el.getAttribute('role') || '').toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();

    if (tag === 'SELECT') return 'select';
    if (tag === 'TEXTAREA') return 'textarea';
    if (role === 'combobox' || el.getAttribute('aria-autocomplete')) return 'custom-combobox';
    if (role === 'listbox') return 'custom-dropdown';
    if (el.getAttribute('contenteditable') === 'true') return 'contenteditable';
    if (tag === 'INPUT') {
      if (type === 'radio') return 'radio';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'file') return 'file';
      if (type === 'date' || type === 'month' || type === 'week') return type;
      if (type === 'email') return 'email';
      if (type === 'tel') return 'tel';
      if (type === 'url') return 'url';
      if (type === 'number') return 'number';
      if (type === 'password') return 'password';
      return 'text';
    }
    return 'unknown';
  }

  /**
   * Extract radio group options when control is a radio button.
   */
  function getRadioOptions(el) {
    const name = el.getAttribute('name');
    const scope = el.form || el.ownerDocument;
    if (!name || !scope) return [];
    return Array.from(scope.querySelectorAll(`input[type="radio"][name="${escapeAttr(name)}"]`)).map((r) => ({
      value: r.value,
      label: getLabelText(r) || r.getAttribute('aria-label') || r.value,
      checked: !!r.checked,
      element: r
    }));
  }

  /**
   * Extract options from a native <select>.
   */
  function getSelectOptions(el) {
    if (!el || (el.tagName || '').toUpperCase() !== 'SELECT') return [];
    return Array.from(el.options || []).map((opt) => ({
      value: opt.value,
      text: cleanText(opt.textContent),
      selected: !!opt.selected,
      disabled: !!opt.disabled
    }));
  }

  /**
   * Read the current value of a control.
   */
  function readControlValue(el, controlType) {
    if (!el) return '';
    if (controlType === 'checkbox') return el.checked ? 'checked' : '';
    if (controlType === 'radio') {
      const opts = getRadioOptions(el);
      const selected = opts.find((o) => o.checked);
      return selected ? (selected.label || selected.value) : '';
    }
    if (controlType === 'select') {
      if (el.multiple) {
        return Array.from(el.selectedOptions || []).map((o) => cleanText(o.textContent) || o.value).join(', ');
      }
      const opt = el.options && el.options[el.selectedIndex];
      if (!opt || !opt.value) return '';
      return cleanText(opt.textContent) || opt.value;
    }
    if (controlType === 'file') {
      return el.files && el.files.length > 0 ? el.files[0].name : '';
    }
    if (controlType === 'contenteditable') {
      return cleanText(el.textContent);
    }
    return (el.value || '').trim();
  }

  /**
   * Detect date format hint from placeholder, label, helpText, or input type.
   */
  function detectDateFormat(meta) {
    if (meta.controlType === 'date') return 'YYYY-MM-DD';
    if (meta.controlType === 'month') return 'YYYY-MM';
    const combined = `${meta.placeholder} ${meta.helpText} ${meta.label}`.toUpperCase();
    if (/DD\/MM\/YYYY/.test(combined)) return 'DD/MM/YYYY';
    if (/MM\/DD\/YYYY/.test(combined)) return 'MM/DD/YYYY';
    if (/YYYY-MM-DD/.test(combined)) return 'YYYY-MM-DD';
    if (/MM\/YYYY/.test(combined)) return 'MM/YYYY';
    if (/YYYY-MM/.test(combined)) return 'YYYY-MM';
    if (/YYYY/.test(combined) && /(YEAR|GRAD)/.test(combined)) return 'YYYY';
    return '';
  }

  /**
   * Detect character or word limits on textareas/inputs.
   */
  function detectLimits(el, helpText, labelText, placeholder) {
    let maxChars = 0;
    let maxWords = 0;
    const ml = el.getAttribute('maxlength');
    if (ml && /^\d+$/.test(ml)) maxChars = Number(ml);

    const combined = `${helpText || ''} ${labelText || ''} ${placeholder || ''}`;
    const charMatch = combined.match(/(?:max(?:imum)?|up to|limit(?: of)?)\s*(\d+)\s*(?:char|character)/i)
      || combined.match(/\b\d+\s*\/\s*(\d+)\s*(?:char|characters)?\b/i);
    if (!maxChars && charMatch) maxChars = Number(charMatch[1]);

    const wordMatch = combined.match(/(?:max(?:imum)?|up to|limit(?: of)?)\s*(\d+)\s*word/i);
    if (wordMatch) maxWords = Number(wordMatch[1]);

    return { maxChars, maxWords };
  }

  /**
   * Build a stable descriptor for a single field.
   */
  function buildFieldDescriptor(el, index, seenRadioGroups) {
    const controlType = classifyControl(el);
    if (controlType === 'password') return null;

    // Group radio buttons by name so they appear once
    if (controlType === 'radio') {
      const groupName = el.getAttribute('name') || `__radio_${index}`;
      if (seenRadioGroups.has(groupName)) return null;
      seenRadioGroups.add(groupName);
    }

    const labelText = controlType === 'radio'
      ? (getRadioGroupLabel(el) || getLabelText(el))
      : getLabelText(el);
    const ariaLabel = cleanText(el.getAttribute('aria-label'));
    const ariaLabelledBy = getReferencedText(el, 'aria-labelledby');
    const placeholder = cleanText(el.getAttribute('placeholder'));
    const helpText = getHelpText(el);
    const name = (el.getAttribute('name') || '').trim();
    const id = (el.id || '').trim();
    const autocomplete = (el.getAttribute('autocomplete') || '').trim().toLowerCase();
    const section = getSectionContext(el);
    const blockInfo = getRepeatingBlockInfo(el);
    const required = !!(el.required || el.getAttribute('aria-required') === 'true');
    const currentValue = readControlValue(el, controlType);
    const selectOptions = controlType === 'select' ? getSelectOptions(el) : [];
    const temporalKind = controlType === 'select' ? detectSelectTemporalKind(selectOptions) : '';

    const safeName = !isEphemeralId(name) ? name : '';
    const safeId = !isEphemeralId(id) ? id : '';
    let primaryLabel = labelText || ariaLabel || ariaLabelledBy || placeholder || safeName || safeId || '';

    // Combine paired date dropdowns (e.g. "From" + "Month" -> "From Month", "To" + "Year" -> "To Year")
    if (temporalKind) {
      const base = primaryLabel || section || 'Date';
      if (!new RegExp(`\\b${temporalKind}\\b`, 'i').test(base)) {
        primaryLabel = `${base} ${temporalKind}`.trim();
      } else {
        primaryLabel = base;
      }
    }
    if (!primaryLabel) primaryLabel = `Field ${index + 1}`;
    const limits = detectLimits(el, helpText, primaryLabel, placeholder);

    const descriptor = {
      uid: `uja-field-${index}`,
      element: el,
      tag: (el.tagName || '').toLowerCase(),
      controlType,
      label: primaryLabel,
      labelText,
      ariaLabel,
      ariaLabelledBy,
      placeholder,
      helpText,
      name,
      id,
      autocomplete,
      section,
      temporalKind,
      blockType: blockInfo.blockType,
      blockIndex: blockInfo.blockIndex,
      required,
      currentValue,
      hasValue: Boolean(currentValue),
      maxChars: limits.maxChars,
      maxWords: limits.maxWords,
      multiple: !!el.multiple,
      options: controlType === 'select'
        ? selectOptions
        : controlType === 'radio'
          ? getRadioOptions(el)
          : []
    };

    descriptor.dateFormat = detectDateFormat(descriptor);
    descriptor.signature = buildStableSignature(descriptor);
    return descriptor;
  }

  function buildStableSignature(d) {
    return [d.blockType, d.blockIndex, d.controlType, d.name, d.id, d.label].filter(Boolean).join('|').toLowerCase();
  }

  /**
   * Scan a document/container for all visible fillable fields.
   * Explicitly ignores submit/navigation buttons and password inputs.
   */
  function detectFields(rootEl) {
    const scope = rootEl || (typeof document !== 'undefined' ? document : null);
    if (!scope || !scope.querySelectorAll) return [];

    const nodes = Array.from(scope.querySelectorAll(CONTROL_SELECTOR));
    const seenRadioGroups = new Set();
    const fields = [];
    let idx = 0;

    for (const el of nodes) {
      if (!isElementVisible(el)) continue;
      const desc = buildFieldDescriptor(el, idx++, seenRadioGroups);
      if (desc) fields.push(desc);
    }

    return fields;
  }

  /**
   * Identify navigation/submit buttons strictly so the extension can verify it never clicks them.
   */
  function detectForbiddenActionButtons(rootEl) {
    const scope = rootEl || (typeof document !== 'undefined' ? document : null);
    if (!scope || !scope.querySelectorAll) return [];
    return Array.from(scope.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"]'))
      .filter((el) => {
        const text = cleanText(el.textContent || el.value || el.getAttribute('aria-label'));
        return SUBMIT_OR_NAV_PATTERN.test(text);
      });
  }

  /**
   * Detect the current application section/page title for the popup header.
   */
  function detectCurrentSection(rootEl) {
    const scope = rootEl || (typeof document !== 'undefined' ? document : null);
    if (!scope || !scope.querySelector) return 'Application Form';
    const activeStep = scope.querySelector('[aria-current="step"], .step.active, .active-step');
    if (activeStep) return cleanText(activeStep.textContent);
    const heading = scope.querySelector('form h1, form h2, form legend, main h1, main h2, h1, h2');
    if (heading) return cleanText(heading.textContent);
    return 'Application Form';
  }

  UJA.fieldDetector = {
    detectFields,
    detectForbiddenActionButtons,
    detectCurrentSection,
    readControlValue,
    getSelectOptions,
    getRadioOptions,
    classifyControl,
    detectDateFormat,
    detectSelectTemporalKind,
    isEphemeralId,
    isElementVisible,
    getVisibleAssociatedLabel,
    getRadioGroupLabel
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.fieldDetector;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
