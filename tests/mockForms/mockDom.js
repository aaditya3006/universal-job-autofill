/**
 * Minimal zero-dependency mock DOM helper for Node.js unit tests.
 */
'use strict';

class MockEvent {
  constructor(type, opts = {}) {
    this.type = type;
    this.bubbles = !!opts.bubbles;
    this.cancelable = !!opts.cancelable;
  }
}

class MockElement {
  constructor(tagName, attrs = {}) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.attrs = { ...attrs };
    this.id = attrs.id || '';
    this.type = attrs.type || '';
    this.value = attrs.value !== undefined ? String(attrs.value) : '';
    this.checked = !!attrs.checked;
    this.disabled = !!attrs.disabled;
    this.required = !!attrs.required;
    this.multiple = !!attrs.multiple;
    this.textContent = attrs.textContent || '';
    this.options = attrs.options || [];
    this.selectedIndex = attrs.selectedIndex !== undefined ? attrs.selectedIndex : 0;
    this._value = attrs.value !== undefined ? String(attrs.value) : '';
    this.files = attrs.files || [];
    this.isConnected = attrs.isConnected !== undefined ? attrs.isConnected : true;
    this.events = [];
    this.ownerDocument = attrs.ownerDocument || null;
    this.parentElement = null;
    this.children = [];
    this.className = attrs.className || '';
    this.clicked = false;
  }

  get value() {
    return this._value;
  }
  set value(val) {
    this._value = String(val);
    if (this.tagName === 'SELECT' && Array.isArray(this.options)) {
      const idx = this.options.findIndex((o) => String(o.value) === this._value);
      if (idx >= 0) this.selectedIndex = idx;
    }
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }
  setAttribute(name, val) { this.attrs[name] = String(val); }
  dispatchEvent(ev) { this.events.push(ev.type); return true; }
  click() { this.clicked = true; if (this.onClick) this.onClick(); }
  closest() { return null; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  get selectedOptions() {
    return this.options.filter((o) => o.selected);
  }
}

function makeSampleProfile() {
  return {
    candidateProfile: {
      personal: {
        firstName: 'TestFirst',
        lastName: 'TestLast',
        fullName: 'TestFirst TestLast',
        middleName: '',
        title: 'Mr.',
        email: 'candidate@example.com',
        phone: '+919876543210',
        currentLocation: 'Greater Noida',
        linkedin: 'https://linkedin.com/in/example',
        github: 'https://github.com/example'
      },
      education: [
        {
          degree: 'B.Tech',
          branch: 'Computer Science',
          university: 'NIET',
          cgpa: '8.01',
          graduationYear: '2027',
          startDate: '2023-08'
        },
        {
          degree: 'XII',
          schoolName: 'Sample Senior Secondary School',
          percentage: '90%',
          graduationYear: '2023'
        }
      ],
      workExperience: [
        {
          company: 'Acme Tech',
          title: 'Software Intern',
          employmentType: 'Internship',
          location: 'Remote',
          startDate: '2025-05-01',
          endDate: '2025-07-31',
          responsibilities: 'Built internal web tools.'
        }
      ],
      skills: ['JavaScript', 'HTML', 'CSS', 'Node.js'],
      projects: [{ name: 'Autofill Tool', description: 'Chrome MV3 utility', technologies: ['JS'] }],
      certifications: [{ name: 'Cloud Foundations', issuer: 'ExampleOrg' }],
      achievements: [],
      languages: [{ name: 'English', proficiency: 'Fluent' }],
      careerPreferences: {
        expectedCTC: '₹6,00,000 annually',
        currentCTC: ''
      },
      workAuthorization: {},
      employmentRestrictions: {},
      professionalSummary: 'Final-year CS student focused on web engineering.',
      interviewAnswers: {}
    },
    applicationContext: {
      companyName: 'ExampleCorp',
      jobTitle: 'Software Engineer',
      jobDescription: 'Build web applications with JavaScript.',
      answersForThisApplication: {}
    },
    questionBank: [
      {
        key: 'consentAndDeclarations',
        label: 'Consent, declarations and certifications',
        aliases: ['Terms and conditions', 'I agree', 'Declaration', 'Accuracy certification'],
        valuePath: 'applicationContext.answersForThisApplication',
        status: 'manual',
        note: 'Candidate must personally read and complete these fields.'
      }
    ],
    automationGuidance: {
      autofillOnlyWhen: ['The portal field clearly matches a known profile field.'],
      alwaysAskBeforeFilling: ['Company-specific referral source'],
      alwaysManual: ['Electronic signatures', 'Consent checkboxes', 'Terms and conditions']
    }
  };
}

module.exports = { MockEvent, MockElement, makeSampleProfile };
