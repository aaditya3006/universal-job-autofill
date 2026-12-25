'use strict';
const assert = require('assert');
const { test } = require('node:test');
const pm = require('../core/profileManager');
const fm = require('../core/fieldMatcher');
const { makeSampleProfile } = require('./mockForms/mockDom');

const profile = makeSampleProfile();

test('Validates universal profile JSON and blocks unsafe payloads', () => {
  const valid = pm.validateProfile(JSON.stringify(profile));
  assert.strictEqual(valid.valid, true);

  const bad = pm.validateProfile(JSON.stringify({
    candidateProfile: { personal: { firstName: '<script>alert(1)</script>' } }
  }));
  assert.strictEqual(bad.valid, false);

  const proto = pm.validateProfile('{"candidateProfile":{},"__proto__":{"polluted":true}}');
  assert.strictEqual(proto.valid, false);
});

test('Matches split names vs full name accurately and ignores referrer/company names', () => {
  const first = fm.matchField({ label: 'First Name', controlType: 'text', autocomplete: 'given-name' }, profile);
  assert.strictEqual(first.status, 'ready');
  assert.strictEqual(first.proposedValue, 'TestFirst');

  const last = fm.matchField({ label: 'Surname', controlType: 'text' }, profile);
  assert.strictEqual(last.proposedValue, 'TestLast');

  const full = fm.matchField({ label: 'Full Name', controlType: 'text' }, profile);
  assert.strictEqual(full.proposedValue, 'TestFirst TestLast');

  const referrer = fm.matchField({ label: 'Referrer Name', controlType: 'text' }, profile);
  assert.notStrictEqual(referrer.proposedValue, 'TestFirst TestLast');
  assert.notStrictEqual(referrer.proposedValue, 'TestFirst');

  const company = fm.matchField({ label: 'Company Name', controlType: 'text', section: 'Work Experience' }, profile);
  assert.strictEqual(company.proposedValue, 'Acme Tech');
});

test('Matches email, phone (no double country code), LinkedIn, GitHub, and location', () => {
  const email = fm.matchField({ label: 'Email Address', controlType: 'email', autocomplete: 'email' }, profile);
  assert.strictEqual(email.proposedValue, 'candidate@example.com');

  const phone10 = fm.matchField({ label: 'Phone', controlType: 'tel', placeholder: '10-digit mobile number' }, profile);
  assert.strictEqual(phone10.proposedValue, '9876543210');

  const phoneIntl = fm.matchField({ label: 'Phone', controlType: 'tel', placeholder: '+91 ...' }, profile);
  assert.strictEqual(phoneIntl.proposedValue, '+919876543210');

  const gh = fm.matchField({ label: 'GitHub', controlType: 'url' }, profile);
  assert.strictEqual(gh.proposedValue, 'https://github.com/example');

  const li = fm.matchField({ label: 'LinkedIn', controlType: 'url' }, profile);
  assert.strictEqual(li.proposedValue, 'https://linkedin.com/in/example');

  const loc = fm.matchField({ label: 'Current Location', controlType: 'text' }, profile);
  assert.strictEqual(loc.proposedValue, 'Greater Noida');
});

test('Protects against salary pay-period mismatch and missing current CTC', () => {
  const expectedAnnual = fm.matchField({ label: 'Expected CTC (Annual)', controlType: 'text' }, profile);
  assert.strictEqual(expectedAnnual.status, 'ready');
  assert.strictEqual(expectedAnnual.proposedValue, '₹6,00,000 annually');

  const expectedMonthly = fm.matchField({ label: 'Expected Salary per month', controlType: 'text' }, profile);
  assert.strictEqual(expectedMonthly.status, 'needs_decision');

  const currentMissing = fm.matchField({ label: 'Current CTC', controlType: 'text' }, profile);
  assert.strictEqual(currentMissing.status, 'needs_decision');
  assert.strictEqual(currentMissing.proposedValue, '');
});

test('Converts date formats without changing meaning', () => {
  assert.strictEqual(fm.formatDateValue('2025-05-01', 'DD/MM/YYYY'), '01/05/2025');
  assert.strictEqual(fm.formatDateValue('2025-05-01', 'MM/YYYY'), '05/2025');
  assert.strictEqual(fm.formatDateValue('2025-05-01', 'YYYY-MM'), '2025-05');
  assert.strictEqual(fm.formatDateValue('2027', 'YYYY'), '2027');
});

test('Marks consent, declarations, signatures, demographics, and DOB as manual', () => {
  assert.strictEqual(fm.matchField({ label: 'I agree to the Terms and Conditions', controlType: 'checkbox' }, profile).status, 'manual');
  assert.strictEqual(fm.matchField({ label: 'Electronic Signature', controlType: 'text' }, profile).status, 'manual');
  assert.strictEqual(fm.matchField({ label: 'Gender', controlType: 'select' }, profile).status, 'manual');
  assert.strictEqual(fm.matchField({ label: 'Date of Birth', controlType: 'date' }, profile).status, 'manual');
});

test('Flags open-ended questions for approval/AI draft and keeps sensitive facts out of AI', () => {
  const open = fm.matchField({ label: 'Why do you want to join our company?', controlType: 'textarea' }, profile);
  assert.strictEqual(open.status, 'needs_decision');
  assert.strictEqual(open.action, 'ai_draft');

  const safe = pm.getSafeFactsForAI(profile);
  const serialized = JSON.stringify(safe);
  assert.strictEqual(serialized.includes('candidate@example.com'), false);
  assert.strictEqual(serialized.includes('9876543210'), false);
});

test('Flags referral source and work authorization for review', () => {
  const ref = fm.matchField({ label: 'How did you hear about us?', controlType: 'select' }, profile);
  assert.strictEqual(ref.status, 'needs_decision');
  assert.strictEqual(ref.action, 'review');

  const auth = fm.matchField({ label: 'Are you legally authorized to work?', controlType: 'radio' }, profile);
  assert.strictEqual(auth.status, 'needs_decision');
  assert.strictEqual(auth.action, 'review');
});

test('Distinguishes university from high school and returns unsupported for unknown file input', () => {
  const uni = fm.matchField({ label: 'University', controlType: 'text', section: 'Education', blockType: 'education', blockIndex: 0 }, profile);
  assert.strictEqual(uni.proposedValue, 'NIET');

  const school = fm.matchField({ label: 'High School Name', controlType: 'text', section: 'Education', blockType: 'education', blockIndex: 1 }, profile);
  assert.strictEqual(school.proposedValue, 'Sample Senior Secondary School');

  const otherFile = fm.matchField({ label: 'Upload Transcript', controlType: 'file' }, profile);
  assert.strictEqual(otherFile.status, 'unsupported');
});

test('Distinguishes Address Line 1 and Address Line 2 and supports learned custom fields', () => {
  const line1 = fm.matchField({ label: 'Address Line 1', controlType: 'text' }, profile);
  const line2 = fm.matchField({ label: 'Address Line 2', controlType: 'text' }, profile);
  assert.strictEqual(line1.key, 'address');
  assert.strictEqual(line2.key, 'addressLine2');

  let updated = pm.addOrUpdateLearnedField(profile, {
    label: 'Address Line 2',
    key: 'addressLine2',
    value: 'Sector Alpha 2',
    valuePath: 'candidateProfile.personal.address.line2',
    aliases: ['Address Line 2']
  });

  const line2After = fm.matchField({ label: 'Address Line 2', controlType: 'text' }, updated);
  assert.strictEqual(line2After.status, 'ready');
  assert.strictEqual(line2After.proposedValue, 'Sector Alpha 2');
});
