'use strict';
const assert = require('assert');
const { test } = require('node:test');
const filler = require('../core/fieldFiller');
const gemini = require('../ai/gemini');
const promptBuilder = require('../ai/promptBuilder');
const answerLibrary = require('../ai/answerLibrary');
const { MockElement, MockEvent } = require('./mockForms/mockDom');

global.Event = MockEvent;

test('Fills plain text and enforces maxlength / word limits', () => {
  const input = new MockElement('input', { type: 'text' });
  const res = filler.fillField({
    status: 'ready',
    action: 'fill',
    proposedValue: 'Hello World From Candidate',
    field: { element: input, controlType: 'text', maxChars: 11, signature: 'sig1' }
  });
  assert.strictEqual(res.outcome, 'attempted');
  assert.strictEqual(input.value, 'Hello World');
  assert.ok(input.events.includes('input'));
  assert.ok(input.events.includes('change'));
});

test('Respects existing values when overwrite=false and replaces when overwrite=true', () => {
  const input = new MockElement('input', { type: 'text', value: 'Existing' });
  const match = {
    status: 'ready',
    action: 'fill',
    proposedValue: 'NewValue',
    field: { element: input, controlType: 'text', signature: 'sig2' }
  };

  const skip = filler.fillField(match, { overwrite: false });
  assert.strictEqual(skip.outcome, 'already_had_value');
  assert.strictEqual(input.value, 'Existing');

  const replaced = filler.fillField(match, { overwrite: true });
  assert.strictEqual(replaced.outcome, 'attempted');
  assert.strictEqual(input.value, 'NewValue');
});

test('Never fills manual consent checkboxes', () => {
  const cb = new MockElement('input', { type: 'checkbox', checked: false });
  const res = filler.fillField({
    status: 'manual',
    action: 'manual',
    proposedValue: 'true',
    reason: 'Manual consent required',
    field: { element: cb, controlType: 'checkbox', signature: 'consent1' }
  });
  assert.strictEqual(res.outcome, 'manual');
  assert.strictEqual(cb.checked, false);
});

test('Handles missing Gemini API key and HTTP errors gracefully', async () => {
  const missing = await gemini.generateAnswer({ apiKey: '', prompt: 'Hi' });
  assert.strictEqual(missing.ok, false);
  assert.match(missing.error, /not configured/i);

  const rateLimit = await gemini.generateAnswer({
    apiKey: 'fake-key',
    prompt: 'Hi',
    fetchFn: async () => ({ ok: false, status: 429 })
  });
  assert.strictEqual(rateLimit.ok, false);
  assert.match(rateLimit.error, /429/);

  assert.strictEqual(promptBuilder.isEligibleForGemini('What is your phone number?'), false);
  assert.strictEqual(promptBuilder.isEligibleForGemini('Why do you want to join our company?'), true);
});

test('Isolates company-specific approved answers from other employers', () => {
  const lib = [
    answerLibrary.createAnswerEntry({
      question: 'Why do you want to join our company?',
      answer: 'I admire Acme.',
      companySpecific: true,
      companyName: 'Acme'
    }),
    answerLibrary.createAnswerEntry({
      question: 'What are your strengths?',
      answer: 'Debugging and clear communication.',
      companySpecific: false
    })
  ];

  assert.ok(answerLibrary.findApprovedAnswer(lib, 'Why do you want to join our company?', 'Acme'));
  assert.strictEqual(answerLibrary.findApprovedAnswer(lib, 'Why do you want to join our company?', 'OtherCorp'), null);
  assert.ok(answerLibrary.findApprovedAnswer(lib, 'What are your strengths?', 'OtherCorp'));
});

test('Gemini generateJson parses structured semantic matches and strips markdown fences', async () => {
  const res = await gemini.generateJson({
    apiKey: 'fake-key',
    prompt: 'Match paraphrased fields',
    fetchFn: async () => ({
      ok: true,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: '```json\n[{"uid":"uja-field-1","key":"relocation","value":"Open to moving anywhere nationwide","confidence":0.94,"reason":"Paraphrased relocation question"}]\n```'
            }]
          }
        }]
      })
    })
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(Array.isArray(res.data), true);
  assert.strictEqual(res.data[0].value, 'Open to moving anywhere nationwide');
  assert.strictEqual(res.data[0].confidence, 0.94);

  const missing = await gemini.generateJson({ apiKey: '', prompt: 'test' });
  assert.strictEqual(missing.ok, false);
});

test('typeTextRealtimeAsync types value progressively and fires input/change/blur events', async () => {
  const input = new MockElement('input', { type: 'text', value: '' });
  await filler.typeTextRealtimeAsync(input, 'Aditya', { useCursor: false });
  assert.strictEqual(input.value, 'Aditya');
  assert.ok(input.events.filter((e) => e === 'input').length >= 6);
  assert.ok(input.events.includes('change'));
  assert.ok(input.events.includes('blur'));
});

test('promptBuilder.sanitizeDraft strips markdown bold/bullets and enforces maxChars/maxWords', () => {
  const cleaned = promptBuilder.sanitizeDraft('**AI & Data Workflows:**\n- Built `FastAPI` pipelines and *Spring Boot* APIs.', { maxChars: 60 });
  assert.strictEqual(cleaned.includes('**'), false);
  assert.strictEqual(cleaned.includes('`'), false);
  assert.ok(cleaned.length <= 60);

  const wordLimited = promptBuilder.sanitizeDraft('One two three four five six seven', { maxWords: 4 });
  assert.strictEqual(wordLimited, 'One two three four');
});
