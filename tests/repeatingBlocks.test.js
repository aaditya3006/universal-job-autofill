'use strict';
const assert = require('assert');
const { test } = require('node:test');
const dd = require('../core/duplicateDetector');
const { makeSampleProfile } = require('./mockForms/mockDom');

const profile = makeSampleProfile();

test('Detects duplicate education entries on second run', () => {
  const existingFields = [
    { blockType: 'education', blockIndex: 0, label: 'University', currentValue: 'NIET' },
    { blockType: 'education', blockIndex: 0, label: 'Degree', currentValue: 'B.Tech' },
    { blockType: 'education', blockIndex: 0, label: 'Graduation Year', currentValue: '2027' }
  ];

  const diff = dd.findMissingEntries(existingFields, 'education', profile.candidateProfile.education);
  assert.strictEqual(diff.existingCount, 1);
  assert.strictEqual(diff.skippedDuplicates.length, 1);
  assert.strictEqual(diff.missing.length, 1);
  assert.strictEqual(diff.missing[0].degree, 'XII');
});

test('Detects duplicate work experience entries on second run', () => {
  const existingFields = [
    { blockType: 'workExperience', blockIndex: 0, label: 'Company Name', currentValue: 'Acme Tech' },
    { blockType: 'workExperience', blockIndex: 0, label: 'Job Title', currentValue: 'Software Intern' },
    { blockType: 'workExperience', blockIndex: 0, label: 'Start Date', currentValue: '2025-05-01' }
  ];

  const diff = dd.findMissingEntries(existingFields, 'workExperience', profile.candidateProfile.workExperience);
  assert.strictEqual(diff.skippedDuplicates.length, 1);
  assert.strictEqual(diff.missing.length, 0);
});

test('RunGuard prevents duplicate resume upload in same session', () => {
  const guard = dd.createRunGuard();
  assert.strictEqual(guard.hasUploadedResume('resume'), false);
  guard.markUploadedResume('resume');
  assert.strictEqual(guard.hasUploadedResume('resume'), true);
});
