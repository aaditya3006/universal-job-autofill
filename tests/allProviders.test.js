'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');

// Load adapters onto global.UJA.adapters just like background.js/content.js
global.UJA = global.UJA || {};
require('../adapters/genericAdapter');
require('../adapters/workdayAdapter');
require('../adapters/greenhouseAdapter');
require('../adapters/leverAdapter');
require('../adapters/smartRecruitersAdapter');
require('../adapters/successFactorsAdapter');
require('../adapters/oracleAdapter');
require('../adapters/taleoAdapter');
require('../adapters/customPortalAdapter');

const scanner = require('../core/formScanner');
const fm = require('../core/fieldMatcher');
const ff = require('../core/fieldFiller');
const fv = require('../core/fieldVerifier');
const { MockElement, MockEvent } = require('./mockForms/mockDom');

global.Event = MockEvent;

const masterProfile = {
  schemaVersion: '1.0.0',
  profileType: 'universal_job_application_profile',
  candidateProfile: {
    personal: {
      firstName: 'Aditya',
      lastName: 'Raj',
      fullName: 'Aditya Raj',
      email: '211adityaraj@gmail.com',
      phone: '+91 97710 68761',
      address: { city: 'Greater Noida', state: 'Uttar Pradesh', postalCode: '201308', country: 'India' },
      linkedin: 'https://www.linkedin.com/in/aditya-raj-570469295',
      github: 'https://github.com/aaditya3006'
    },
    education: [
      {
        institution: 'Noida Institute of Engineering and Technology, Greater Noida, UP',
        degree: 'Bachelor of Technology (B.Tech)',
        fieldOfStudy: 'Computer Science and Engineering',
        cgpa: '8.00',
        startYear: '2023',
        expectedGraduationYear: '2027',
        status: 'Pursuing'
      },
      {
        institution: 'Dhanbad Public School, Dhanbad, Jharkhand',
        degree: 'Senior Secondary (Class XII), CBSE',
        result: '70',
        completionYear: '2022'
      },
      {
        institution: 'Nalanda Heritage School, Nalanda, Bihar',
        degree: 'Secondary (Class X), CBSE',
        result: '94',
        completionYear: '2020'
      }
    ],
    workExperience: [
      {
        company: 'Ethara AI',
        jobTitle: 'LLM Post-Trainer Intern',
        location: 'Remote',
        currentlyWorking: 'No',
        startDate: '2025-12',
        endDate: '2026-02',
        description: 'Cleaned, formatted, and checked datasets used in LLM post-training workflows.'
      }
    ],
    careerPreferences: {
      availability: 'Immediate joiner',
      willingToRelocate: 'Yes, anywhere in India',
      workMode: 'Open to any'
    }
  }
};

test('Detects all 9 recruitment platforms accurately', () => {
  const cases = [
    ['https://equifax.wd5.myworkdayjobs.com/en-US/External/job/Software-Engineer', 'workdayAdapter', 'Workday'],
    ['https://boards.greenhouse.io/acme/jobs/12345', 'greenhouseAdapter', 'Greenhouse'],
    ['https://jobs.lever.co/acme/abc-123', 'leverAdapter', 'Lever'],
    ['https://jobs.smartrecruiters.com/Acme/123', 'smartRecruitersAdapter', 'SmartRecruiters'],
    ['https://career5.successfactors.com/career?company=acme', 'successFactorsAdapter', 'SAP SuccessFactors'],
    ['https://fa-euqx-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience', 'oracleAdapter', 'Oracle Recruiting Cloud'],
    ['https://acme.taleo.net/careersection/ex/jobdetail.ftl', 'taleoAdapter', 'Taleo'],
    ['https://deltainfosoft.zohorecruit.in/jobs/Careers/123/apply', 'customPortalAdapter', 'Custom Career Portal'],
    ['https://example.com/form.html', 'genericAdapter', 'Generic HTML Form']
  ];

  for (const [url, expectedKey, expectedName] of cases) {
    const info = scanner.detectPlatform(url, {});
    assert.strictEqual(info.adapterKey, expectedKey, `Expected ${expectedKey} for ${url}, got ${info.adapterKey}`);
    assert.strictEqual(info.platformName, expectedName);
  }
});

test('Workday My Experience fields fill and verify cleanly with Master Profile', async () => {
  const workdayFields = [
    { label: 'Job Title', controlType: 'text', section: 'Work Experience 1', blockType: 'workExperience', blockIndex: 0, expected: 'LLM Post-Trainer Intern' },
    { label: 'Company', controlType: 'text', section: 'Work Experience 1', blockType: 'workExperience', blockIndex: 0, expected: 'Ethara AI' },
    { label: 'Location', controlType: 'text', section: 'Work Experience 1', blockType: 'workExperience', blockIndex: 0, expected: 'Remote' },
    { label: 'From', controlType: 'text', section: 'Work Experience 1', blockType: 'workExperience', blockIndex: 0, placeholder: 'MM/YYYY', dateFormat: 'MM/YYYY', expected: '12/2025' },
    { label: 'To', controlType: 'text', section: 'Work Experience 1', blockType: 'workExperience', blockIndex: 0, placeholder: 'MM/YYYY', dateFormat: 'MM/YYYY', expected: '02/2026' },
    { label: 'Role Description', controlType: 'textarea', section: 'Work Experience 1', blockType: 'workExperience', blockIndex: 0, expectedContains: 'LLM post-training' },
    { label: 'School or University', controlType: 'text', section: 'Education 1', blockType: 'education', blockIndex: 0, expectedContains: 'Noida Institute' },
    { label: 'Degree', controlType: 'select', section: 'Education 1', blockType: 'education', blockIndex: 0, options: [{ value: '', textContent: 'Select One' }, { value: 'ba', textContent: 'BA' }, { value: 'btech', textContent: 'B.Tech' }], expected: 'B.Tech' },
    { label: 'Field of Study', controlType: 'text', section: 'Education 1', blockType: 'education', blockIndex: 0, expected: 'Computer Science and Engineering' },
    { label: 'Overall Result (GPA)', controlType: 'text', section: 'Education 1', blockType: 'education', blockIndex: 0, expected: '8.00' },
    { label: 'From', controlType: 'text', section: 'Education 1', blockType: 'education', blockIndex: 0, placeholder: 'YYYY', dateFormat: 'YYYY', expected: '2023' },
    { label: 'To (Actual or Expected)', controlType: 'text', section: 'Education 1', blockType: 'education', blockIndex: 0, expected: '2027' },
    { label: 'School or University', controlType: 'text', section: 'Education 2', blockType: 'education', blockIndex: 1, expectedContains: 'Dhanbad Public School' },
    { label: 'To (Actual or Expected)', controlType: 'text', section: 'Education 2', blockType: 'education', blockIndex: 1, expected: '2022' },
    { label: 'School or University', controlType: 'text', section: 'Education 3', blockType: 'education', blockIndex: 2, expectedContains: 'Nalanda Heritage School' },
    { label: 'To (Actual or Expected)', controlType: 'text', section: 'Education 3', blockType: 'education', blockIndex: 2, expected: '2020' }
  ];

  for (const spec of workdayFields) {
    const el = spec.controlType === 'select'
      ? new MockElement('select', { options: spec.options })
      : new MockElement(spec.controlType === 'textarea' ? 'textarea' : 'input', { type: 'text', value: '' });

    const field = {
      uid: `wd-${spec.label}-${spec.blockIndex}`,
      element: el,
      label: spec.label,
      controlType: spec.controlType,
      section: spec.section,
      blockType: spec.blockType,
      blockIndex: spec.blockIndex,
      placeholder: spec.placeholder || '',
      helpText: '',
      name: '',
      id: '',
      dateFormat: spec.dateFormat || '',
      signature: `${spec.blockType}|${spec.blockIndex}|${spec.label}`
    };

    const match = fm.matchField(field, masterProfile);
    assert.strictEqual(match.status, 'ready', `Workday field "${spec.section} -> ${spec.label}" status=${match.status} (${match.reason})`);

    const fillRes = await ff.fillFieldAsync(match, { useCursor: false });
    const verified = fv.verifyFillResult(fillRes);
    assert.strictEqual(verified.status, 'filled_verified', `Workday field "${spec.section} -> ${spec.label}" verify=${verified.status} (${verified.reason})`);

    if (spec.expected) assert.strictEqual(verified.actualValue, spec.expected);
    if (spec.expectedContains) assert.ok(verified.actualValue.includes(spec.expectedContains));
  }
});

test('Greenhouse, Lever, SmartRecruiters, Oracle, Taleo, and Zoho Recruit common fields all fill cleanly', async () => {
  const providerFields = [
    { label: 'First Name', controlType: 'text', expected: 'Aditya' },
    { label: 'Last Name', controlType: 'text', expected: 'Raj' },
    { label: 'Full Name', controlType: 'text', expected: 'Aditya Raj' },
    { label: 'Email', controlType: 'email', expected: '211adityaraj@gmail.com' },
    { label: 'Mobile', controlType: 'tel', expected: '+91 97710 68761' },
    { label: 'LinkedIn Profile', controlType: 'url', expectedContains: 'linkedin.com' },
    { label: 'GitHub URL', controlType: 'url', expectedContains: 'github.com' },
    { label: 'City', controlType: 'text', expected: 'Greater Noida' },
    { label: 'Province', controlType: 'text', expected: 'Uttar Pradesh' },
    { label: 'Postal Code', controlType: 'text', expected: '201308' },
    { label: 'Country', controlType: 'text', expected: 'India' },
    { label: 'Willing to relocate?', controlType: 'select', options: [{ value: '', textContent: 'Select' }, { value: 'yes', textContent: 'Yes, anywhere in India' }, { value: 'no', textContent: 'No' }], expected: 'Yes, anywhere in India' },
    { label: 'Work mode preference', controlType: 'select', options: [{ value: '', textContent: 'Select' }, { value: 'remote', textContent: 'Remote' }, { value: 'any', textContent: 'Open to any' }], expected: 'Open to any' },
    { label: 'Notice period / Availability', controlType: 'select', options: [{ value: '', textContent: 'Select' }, { value: 'imm', textContent: 'Immediate joiner' }, { value: '30', textContent: '30 days' }], expected: 'Immediate joiner' },
    { label: 'Currently pursuing', controlType: 'checkbox', section: 'Educational Details', blockType: 'education', blockIndex: 0, expected: 'checked' },
    { label: 'I currently work here', controlType: 'checkbox', section: 'Experience Details', blockType: 'workExperience', blockIndex: 0, expected: '' }
  ];

  for (const spec of providerFields) {
    const el = spec.controlType === 'select'
      ? new MockElement('select', { options: spec.options })
      : new MockElement('input', { type: spec.controlType === 'checkbox' ? 'checkbox' : 'text', value: '', checked: false });

    const field = {
      uid: `prov-${spec.label}`,
      element: el,
      label: spec.label,
      controlType: spec.controlType,
      section: spec.section || 'Application',
      blockType: spec.blockType || '',
      blockIndex: spec.blockIndex || 0,
      placeholder: '',
      helpText: '',
      name: '',
      id: '',
      signature: `prov|${spec.label}`
    };

    const match = fm.matchField(field, masterProfile);
    assert.strictEqual(match.status, 'ready', `Provider field "${spec.label}" status=${match.status} (${match.reason})`);

    const fillRes = await ff.fillFieldAsync(match, { useCursor: false });
    const verified = fv.verifyFillResult(fillRes);
    assert.strictEqual(verified.status, 'filled_verified', `Provider field "${spec.label}" verify=${verified.status} (${verified.reason})`);

    if (spec.expected !== undefined) assert.strictEqual(verified.actualValue, spec.expected);
    if (spec.expectedContains) assert.ok(verified.actualValue.includes(spec.expectedContains));
  }
});
