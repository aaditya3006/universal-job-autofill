/**
 * cursorAgent.js
 * Visual in-page virtual cursor controller that "takes control" during autofill:
 * - Smoothly glides a visible cursor overlay to each dropdown/field
 * - Highlights the target field with a subtle focus ring
 * - Shows a live action badge (e.g., Selecting "Bachelor's Degree"...)
 * - For native <select> elements: opens a synced visual dropdown menu overlay,
 *   moves the cursor down to the matching option, highlights & clicks it with a ripple,
 *   then applies the real selection via the caller callback.
 * - For custom dropdowns/comboboxes: moves the cursor to the real rendered option node,
 *   highlights & clicks it with a ripple.
 * - Safely no-ops in non-DOM / Node unit-test environments.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});

  let cursorEl = null;
  let badgeEl = null;
  let highlightEl = null;
  let menuEl = null;
  let currentX = 120;
  let currentY = 120;
  let cleanupTimer = null;

  function canRender(doc) {
    return Boolean(
      doc &&
      doc.body &&
      typeof doc.createElement === 'function' &&
      typeof doc.getElementById === 'function' &&
      doc.defaultView &&
      typeof doc.defaultView.requestAnimationFrame === 'function'
    );
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function ensureStyles(doc) {
    if (doc.getElementById('uja-cursor-styles')) return;
    const style = doc.createElement('style');
    style.id = 'uja-cursor-styles';
    style.textContent = `
      #uja-virtual-cursor {
        position: fixed;
        top: 0;
        left: 0;
        width: 26px;
        height: 26px;
        pointer-events: none;
        z-index: 2147483647;
        transform: translate(-100px, -100px);
        transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease;
        filter: drop-shadow(0 3px 8px rgba(15, 23, 42, 0.35));
      }
      #uja-virtual-cursor .uja-cursor-badge {
        position: absolute;
        left: 24px;
        top: -28px;
        background: #0f172a;
        color: #f8fafc;
        border: 1px solid #3b82f6;
        border-radius: 6px;
        padding: 3px 8px;
        font: 600 11px/1.25 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        white-space: nowrap;
        max-width: 220px;
        overflow: hidden;
        text-overflow: ellipsis;
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.28);
      }
      .uja-cursor-ripple {
        position: fixed;
        width: 14px;
        height: 14px;
        border-radius: 999px;
        border: 2px solid #2563eb;
        background: rgba(37, 99, 235, 0.25);
        pointer-events: none;
        z-index: 2147483646;
        transform: translate(-50%, -50%) scale(0.6);
        animation: uja-ripple-anim 380ms ease-out forwards;
      }
      @keyframes uja-ripple-anim {
        0% { transform: translate(-50%, -50%) scale(0.5); opacity: 0.95; }
        100% { transform: translate(-50%, -50%) scale(2.8); opacity: 0; }
      }
      #uja-field-highlight {
        position: fixed;
        pointer-events: none;
        z-index: 2147483644;
        border: 2px solid #2563eb;
        border-radius: 8px;
        box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.18);
        transition: all 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease;
        opacity: 0;
      }
      #uja-select-preview {
        position: fixed;
        z-index: 2147483645;
        background: #ffffff;
        border: 1px solid #2563eb;
        border-radius: 8px;
        box-shadow: 0 12px 28px rgba(15, 23, 42, 0.22);
        padding: 4px;
        pointer-events: none;
        max-height: 240px;
        overflow-y: auto;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        font-size: 13px;
        color: #111827;
      }
      #uja-select-preview .uja-opt {
        padding: 7px 10px;
        border-radius: 5px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        transition: background-color 120ms ease, color 120ms ease;
      }
      #uja-select-preview .uja-opt.uja-opt-disabled {
        color: #9ca3af;
      }
      #uja-select-preview .uja-opt.uja-opt-active {
        background: #2563eb;
        color: #ffffff;
        font-weight: 600;
      }
    `;
    (doc.head || doc.documentElement).appendChild(style);
  }

  function ensureElements(doc) {
    if (cleanupTimer) {
      clearTimeout(cleanupTimer);
      cleanupTimer = null;
    }
    ensureStyles(doc);

    if (!highlightEl || !highlightEl.isConnected) {
      highlightEl = doc.createElement('div');
      highlightEl.id = 'uja-field-highlight';
      doc.body.appendChild(highlightEl);
    }

    if (!cursorEl || !cursorEl.isConnected) {
      cursorEl = doc.createElement('div');
      cursorEl.id = 'uja-virtual-cursor';
      cursorEl.innerHTML = `
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M5 3L19 12L12.5 13.5L9.5 20L5 3Z" fill="#2563eb" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>
        </svg>
        <div class="uja-cursor-badge">Taking control...</div>
      `;
      badgeEl = cursorEl.querySelector('.uja-cursor-badge');
      cursorEl.style.transform = `translate(${currentX}px, ${currentY}px)`;
      cursorEl.style.opacity = '1';
      doc.body.appendChild(cursorEl);
    } else {
      cursorEl.style.opacity = '1';
      badgeEl = cursorEl.querySelector('.uja-cursor-badge');
    }
  }

  function setBadge(text) {
    if (badgeEl) badgeEl.textContent = text;
  }

  function highlightRect(rect) {
    if (!highlightEl || !rect) return;
    highlightEl.style.left = `${Math.max(0, rect.left - 3)}px`;
    highlightEl.style.top = `${Math.max(0, rect.top - 3)}px`;
    highlightEl.style.width = `${Math.max(10, rect.width + 6)}px`;
    highlightEl.style.height = `${Math.max(10, rect.height + 6)}px`;
    highlightEl.style.opacity = '1';
  }

  function clearHighlight() {
    if (highlightEl) highlightEl.style.opacity = '0';
  }

  async function spawnRipple(doc, x, y) {
    if (!canRender(doc)) return;
    const ripple = doc.createElement('div');
    ripple.className = 'uja-cursor-ripple';
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    doc.body.appendChild(ripple);
    await delay(140);
    setTimeout(() => {
      if (ripple.parentNode) ripple.parentNode.removeChild(ripple);
    }, 320);
  }

  async function moveToPoint(doc, x, y, durationMs = 300) {
    ensureElements(doc);
    cursorEl.style.transition = `transform ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease`;
    currentX = x;
    currentY = y;
    cursorEl.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    await delay(durationMs + 30);
  }

  async function moveToElement(el, label, durationMs = 300) {
    removeSelectPreview();
    if (!el || !el.ownerDocument || !canRender(el.ownerDocument)) return null;
    if (typeof el.getBoundingClientRect !== 'function') return null;

    if (typeof el.scrollIntoView === 'function') {
      try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
      await delay(110);
    }

    const rect = el.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;

    ensureElements(el.ownerDocument);
    if (label) setBadge(label);
    highlightRect(rect);
    const targetX = rect.left + Math.min(rect.width * 0.5, Math.max(12, rect.width - 14));
    const targetY = rect.top + rect.height / 2;
    await moveToPoint(el.ownerDocument, targetX, targetY, durationMs);
    return rect;
  }

  function removeSelectPreview() {
    if (menuEl && menuEl.parentNode) {
      menuEl.parentNode.removeChild(menuEl);
    }
    menuEl = null;
  }

  /**
   * Visually animate opening a native <select>, gliding the cursor down to the target option,
   * clicking it with a ripple, and then running applySelectionFn().
   */
  async function animateSelectChoice(el, options, targetOption, applySelectionFn) {
    const doc = el && el.ownerDocument;
    if (!canRender(doc) || typeof el.getBoundingClientRect !== 'function') {
      if (typeof applySelectionFn === 'function') applySelectionFn();
      return;
    }

    const targetLabel = (targetOption && (targetOption.text || targetOption.value)) || '';
    const rect = await moveToElement(el, `Opening dropdown...`, 280);
    if (typeof el.focus === 'function') {
      try { el.focus(); } catch (_) {}
    }

    if (rect) {
      await spawnRipple(doc, currentX, currentY);
    }

    // Build visual dropdown replica directly under the native <select>
    removeSelectPreview();
    if (rect && Array.isArray(options) && options.length > 0) {
      const win = doc.defaultView;
      const preview = doc.createElement('div');
      preview.id = 'uja-select-preview';
      preview.style.left = `${rect.left}px`;
      preview.style.width = `${Math.max(rect.width, 180)}px`;

      const spaceBelow = win.innerHeight - rect.bottom - 12;
      const estimatedHeight = Math.min(240, options.length * 32 + 10);
      if (spaceBelow < estimatedHeight && rect.top > estimatedHeight) {
        preview.style.top = `${Math.max(8, rect.top - estimatedHeight - 4)}px`;
      } else {
        preview.style.top = `${rect.bottom + 4}px`;
      }

      let activeOptNode = null;
      for (const opt of options) {
        const item = doc.createElement('div');
        item.className = 'uja-opt' + (opt.disabled ? ' uja-opt-disabled' : '');
        item.textContent = opt.text || opt.value || '';
        const isMatch = targetOption && opt.value === targetOption.value && (opt.text || '') === (targetOption.text || '');
        if (isMatch) activeOptNode = item;
        preview.appendChild(item);
      }

      doc.body.appendChild(preview);
      menuEl = preview;

      if (activeOptNode) {
        setBadge(`Choosing "${targetLabel}"`);
        if (typeof activeOptNode.scrollIntoView === 'function') {
          try { activeOptNode.scrollIntoView({ block: 'nearest' }); } catch (_) {}
        }
        await delay(90);
        const optRect = activeOptNode.getBoundingClientRect();
        await moveToPoint(doc, optRect.left + Math.min(optRect.width * 0.5, 110), optRect.top + optRect.height / 2, 260);
        activeOptNode.classList.add('uja-opt-active');
        await spawnRipple(doc, currentX, currentY);
        await delay(140);
      } else {
        await delay(160);
      }
    }

    if (typeof applySelectionFn === 'function') applySelectionFn();
    removeSelectPreview();
    setBadge(`Selected "${targetLabel}" ✓`);
    await delay(160);
  }

  /**
   * Visually move the cursor to a custom dropdown option DOM node, ripple-click it, and run applyClickFn().
   */
  async function animateOptionClick(optionEl, optionText, applyClickFn) {
    const doc = optionEl && optionEl.ownerDocument;
    if (!canRender(doc) || typeof optionEl.getBoundingClientRect !== 'function') {
      if (typeof applyClickFn === 'function') applyClickFn();
      return;
    }

    await moveToElement(optionEl, `Choosing "${optionText}"`, 260);
    await spawnRipple(doc, currentX, currentY);
    if (typeof applyClickFn === 'function') applyClickFn();
    setBadge(`Selected "${optionText}" ✓`);
    await delay(150);
  }

  function finish(doc, delayMs = 700) {
    removeSelectPreview();
    clearHighlight();
    if (!cursorEl) return;
    if (cleanupTimer) clearTimeout(cleanupTimer);
    cleanupTimer = setTimeout(() => {
      if (cursorEl) {
        cursorEl.style.opacity = '0';
        setTimeout(() => {
          removeSelectPreview();
          if (cursorEl && cursorEl.parentNode) cursorEl.parentNode.removeChild(cursorEl);
          if (highlightEl && highlightEl.parentNode) highlightEl.parentNode.removeChild(highlightEl);
          cursorEl = null;
          badgeEl = null;
          highlightEl = null;
        }, 240);
      }
    }, delayMs);
  }

  UJA.cursorAgent = {
    canRender,
    moveToElement,
    animateSelectChoice,
    animateOptionClick,
    setBadge,
    finish,
    removeSelectPreview
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.cursorAgent;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
