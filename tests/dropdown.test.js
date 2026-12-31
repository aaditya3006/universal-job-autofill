'use strict';
const assert = require('assert');
const { test } = require('node:test');
const filler = require('../core/fieldFiller');
const { MockElement, MockEvent } = require('./mockForms/mockDom');

global.Event = MockEvent;

test('Selects exact or unambiguous option in native dropdown and rejects missing options', () => {
  const select = new MockElement('select', {
    options: [
      { value: '', textContent: 'Select degree', disabled: false, selected: true },
      { value: 'btech', textContent: 'B.Tech', disabled: false, selected: false },
      { value: 'mtech', textContent: 'M.Tech', disabled: false, selected: false }
    ]
  });

  const ok = filler.fillSelect(select, 'B.Tech');
  assert.strictEqual(ok.filled, true);
  assert.strictEqual(select.value, 'btech');

  const miss = filler.fillSelect(select, 'PhD');
  assert.strictEqual(miss.filled, false);
  assert.strictEqual(miss.status, 'needs_decision');
});

test('Fills custom combobox using aria-controls listbox option', () => {
  const opt1 = new MockElement('li', { 'data-value': 'NIET', textContent: 'NIET' });
  const opt2 = new MockElement('li', { 'data-value': 'IIT', textContent: 'IIT Delhi' });
  const listbox = new MockElement('ul', { id: 'univ-list' });
  listbox.querySelectorAll = () => [opt1, opt2];

  const doc = {
    getElementById: (id) => (id === 'univ-list' ? listbox : null),
    querySelector: () => null
  };

  const combo = new MockElement('input', { role: 'combobox', 'aria-controls': 'univ-list', ownerDocument: doc });
  const res = filler.fillCustomCombobox(combo, 'NIET');
  assert.strictEqual(res.filled, true);
  assert.strictEqual(opt1.clicked, true);
  assert.strictEqual(opt2.clicked, false);
});

test('Selects matching radio button option', () => {
  const r1 = new MockElement('input', { type: 'radio', name: 'relocate', value: 'Yes' });
  const r2 = new MockElement('input', { type: 'radio', name: 'relocate', value: 'No' });
  const doc = {
    querySelectorAll: () => [r1, r2]
  };
  r1.ownerDocument = doc;
  r2.ownerDocument = doc;

  const res = filler.fillRadio(r1, 'Yes');
  assert.strictEqual(res.filled, true);
  assert.strictEqual(r1.checked, true);
  assert.strictEqual(r2.checked, false);
});

test('Async custom combobox waits for portal-rendered options and clicks matching option with mouse sequence', async () => {
  let rendered = false;
  const optIndia = new MockElement('li', { 'data-value': 'IN', textContent: 'India' });
  const optIndonesia = new MockElement('li', { 'data-value': 'ID', textContent: 'Indonesia' });
  const listbox = new MockElement('ul', { id: 'country-list' });
  listbox.querySelectorAll = () => (rendered ? [optIndonesia, optIndia] : []);

  const doc = {
    getElementById: () => null,
    querySelectorAll: (sel) => (sel === '[role="listbox"]' && rendered ? [listbox] : [])
  };

  const combo = new MockElement('input', { role: 'combobox', ownerDocument: doc });
  setTimeout(() => { rendered = true; }, 40);

  const res = await filler.fillCustomComboboxAsync(combo, 'India', { timeoutMs: 400, intervalMs: 25 });
  assert.strictEqual(res.filled, true);
  assert.strictEqual(optIndia.clicked, true);
  assert.ok(optIndia.events.includes('mousedown'));
  assert.ok(optIndia.events.includes('pointerdown'));
  assert.strictEqual(optIndonesia.clicked, false);
});

test('Radio Yes/No clicks associated label for styled buttons', () => {
  const yesRadio = new MockElement('input', { type: 'radio', id: 'auth_yes', name: 'auth', value: 'Yes' });
  const noRadio = new MockElement('input', { type: 'radio', id: 'auth_no', name: 'auth', value: 'No' });
  const yesLabel = new MockElement('label', { for: 'auth_yes', textContent: 'Yes' });
  yesLabel.onClick = () => { yesRadio.checked = true; };

  const doc = {
    querySelectorAll: () => [yesRadio, noRadio],
    querySelector: (sel) => (sel === 'label[for="auth_yes"]' ? yesLabel : null)
  };
  yesRadio.ownerDocument = doc;
  noRadio.ownerDocument = doc;

  const res = filler.fillRadio(yesRadio, 'Yes');
  assert.strictEqual(res.filled, true);
  assert.strictEqual(yesLabel.clicked, true);
  assert.strictEqual(yesRadio.checked, true);
});

test('Matches technical MCQ options with punctuation accurately (C++ vs C, O(log n) vs O(n))', () => {
  const mcqOptions = [
    { value: 'c', label: 'C', disabled: false },
    { value: 'cpp', label: 'C++', disabled: false },
    { value: 'cs', label: 'C#', disabled: false }
  ];
  const cppHit = filler.findBestOption(mcqOptions, 'C++');
  assert.strictEqual(cppHit.option.value, 'cpp');

  const bigOOptions = [
    { value: 'o1', text: 'O(1)', disabled: false },
    { value: 'ologn', text: 'O(log n)', disabled: false },
    { value: 'on', text: 'O(n)', disabled: false }
  ];
  const bigOHit = filler.findBestOption(bigOOptions, 'O(log n)');
  assert.strictEqual(bigOHit.option.value, 'ologn');
});

test('Extracts real MCQ question text inside custom MCQ card instead of category tag', () => {
  const fd = require('../core/fieldDetector');
  const tagNode = new MockElement('p', { textContent: 'DSA • Time Complexity' });
  const qNode = new MockElement('h3', { textContent: '1. What is the worst-case time complexity of searching in a balanced BST?' });
  const radio = new MockElement('input', { type: 'radio', name: 'q1', value: 'O(log n)' });
  const card = new MockElement('div', { className: 'mcq-card' });
  card.querySelectorAll = (sel) => {
    if (sel.includes('input[type="radio"]')) return [radio];
    return [tagNode, qNode];
  };
  radio.parentElement = card;
  radio.closest = () => card;

  const label = fd.getRadioGroupLabel(radio);
  assert.strictEqual(label, '1. What is the worst-case time complexity of searching in a balanced BST?');
});

test('Never matches "BA" when filling Bachelor of Technology / Bachelor\'s Degree', () => {
  const degreeOpts = [
    { value: 'ba', text: 'BA', disabled: false },
    { value: 'btech', text: 'B.Tech', disabled: false },
    { value: 'ma', text: 'MA', disabled: false }
  ];
  const hit = filler.findBestOption(degreeOpts, "Bachelor's Degree");
  assert.strictEqual(hit.option.value, 'btech');
});

test('Selects best affirmative option when multiple "Yes, ..." relocation options exist', () => {
  const relocateSelect = new MockElement('select', {
    options: [
      { value: '', textContent: 'Select an option', disabled: true, selected: true },
      { value: 'yes_anywhere', textContent: 'Yes, anywhere in India', disabled: false, selected: false },
      { value: 'yes_state', textContent: 'Yes, within my current state/region', disabled: false, selected: false },
      { value: 'yes_international', textContent: 'Yes, open to international relocation', disabled: false, selected: false },
      { value: 'no_local', textContent: 'No, looking for local roles only', disabled: false, selected: false }
    ]
  });

  const res = filler.fillSelect(relocateSelect, 'Yes');
  assert.strictEqual(res.filled, true);
  assert.strictEqual(relocateSelect.value, 'yes_anywhere');
});

test('Matches semantic synonyms for education level, work mode, and notice period', async () => {
  const eduSelect = new MockElement('select', {
    options: [
      { value: '', textContent: 'Select education level', disabled: true, selected: true },
      { value: 'diploma', textContent: 'Diploma', disabled: false, selected: false },
      { value: 'bachelors', textContent: "Bachelor's Degree", disabled: false, selected: false },
      { value: 'masters', textContent: "Master's Degree", disabled: false, selected: false }
    ]
  });
  const eduRes = await filler.fillSelectAsync(eduSelect, 'B.Tech', { useCursor: true });
  assert.strictEqual(eduRes.filled, true);
  assert.strictEqual(eduSelect.value, 'bachelors');

  const workModeSelect = new MockElement('select', {
    options: [
      { value: '', textContent: 'Select work mode', disabled: true, selected: true },
      { value: 'onsite', textContent: 'Work from office (On-site)', disabled: false, selected: false },
      { value: 'hybrid', textContent: 'Hybrid', disabled: false, selected: false },
      { value: 'remote', textContent: 'Remote (Work from home)', disabled: false, selected: false }
    ]
  });
  const wmRes = await filler.fillSelectAsync(workModeSelect, 'WFH', { useCursor: true });
  assert.strictEqual(wmRes.filled, true);
  assert.strictEqual(workModeSelect.value, 'remote');

  const noticeSelect = new MockElement('select', {
    options: [
      { value: '', textContent: 'Select notice period', disabled: true, selected: true },
      { value: 'immediate', textContent: 'Immediate joiner', disabled: false, selected: false },
      { value: '30_days', textContent: '30 days', disabled: false, selected: false }
    ]
  });
  const nRes = await filler.fillSelectAsync(noticeSelect, 'Immediate', { useCursor: true });
  assert.strictEqual(nRes.filled, true);
  assert.strictEqual(noticeSelect.value, 'immediate');
});

test('Ignores inputs nested inside a hidden ancestor container', () => {
  const fd = require('../core/fieldDetector');
  const hiddenParent = new MockElement('div', { className: 'form-group hidden' });
  hiddenParent.classList = { contains: (c) => c === 'hidden' };
  const childInput = new MockElement('input', { type: 'text', name: 'gender_self_describe' });
  childInput.parentElement = hiddenParent;
  assert.strictEqual(fd.isElementVisible(childInput), false);
});

test('Detects styled Yes/No radio buttons hidden via CSS when their label is visible', () => {
  const fd = require('../core/fieldDetector');
  const visibleLabel = new MockElement('label', { for: 'shiftYes', textContent: 'Yes' });
  const doc = {
    querySelector: (sel) => (sel === 'label[for="shiftYes"]' ? visibleLabel : null),
    defaultView: {
      getComputedStyle: (el) => ({
        display: el === radio ? 'none' : 'flex',
        visibility: 'visible',
        opacity: '1'
      })
    }
  };
  const radio = new MockElement('input', { type: 'radio', id: 'shiftYes', name: 'night_shifts', value: 'yes', ownerDocument: doc });
  assert.strictEqual(fd.isElementVisible(radio), true);
});

test('Matches travel, shift preference, and noticePeriod NA fallback to availability', () => {
  const fm = require('../core/fieldMatcher');
  const profile = {
    candidateProfile: {
      careerPreferences: {
        noticePeriod: 'NA',
        availability: 'Available immediately for internships and open to full-time opportunities.',
        willingToTravel: 'Yes',
        willingToWorkNightOrRotationalShifts: 'Yes'
      }
    }
  };

  const shiftMatch = fm.matchField({
    uid: '1', label: 'Are you comfortable working in night/rotational shifts?',
    controlType: 'radio', name: 'night_shifts', id: 'shiftYes', section: '', placeholder: '', helpText: ''
  }, profile);
  assert.strictEqual(shiftMatch.status, 'ready');
  assert.strictEqual(shiftMatch.proposedValue, 'Yes');

  const travelMatch = fm.matchField({
    uid: '2', label: 'Are you open to occasional work travel?',
    controlType: 'radio', name: 'open_to_travel', id: 'travelYes', section: '', placeholder: '', helpText: ''
  }, profile);
  assert.strictEqual(travelMatch.status, 'ready');
  assert.strictEqual(travelMatch.proposedValue, 'Yes');

  const noticeMatch = fm.matchField({
    uid: '3', label: 'Notice period / Availability',
    controlType: 'select', name: 'notice_period', id: 'notice', section: '', placeholder: '', helpText: ''
  }, profile);
  assert.strictEqual(noticeMatch.status, 'ready');
  assert.ok(noticeMatch.proposedValue.toLowerCase().includes('immediate'));

  const noticeSelect = new MockElement('select', {
    options: [
      { value: '', textContent: 'Select notice period', disabled: true, selected: true },
      { value: 'immediate', textContent: 'Immediate joiner', disabled: false, selected: false },
      { value: '30_days', textContent: '30 days', disabled: false, selected: false }
    ]
  });
  const filled = filler.fillSelect(noticeSelect, noticeMatch.proposedValue);
  assert.strictEqual(filled.filled, true);
  assert.strictEqual(noticeSelect.value, 'immediate');
});

test('fillRadioAsync clicks associated styled label for Yes/No question', async () => {
  const yesRadio = new MockElement('input', { type: 'radio', id: 'shiftYes', name: 'night_shifts', value: 'yes' });
  const noRadio = new MockElement('input', { type: 'radio', id: 'shiftNo', name: 'night_shifts', value: 'no' });
  const yesLabel = new MockElement('label', { for: 'shiftYes', textContent: 'Yes' });
  yesLabel.onClick = () => { yesRadio.checked = true; };

  const doc = {
    querySelectorAll: () => [yesRadio, noRadio],
    querySelector: (sel) => (sel === 'label[for="shiftYes"]' ? yesLabel : null)
  };
  yesRadio.ownerDocument = doc;
  noRadio.ownerDocument = doc;

  const res = await filler.fillRadioAsync(yesRadio, 'Yes', { useCursor: true });
  assert.strictEqual(res.filled, true);
  assert.strictEqual(yesLabel.clicked, true);
  assert.strictEqual(yesRadio.checked, true);
});

test('Matches technical MCQ options with punctuation accurately (C++ vs C, O(log n) vs O(n))', () => {
  const mcqOptions = [
    { value: 'c', label: 'C', disabled: false },
    { value: 'cpp', label: 'C++', disabled: false },
    { value: 'cs', label: 'C#', disabled: false }
  ];
  const cppHit = filler.findBestOption(mcqOptions, 'C++');
  assert.strictEqual(cppHit.option.value, 'cpp');

  const bigOOptions = [
    { value: 'o1', text: 'O(1)', disabled: false },
    { value: 'ologn', text: 'O(log n)', disabled: false },
    { value: 'on', text: 'O(n)', disabled: false }
  ];
  const bigOHit = filler.findBestOption(bigOOptions, 'O(log n)');
  assert.strictEqual(bigOHit.option.value, 'ologn');
});

test('Extracts real MCQ question text inside custom MCQ card instead of category tag', () => {
  const fd = require('../core/fieldDetector');
  const tagNode = new MockElement('p', { textContent: 'DSA • Time Complexity' });
  const qNode = new MockElement('h3', { textContent: '1. What is the worst-case time complexity of searching in a balanced BST?' });
  const radio = new MockElement('input', { type: 'radio', name: 'q1', value: 'O(log n)' });
  const card = new MockElement('div', { className: 'mcq-card' });
  card.querySelectorAll = (sel) => {
    if (sel.includes('input[type="radio"]')) return [radio];
    return [tagNode, qNode];
  };
  radio.parentElement = card;
  radio.closest = () => card;

  const label = fd.getRadioGroupLabel(radio);
  assert.strictEqual(label, '1. What is the worst-case time complexity of searching in a balanced BST?');
});

test('Never matches "BA" when filling Bachelor of Technology / Bachelor\'s Degree', () => {
  const degreeOpts = [
    { value: 'ba', text: 'BA', disabled: false },
    { value: 'btech', text: 'B.Tech', disabled: false },
    { value: 'ma', text: 'MA', disabled: false }
  ];
  const hit = filler.findBestOption(degreeOpts, "Bachelor's Degree");
  assert.strictEqual(hit.option.value, 'btech');
});
