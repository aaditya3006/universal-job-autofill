'use strict';
const assert = require('assert');
const { test } = require('node:test');
const verifier = require('../core/fieldVerifier');
const reporter = require('../core/reportManager');
const detector = require('../core/fieldDetector');
const scanner = require('../core/formScanner');
require('../adapters/genericAdapter');
require('../adapters/workdayAdapter');
require('../adapters/greenhouseAdapter');
require('../adapters/leverAdapter');
const { MockElement } = require('./mockForms/mockDom');

test('Verifies persisted values and flags detached elements (framework re-render)', () => {
  const elOk = new MockElement('input', { type: 'text', value: 'TestFirst' });
  const okItem = verifier.verifyFillResult({
    match: { field: { uid: 'u1', label: 'First Name', controlType: 'text', element: elOk }, key: 'firstName' },
    outcome: 'attempted',
    expectedValue: 'TestFirst'
  });
  assert.strictEqual(okItem.status, 'filled_verified');

  const elDetached = new MockElement('input', { type: 'text', value: 'TestFirst', isConnected: false });
  const badItem = verifier.verifyFillResult({
    match: { field: { uid: 'u2', label: 'Last Name', controlType: 'text', element: elDetached }, key: 'lastName' },
    outcome: 'attempted',
    expectedValue: 'TestFirst'
  });
  assert.strictEqual(badItem.status, 'failed_verification');
});

test('Calculates completion percentage from actually verified fields only', () => {
  const report = reporter.buildReport([
    { status: 'filled_verified', label: 'First Name' },
    { status: 'filled_after_approval', label: 'Why join?' },
    { status: 'already_had_value', label: 'Email' },
    { status: 'failed_verification', label: 'University' },
    { status: 'needs_decision', label: 'Expected Salary' },
    { status: 'manual', label: 'Consent' }
  ], { platform: 'Generic HTML Form' });

  // verifiedFilled = 2, already = 1, actionableTotal = 5 => 60%
  assert.strictEqual(report.verifiedFilled, 2);
  assert.strictEqual(report.actionableTotal, 5);
  assert.strictEqual(report.completionPercent, 60);
  assert.strictEqual(report.counts.manual, 1);
  assert.ok(report.manualNotice.includes('1 manual item'));
});

test('Identifies submit/navigation buttons as forbidden so they are never clicked', () => {
  const submitBtn = new MockElement('button', { textContent: 'Submit Application' });
  const nextBtn = new MockElement('button', { textContent: 'Save and Continue' });
  const addEduBtn = new MockElement('button', { textContent: 'Add Education' });
  const scope = { querySelectorAll: () => [submitBtn, nextBtn, addEduBtn] };

  const forbidden = detector.detectForbiddenActionButtons(scope);
  assert.strictEqual(forbidden.length, 2);
});

test('Platform detector reports generic fallback and never fakes live verification', () => {
  const workday = scanner.detectPlatform('https://example.myworkdayjobs.com/job/123', null);
  assert.strictEqual(workday.platformName, 'Workday');
  assert.strictEqual(workday.verificationStatus, 'not_yet_tested');

  const generic = scanner.detectPlatform('https://unknown-company.example/apply', null);
  assert.strictEqual(generic.platformName, 'Generic HTML Form');
  assert.strictEqual(generic.verificationStatus, 'verified_mock');
});

test('Detects ephemeral React IDs and Month/Year dropdown option sets', () => {
  assert.strictEqual(detector.isEphemeralId('_r_1r_'), true);
  assert.strictEqual(detector.isEphemeralId('_r_29_'), true);
  assert.strictEqual(detector.isEphemeralId(':r1:'), true);
  assert.strictEqual(detector.isEphemeralId('first_name'), false);
  assert.strictEqual(detector.isEphemeralId('employment_start_month'), false);

  const monthOpts = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
    .map((m) => ({ text: m, value: m }));
  assert.strictEqual(detector.detectSelectTemporalKind(monthOpts), 'Month');

  const yearOpts = ['2022', '2023', '2024', '2025', '2026', '2027'].map((y) => ({ text: y, value: y }));
  assert.strictEqual(detector.detectSelectTemporalKind(yearOpts), 'Year');
});
