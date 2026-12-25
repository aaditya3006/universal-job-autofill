'use strict';
const assert = require('assert');
const { test } = require('node:test');
const scorer = require('../core/jobScorer');

test('Scores job page by matching skills (including C++, Spring Boot) and profile attributes', () => {
  const profile = {
    candidateProfile: {
      skills: {
        programmingLanguages: ['Java', 'Python', 'C++', 'SQL'],
        javaAndBackend: ['Spring Boot', 'REST APIs'],
        toolsAndPractices: ['Git', 'CI/CD']
      },
      education: [{ degree: 'Bachelor of Technology', fieldOfStudy: 'Computer Science and Engineering', expectedGraduationYear: '2027' }],
      workExperience: [{ jobTitle: 'LLM Post-Trainer', employmentType: 'Internship', workMode: 'Remote' }],
      certifications: [{ name: 'Python Certification' }],
      languages: [{ language: 'English' }],
      workAuthorization: { country: 'India' }
    }
  };

  const jdText = 'Software Engineering Internship (Remote, India). Requirements: Java, Spring Boot, SQL, REST APIs, C++, Git, CI/CD. Pursuing B.Tech in Computer Science (2027). Fluent in English.';
  const res = scorer.scoreJobMatch(jdText, profile, { title: 'SWE Intern', hostname: 'linkedin.com' });

  assert.strictEqual(res.totalSkills, 8);
  assert.strictEqual(res.matchedSkills.length, 7); // all except Python
  assert.ok(res.matchedSkills.includes('C++'));
  assert.ok(res.matchedSkills.includes('CI/CD'));
  assert.ok(res.matchedSkills.includes('Spring Boot'));
  assert.ok(res.chancePercent >= 70);
  assert.strictEqual(res.label, 'Strong Match');
  assert.ok(res.profileBreakdown.length >= 4);
});

test('Returns 0% when page text has no matching skills or profile items', () => {
  const profile = {
    candidateProfile: {
      skills: ['Java', 'Spring Boot'],
      languages: [{ language: 'English' }]
    }
  };
  const res = scorer.scoreJobMatch('Cooking recipe with tomatoes and basil.', profile, { forceScore: true });
  assert.strictEqual(res.matchedSkills.length, 0);
  assert.strictEqual(res.chancePercent, 0);
  assert.strictEqual(res.label, 'Low Match');
});

test('Skips non-job sites like WhatsApp and ignores degree symbol 17°C for skill C', () => {
  const profile = {
    candidateProfile: {
      skills: ['C', 'Java'],
      languages: [{ language: 'English' }]
    }
  };
  const wa = scorer.scoreJobMatch('WhatsApp 17°C Clear Video call', profile, { hostname: 'web.whatsapp.com', pathname: '/' });
  assert.strictEqual(wa.isJobPage, false);

  assert.strictEqual(scorer.termMatches('17°c clear', 'C', '17°C Clear'), false);
  assert.strictEqual(scorer.termMatches('c, c++, java', 'C', 'C, C++, Java'), true);
});
