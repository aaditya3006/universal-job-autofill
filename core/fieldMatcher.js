/**
 * fieldMatcher.js
 * Semantic & context-aware matching engine mapping detected form fields to the universal profile JSON.
 *
 * Matching priority:
 *  1. Exact semantic match (questionBank labels / canonical keys)
 *  2. Known alias match (questionBank aliases + curated synonym table)
 *  3. Strong contextual match (section headings + disambiguation guards)
 *  4. Platform-specific mapping (provided by verified adapters)
 *  5. Open-ended written question flagging (for optional Gemini drafting WITH approval)
 *
 * Enforces safety rules:
 *  - Manual items (consent, signatures, declarations, demographic disclosures) are NEVER auto-filled.
 *  - Review items (referral source, prior employment, eligibility, security clearance, ambiguous salary) pause for review.
 *  - Empty strings/arrays in profile are never guessed or converted into "No".
 *  - Never confuses candidate name vs company/referrer, college vs school, current vs expected salary,
 *    internship vs full-time, or job location vs residential address.
 */
(function (root) {
  'use strict';

  const UJA = (root.UJA = root.UJA || {});
  const pm = UJA.profileManager || (typeof require === 'function' ? require('./profileManager') : null);

  function normalize(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Rules that ALWAYS require manual candidate action.
   */
  const MANUAL_PATTERNS = [
    { re: /\b(e\s*signature|electronic\s*signature|digital\s*signature|sign\s*here|signature)\b/i, reason: 'Electronic signature must be completed manually.' },
    { re: /\b(terms\s*(and|&)\s*conditions|privacy\s*policy|i\s*agree|i\s*accept|consent|acknowledge|declaration|certify\s+that|accuracy\s+certification|background\s+check\s+authorization)\b/i, reason: 'Consent, declaration, or terms must be read and accepted manually.' },
    { re: /\b(gender|race|ethnicity|veteran|disability|self\s*identify|demographic|equal\s*opportunity|eeo|hispanic|latino|pronouns)\b/i, reason: 'Voluntary demographic disclosures are always manual.' },
    { re: /\b(date\s*of\s*birth|dob|birth\s*date)\b/i, reason: 'Sensitive personal identifier — please enter or confirm manually.' },
    { re: /\b(pan\s*number|aadhaar|ssn|social\s*security|passport\s*number|national\s*id|government\s*id)\b/i, reason: 'Government ID numbers must be entered manually.' },
    { re: /\b(captcha|type\s+below\s+image\s+text|security\s+code|human\s+verification)\b/i, reason: 'CAPTCHA must be entered manually.' }
  ];

  /**
   * Rules that ALWAYS require candidate review before filling.
   */
  const REVIEW_PATTERNS = [
    { re: /\b(how\s+did\s+you\s+hear|referral\s*source|source\s+of\s+application|where\s+did\s+you\s+find)\b/i, reason: 'Company-specific referral source requires your review.' },
    { re: /\b(previously\s+(employed|worked|applied)|former\s+employee|prior\s+employment|have\s+you\s+ever\s+worked\s+for)\b/i, reason: 'Prior employment or application history with this employer requires your review.' },
    { re: /\b(security\s*clearance|clearance\s*level)\b/i, reason: 'Security clearance requires your review.' },
    { re: /\b(eligibility\s+certification|conflict\s+of\s+interest|relative\s+working|non\s*compete)\b/i, reason: 'Role-specific eligibility or restriction requires your review.' },
    { re: /\b(work\s*authorization|authorized\s+to\s+work|legally\s+authorized|visa\s*sponsorship|require\s+sponsorship)\b/i, reason: 'Work authorization / visa sponsorship requires your review.' }
  ];

  /**
   * Open-ended written questions eligible for optional Gemini drafting (with approval).
   */
  const OPEN_ENDED_PATTERNS = [
    /\btell\s+(us|me)\s+about\s+yourself\b/i,
    /\b(introduce\s+yourself|about\s+yourself|about\s+me)\b/i,
    /\bwhy\s+do\s+you\s+want\s+to\s+join\b/i,
    /\bwhy\s+(are\s+you\s+interested|this\s+role|this\s+position|our\s+company)\b/i,
    /\bwhere\s+do\s+you\s+see\s+yourself\b/i,
    /\bhave\s+you\s+completed\s+any\b.*\bprojects?\b/i,
    /\bshare\s+your\s+(github|project)\b/i,
    /\bdescribe\s+(a\s+)?(technical\s+)?project\b/i,
    /\bwhat\s+are\s+your\s+(greatest\s+)?strengths\b/i,
    /\bcareer\s+goals?\b/i,
    /\bdescribe\s+a\s+(challenge|problem)\s+you\s+solved\b/i,
    /\bcover\s*letter\b/i,
    /\badditional\s+information\b/i,
    /\banything\s+else\s+you\s+would\s+like\b/i
  ];

  /**
   * Canonical field rules mapping normalized label/alias/autocomplete to profile paths.
   * Each rule supports multiple fallback paths so slightly different JSON structures work seamlessly.
   */
  const CANONICAL_RULES = [
    // Names
    {
      key: 'firstName',
      autocomplete: ['given-name'],
      aliases: ['first name', 'given name', 'forename', 'fname', 'candidate first name'],
      paths: ['candidateProfile.personal.firstName', 'candidateProfile.personal.name.first'],
      exclude: /\b(company|employer|manager|referrer|reference|emergency|father|mother|parent|supervisor)\b/i
    },
    {
      key: 'lastName',
      autocomplete: ['family-name'],
      aliases: ['last name', 'surname', 'family name', 'lname', 'candidate last name'],
      paths: ['candidateProfile.personal.lastName', 'candidateProfile.personal.name.last'],
      exclude: /\b(company|employer|manager|referrer|reference|emergency|father|mother|parent|supervisor)\b/i
    },
    {
      key: 'middleName',
      autocomplete: ['additional-name'],
      aliases: ['middle name', 'middle initial', 'mname'],
      paths: ['candidateProfile.personal.middleName', 'candidateProfile.personal.name.middle'],
      exclude: /\b(company|employer|manager|referrer|reference|emergency)\b/i,
      allowEmpty: true
    },
    {
      key: 'fullName',
      autocomplete: ['name'],
      aliases: ['full name', 'your name', 'candidate name', 'legal name', 'applicant name', 'name'],
      paths: ['candidateProfile.personal.fullName', 'candidateProfile.personal.name.full'],
      computed: (profile) => {
        const p = pm.getByPath(profile, 'candidateProfile.personal') || {};
        return p.fullName || [p.firstName, p.lastName].filter(Boolean).join(' ');
      },
      exclude: /\b(company|employer|organization|school|college|university|institution|manager|referrer|reference|emergency|father|mother|parent|supervisor|project|file|degree|course|job|role|position|title)\b/i
    },
    {
      key: 'gender',
      aliases: ['gender', 'sex', 'gender identity'],
      paths: ['candidateProfile.personal.gender', 'candidateProfile.demographics.gender', 'candidateProfile.personal.sex'],
      exclude: /\b(self\s*describe|please\s*specify)\b/i
    },
    {
      key: 'titlePrefix',
      autocomplete: ['honorific-prefix'],
      aliases: ['salutation', 'prefix', 'honorific', 'title mr ms'],
      paths: ['candidateProfile.personal.title', 'candidateProfile.personal.salutation'],
      exclude: /\b(job|role|position|degree|project|course)\b/i
    },
    // Contact
    {
      key: 'email',
      autocomplete: ['email'],
      inputTypes: ['email'],
      aliases: ['email', 'email address', 'e mail', 'e mail address', 'mail id', 'personal email'],
      paths: ['candidateProfile.personal.email', 'candidateProfile.personal.contact.email'],
      exclude: /\b(referrer|reference|manager|supervisor|company|emergency|work\s+email\s+of)\b/i
    },
    {
      key: 'phone',
      autocomplete: ['tel', 'tel-national'],
      inputTypes: ['tel'],
      aliases: ['phone', 'phone number', 'mobile', 'mobile number', 'contact number', 'telephone', 'tel', 'cell phone', 'whatsapp'],
      paths: ['candidateProfile.personal.phone', 'candidateProfile.personal.mobile', 'candidateProfile.personal.contact.phone'],
      exclude: /\b(referrer|reference|manager|supervisor|company|emergency)\b/i,
      transform: 'phone'
    },
    {
      key: 'countryCode',
      autocomplete: ['tel-country-code'],
      aliases: ['country code', 'dial code', 'phone code', 'isd code'],
      paths: ['candidateProfile.personal.countryCode', 'candidateProfile.personal.contact.countryCode']
    },
    // Links
    {
      key: 'linkedin',
      aliases: ['linkedin', 'linkedin url', 'linkedin profile', 'linkedin profile url'],
      paths: ['candidateProfile.personal.linkedin', 'candidateProfile.personal.links.linkedin', 'candidateProfile.personal.socialLinks.linkedin']
    },
    {
      key: 'github',
      aliases: ['github', 'github url', 'github profile', 'github profile url'],
      paths: ['candidateProfile.personal.github', 'candidateProfile.personal.links.github', 'candidateProfile.personal.socialLinks.github']
    },
    {
      key: 'portfolio',
      aliases: ['portfolio', 'portfolio url', 'personal website', 'website', 'website url', 'blog'],
      paths: ['candidateProfile.personal.portfolio', 'candidateProfile.personal.website', 'candidateProfile.personal.links.portfolio'],
      exclude: /\b(company\s*website)\b/i
    },
    // Location (guarded against job location)
    {
      key: 'currentLocation',
      autocomplete: ['address-level2'],
      aliases: ['current location', 'current city', 'city', 'location', 'residing city', 'city of residence', 'town'],
      paths: [
        'candidateProfile.personal.currentLocation',
        'candidateProfile.personal.city',
        'candidateProfile.personal.address.city'
      ],
      exclude: /\b(job\s*location|work\s*location|preferred\s*location|office\s*location|company\s*location|school\s*location|university\s*location)\b/i
    },
    {
      key: 'preferredLocation',
      aliases: ['preferred location', 'preferred job location', 'preferred work location', 'desired location', 'location preference'],
      paths: [
        'candidateProfile.careerPreferences.preferredLocation',
        'candidateProfile.careerPreferences.preferredLocations[0]'
      ]
    },
    {
      key: 'state',
      autocomplete: ['address-level1'],
      aliases: ['state', 'province', 'region', 'state province'],
      paths: ['candidateProfile.personal.state', 'candidateProfile.personal.address.state']
    },
    {
      key: 'country',
      autocomplete: ['country', 'country-name'],
      aliases: ['country', 'country of residence', 'nation'],
      paths: ['candidateProfile.personal.country', 'candidateProfile.personal.address.country']
    },
    {
      key: 'postalCode',
      autocomplete: ['postal-code'],
      aliases: ['postal code', 'zip code', 'zip', 'pincode', 'pin code'],
      paths: ['candidateProfile.personal.postalCode', 'candidateProfile.personal.pincode', 'candidateProfile.personal.address.postalCode']
    },
    {
      key: 'addressLine2',
      autocomplete: ['address-line2'],
      aliases: ['address line 2', 'address 2', 'apartment', 'apt', 'suite', 'landmark', 'area', 'locality'],
      paths: ['candidateProfile.personal.address.line2', 'candidateProfile.personal.addressLine2'],
      exclude: /\b(email|ip|web|url)\b/i
    },
    {
      key: 'address',
      autocomplete: ['street-address', 'address-line1'],
      aliases: ['address line 1', 'address 1', 'street address', 'residential address', 'current address', 'home address', 'address'],
      paths: ['candidateProfile.personal.address.line1', 'candidateProfile.personal.address.street', 'candidateProfile.personal.address.full', 'candidateProfile.personal.currentAddress'],
      exclude: /\b(email|ip|web|url|job\s*location|work\s*location|company|line\s*2)\b/i
    },
    // Salary / Compensation (guarded for current vs expected & pay period)
    {
      key: 'expectedSalary',
      aliases: ['expected ctc', 'expected salary', 'expected compensation', 'desired salary', 'expected annual salary', 'salary expectation', 'expected pay'],
      paths: [
        'candidateProfile.careerPreferences.expectedCTC',
        'candidateProfile.careerPreferences.expectedSalary',
        'candidateProfile.careerPreferences.expectedCompensation'
      ],
      exclude: /\b(current\s*(ctc|salary|compensation|pay)|present\s*(ctc|salary)|previous\s*(ctc|salary))\b/i,
      transform: 'salary'
    },
    {
      key: 'currentSalary',
      aliases: ['current ctc', 'current salary', 'present ctc', 'present salary', 'current compensation', 'last drawn salary'],
      paths: [
        'candidateProfile.careerPreferences.currentCTC',
        'candidateProfile.careerPreferences.currentSalary',
        'candidateProfile.careerPreferences.currentCompensation'
      ],
      exclude: /\b(expected|desired)\b/i,
      transform: 'salary'
    },
    {
      key: 'noticePeriod',
      aliases: ['notice period', 'availability to join', 'earliest start date', 'when can you start', 'joining period'],
      paths: ['candidateProfile.careerPreferences.noticePeriod', 'candidateProfile.careerPreferences.availability']
    },
    {
      key: 'workMode',
      aliases: ['work mode', 'work mode preference', 'preferred work mode', 'work preference', 'work arrangement', 'remote hybrid onsite', 'workplace type'],
      paths: [
        'candidateProfile.careerPreferences.workMode',
        'candidateProfile.careerPreferences.workModePreference',
        'candidateProfile.careerPreferences.preferredWorkMode',
        'candidateProfile.careerPreferences.workArrangement'
      ]
    },
    {
      key: 'willingToRelocate',
      aliases: ['willing to relocate', 'open to relocate', 'open to relocation', 'relocation', 'relocate'],
      paths: [
        'candidateProfile.careerPreferences.willingToRelocate',
        'candidateProfile.careerPreferences.relocation',
        'candidateProfile.careerPreferences.openToRelocate'
      ]
    },
    {
      key: 'willingToTravel',
      aliases: ['willing to travel', 'open to travel', 'open to occasional work travel', 'work travel', 'occasional travel', 'business travel'],
      paths: [
        'candidateProfile.careerPreferences.willingToTravel',
        'candidateProfile.careerPreferences.openToTravel'
      ]
    },
    {
      key: 'shiftPreference',
      aliases: ['night shifts', 'rotational shifts', 'night rotational shifts', 'comfortable working in night', 'willing to work shifts', 'shift preference', 'shifts'],
      paths: [
        'candidateProfile.careerPreferences.willingToWorkNightOrRotationalShifts',
        'candidateProfile.careerPreferences.shiftPreference'
      ]
    },
    // Education (supports repeating blockIndex)
    {
      key: 'university',
      context: 'education',
      aliases: ['university', 'college', 'institution', 'institute', 'institute school', 'school or university', 'college name', 'university name', 'institute name', 'alma mater'],
      paths: [
        'candidateProfile.education[{i}].university',
        'candidateProfile.education[{i}].institution',
        'candidateProfile.education[{i}].college',
        'candidateProfile.education[{i}].school'
      ],
      exclude: /\b(high\s*school|secondary\s*school|10th|12th|class\s*x|class\s*xii|ssc|hsc)\b/i
    },
    {
      key: 'schoolName',
      context: 'education',
      aliases: ['school name', 'high school', 'secondary school', '10th school', '12th school'],
      paths: ['candidateProfile.education[{i}].schoolName']
    },
    {
      key: 'degree',
      context: 'education',
      aliases: ['degree', 'qualification', 'highest degree', 'education level', 'program', 'course'],
      paths: ['candidateProfile.education[{i}].degree', 'candidateProfile.education[{i}].qualification']
    },
    {
      key: 'branch',
      context: 'education',
      requiresContext: 'education',
      aliases: ['branch', 'major', 'major department', 'field of study', 'specialization', 'stream', 'discipline', 'department'],
      paths: [
        'candidateProfile.education[{i}].branch',
        'candidateProfile.education[{i}].fieldOfStudy',
        'candidateProfile.education[{i}].major',
        'candidateProfile.education[{i}].specialization'
      ]
    },
    {
      key: 'cgpa',
      context: 'education',
      aliases: ['cgpa', 'gpa', 'grade point average', 'cumulative gpa', 'score gpa', 'overall result gpa', 'overall result'],
      paths: ['candidateProfile.education[{i}].cgpa', 'candidateProfile.education[{i}].gpa', 'candidateProfile.education[{i}].result'],
      exclude: /\b(percentage|10th|12th|hsc|ssc)\b/i
    },
    {
      key: 'percentage',
      context: 'education',
      aliases: ['percentage', 'marks percentage', 'aggregate percentage', 'score percentage', 'percent'],
      paths: ['candidateProfile.education[{i}].percentage', 'candidateProfile.education[{i}].aggregatePercentage']
    },
    {
      key: 'graduationYear',
      context: 'education',
      aliases: ['graduation year', 'year of graduation', 'passing year', 'expected graduation', 'expected graduation year', 'completion year', 'year of passing', 'end year', 'to year', 'to actual or expected'],
      paths: [
        'candidateProfile.education[{i}].graduationYear',
        'candidateProfile.education[{i}].expectedGraduationYear',
        'candidateProfile.education[{i}].completionYear',
        'candidateProfile.education[{i}].endYear',
        'candidateProfile.education[{i}].endDate'
      ],
      transform: 'year'
    },
    {
      key: 'educationStartDate',
      context: 'education',
      aliases: ['start date', 'from date', 'from', 'enrolled date', 'admission year', 'start year'],
      requiresContext: 'education',
      paths: ['candidateProfile.education[{i}].startDate', 'candidateProfile.education[{i}].startYear'],
      transform: 'date'
    },
    {
      key: 'educationEndDate',
      context: 'education',
      aliases: ['end date', 'to date', 'completion date', 'graduation date'],
      requiresContext: 'education',
      paths: [
        'candidateProfile.education[{i}].endDate',
        'candidateProfile.education[{i}].graduationDate',
        'candidateProfile.education[{i}].expectedGraduationYear',
        'candidateProfile.education[{i}].completionYear',
        'candidateProfile.education[{i}].graduationYear'
      ],
      transform: 'date'
    },
    {
      key: 'currentlyPursuing',
      context: 'education',
      aliases: ['currently pursuing', 'pursuing', 'in progress', 'currently studying'],
      transform: 'boolean',
      computed: (profile, idx) => {
        const st = pm.getByPath(profile, `candidateProfile.education[${idx || 0}].status`);
        if (!pm.isSupplied(st)) return '';
        return /pursuing|ongoing|current|in\s*progress/i.test(String(st)) ? 'true' : 'false';
      }
    },
    // Work Experience (supports repeating blockIndex)
    {
      key: 'employer',
      context: 'workExperience',
      aliases: ['company', 'company name', 'employer', 'employer name', 'organization', 'organization name', 'current company', 'current employer'],
      paths: [
        'candidateProfile.workExperience[{i}].company',
        'candidateProfile.workExperience[{i}].employer',
        'candidateProfile.workExperience[{i}].organization'
      ],
      exclude: /\b(why\s+do\s+you\s+want|website|size|address)\b/i
    },
    {
      key: 'designation',
      context: 'workExperience',
      aliases: ['job title', 'designation', 'role', 'position', 'role title', 'current title', 'current designation', 'occupation', 'occupation title', 'current job title'],
      paths: [
        'candidateProfile.workExperience[{i}].title',
        'candidateProfile.workExperience[{i}].jobTitle',
        'candidateProfile.workExperience[{i}].designation',
        'candidateProfile.workExperience[{i}].role'
      ],
      requiresContext: 'workExperience'
    },
    {
      key: 'employmentType',
      context: 'workExperience',
      aliases: ['employment type', 'job type', 'work type', 'internship or full time'],
      paths: ['candidateProfile.workExperience[{i}].employmentType', 'candidateProfile.workExperience[{i}].type']
    },
    {
      key: 'workLocation',
      context: 'workExperience',
      aliases: ['work location', 'job location', 'location', 'city'],
      requiresContext: 'workExperience',
      paths: ['candidateProfile.workExperience[{i}].location']
    },
    {
      key: 'workStartDate',
      context: 'workExperience',
      aliases: ['start date', 'from date', 'from', 'date joined', 'joining date'],
      requiresContext: 'workExperience',
      paths: ['candidateProfile.workExperience[{i}].startDate'],
      transform: 'date'
    },
    {
      key: 'workEndDate',
      context: 'workExperience',
      aliases: ['end date', 'to date', 'to', 'last working day'],
      requiresContext: 'workExperience',
      paths: ['candidateProfile.workExperience[{i}].endDate'],
      transform: 'date'
    },
    {
      key: 'responsibilities',
      context: 'workExperience',
      aliases: ['responsibilities', 'job description', 'work description', 'role description', 'summary', 'summary of role', 'achievements in role'],
      requiresContext: 'workExperience',
      paths: ['candidateProfile.workExperience[{i}].responsibilities', 'candidateProfile.workExperience[{i}].description']
    },
    {
      key: 'currentlyWorking',
      context: 'workExperience',
      aliases: ['i currently work here', 'currently working', 'current role', 'presently working'],
      transform: 'boolean',
      computed: (profile, idx) => {
        const cw = pm.getByPath(profile, `candidateProfile.workExperience[${idx || 0}].currentlyWorking`);
        if (!pm.isSupplied(cw)) return '';
        return /^(yes|true|1)$/i.test(String(cw).trim()) ? 'true' : 'false';
      }
    },
    // Hackathons / competitions participation
    {
      key: 'hackathonParticipation',
      aliases: ['participated in any hackathons', 'hackathons coding competitions', 'coding competitions', 'technical events'],
      computed: (profile) => {
        const ach = pm.getByPath(profile, 'candidateProfile.achievements');
        if (!Array.isArray(ach) || ach.length === 0) return '';
        const hasHackathon = ach.some((a) => /hackathon|coding\s*contest|competition/i.test(`${a.title || ''} ${a.description || ''}`));
        return hasHackathon ? 'Yes' : '';
      }
    },
    // Skills
    {
      key: 'skills',
      aliases: ['skills', 'technical skills', 'key skills', 'core skills', 'skill set', 'technologies', 'tools and technologies'],
      computed: (profile) => pm.flattenSkills(pm.getByPath(profile, 'candidateProfile.skills')).join(', ')
    },
    // Languages
    {
      key: 'language',
      context: 'languages',
      aliases: ['language', 'languages known', 'spoken languages'],
      computed: (profile, idx) => {
        const langs = pm.getByPath(profile, 'candidateProfile.languages');
        if (!Array.isArray(langs) || langs.length === 0) return '';
        if (idx >= 0 && langs[idx]) {
          return typeof langs[idx] === 'string' ? langs[idx] : (langs[idx].name || langs[idx].language || '');
        }
        return langs.map((l) => (typeof l === 'string' ? l : (l.name || l.language || ''))).filter(Boolean).join(', ');
      }
    },
    // Resume file input
    {
      key: 'resume',
      inputTypes: ['file'],
      aliases: ['resume', 'cv', 'upload resume', 'attach resume', 'curriculum vitae', 'upload cv'],
      isResumeField: true,
      exclude: /\b(cover\s*letter|portfolio|transcript|photo|picture|certificate|id\s*proof)\b/i
    }
  ];

  /**
   * Format phone number carefully so country code is not duplicated.
   */
  function formatPhone(rawPhone, field) {
    const str = String(rawPhone || '').trim();
    if (!str) return '';
    const hint = `${field.placeholder || ''} ${field.helpText || ''} ${field.label || ''}`.toLowerCase();
    const digitsOnly = str.replace(/\D/g, '');
    // If placeholder asks for 10 digits and we have country code prefixed (e.g. +91XXXXXXXXXX)
    if (/(10[\s-]*digit|without\s*country\s*code|no\s*country\s*code)/i.test(hint) && digitsOnly.length > 10) {
      return digitsOnly.slice(-10);
    }
    // Never prepend country code twice
    if (/^\+/.test(str)) return str;
    return str;
  }

  /**
   * Safely format salary according to detected pay period.
   * Never puts an annual figure into a monthly salary field without flagging for review.
   */
  function evaluateSalary(rawValue, field) {
    const str = String(rawValue || '').trim();
    if (!str) return { value: '', requiresReview: false, note: '' };

    const text = `${field.label || ''} ${field.helpText || ''} ${field.placeholder || ''}`.toLowerCase();
    const isFieldMonthly = /\b(per\s*month|monthly|\/month|pm)\b/i.test(text);
    const isFieldAnnual = /\b(per\s*annum|annual|annually|yearly|\/year|pa|lpa|ctc)\b/i.test(text);
    const isValueAnnual = /\b(annual|annually|per\s*annum|p\.a\.|year|ctc|lpa)\b/i.test(str);
    const isValueMonthly = /\b(month|monthly|p\.m\.)\b/i.test(str);

    if ((isFieldMonthly && isValueAnnual) || (isFieldAnnual && isValueMonthly)) {
      return {
        value: str,
        requiresReview: true,
        note: 'Pay period mismatch detected (e.g. annual profile value vs monthly field). Please review before filling.'
      };
    }

    // If numeric input expects a plain number (e.g. "600000")
    if (field.controlType === 'number') {
      const numeric = str.replace(/[^0-9.]/g, '');
      if (numeric) {
        return { value: numeric, requiresReview: isFieldMonthly && isValueAnnual, note: '' };
      }
    }

    return { value: str, requiresReview: false, note: '' };
  }

  /**
   * Convert a date string to the format required by the field WITHOUT changing its meaning.
   */
  function formatDateValue(rawDate, targetFormat) {
    const str = String(rawDate || '').trim();
    if (!str) return '';
    if (!targetFormat) return str;

    if (targetFormat === 'YYYY') {
      const yr = str.match(/\b(19|20)\d{2}\b/);
      return yr ? yr[0] : str;
    }

    // Parse ISO YYYY-MM-DD or YYYY-MM
    let iso = str.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/);
    if (iso) {
      const [, y, m, d] = iso;
      const mm = m.padStart(2, '0');
      const dd = d ? d.padStart(2, '0') : '';
      if (targetFormat === 'YYYY-MM-DD') return dd ? `${y}-${mm}-${dd}` : '';
      if (targetFormat === 'YYYY-MM') return `${y}-${mm}`;
      if (targetFormat === 'MM/YYYY') return `${mm}/${y}`;
      if (targetFormat === 'DD/MM/YYYY') return dd ? `${dd}/${mm}/${y}` : '';
      if (targetFormat === 'MM/DD/YYYY') return dd ? `${mm}/${dd}/${y}` : '';
    }

    // Parse DD/MM/YYYY
    let dmy = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (dmy) {
      const [, d, m, y] = dmy;
      const mm = m.padStart(2, '0');
      const dd = d.padStart(2, '0');
      if (targetFormat === 'DD/MM/YYYY') return `${dd}/${mm}/${y}`;
      if (targetFormat === 'YYYY-MM-DD') return `${y}-${mm}-${dd}`;
      if (targetFormat === 'MM/YYYY') return `${mm}/${y}`;
      if (targetFormat === 'YYYY-MM') return `${y}-${mm}`;
      if (targetFormat === 'MM/DD/YYYY') return `${mm}/${dd}/${y}`;
    }

    // Parse MM/YYYY
    let my = str.match(/^(\d{1,2})\/(\d{4})$/);
    if (my) {
      const [, m, y] = my;
      const mm = m.padStart(2, '0');
      if (targetFormat === 'MM/YYYY') return `${mm}/${y}`;
      if (targetFormat === 'YYYY-MM') return `${y}-${mm}`;
    }

    return str;
  }

  /**
   * Resolve value from a list of candidate paths, replacing {i} with blockIndex.
   */
  function isPlaceholderValue(val) {
    if (typeof val !== 'string') return false;
    const t = val.trim().toLowerCase();
    return t === 'na' || t === 'n/a' || t === 'not applicable';
  }

  function resolveValueFromPaths(profile, paths, blockIndex) {
    if (!Array.isArray(paths)) return { value: undefined, path: '' };
    let fallbackPlaceholder = null;
    for (const template of paths) {
      const resolvedPath = template.replace(/\{i\}/g, String(blockIndex || 0));
      const val = pm.getByPath(profile, resolvedPath);
      if (pm.isSupplied(val)) {
        if (isPlaceholderValue(val)) {
          if (!fallbackPlaceholder) fallbackPlaceholder = { value: val, path: resolvedPath };
          continue;
        }
        return { value: val, path: resolvedPath };
      }
    }
    if (fallbackPlaceholder) return fallbackPlaceholder;
    return { value: '', path: (paths[0] || '').replace(/\{i\}/g, String(blockIndex || 0)) };
  }

  /**
   * Check questionBank entries first for exact semantic or alias match.
   */
  function matchQuestionBank(field, profile) {
    if (!profile || !Array.isArray(profile.questionBank)) return null;
    const normLabel = normalize(field.label);
    // Never match synthetic fallback labels like "Field 1", "Field 5" against questionBank
    if (/^field\s*\d+$/.test(normLabel)) return null;
    const normName = normalize(field.name);
    const normId = normalize(field.id);
    const normPlaceholder = normalize(field.placeholder);

    let best = null;
    for (const entry of profile.questionBank) {
      if (!entry || !entry.label) continue;
      const candidates = [entry.label, ...(Array.isArray(entry.aliases) ? entry.aliases : [])].map(normalize).filter(Boolean);

      let score = 0;
      let reason = '';
      if (candidates.includes(normLabel)) {
        score = 0.96;
        reason = `Exact questionBank match ("${entry.label}")`;
      } else if (normPlaceholder && candidates.includes(normPlaceholder)) {
        score = 0.88;
        reason = `Alias match via placeholder ("${entry.label}")`;
      } else if (normName && candidates.some((c) => c === normName)) {
        score = 0.87;
        reason = `Alias match via field name ("${entry.label}")`;
      } else if (normId && candidates.some((c) => c === normId)) {
        score = 0.85;
        reason = `Alias match via field id ("${entry.label}")`;
      } else {
        const phraseHit = candidates.find((c) => c.length >= 10 && normLabel.includes(c));
        if (phraseHit) {
          score = 0.84;
          reason = `Phrase match in questionBank ("${entry.label}")`;
        }
      }

      if (score > 0 && (!best || score > best.confidence)) {
        const rawVal = pm.getByPath(profile, entry.valuePath);
        const status = entry.status || (pm.isSupplied(rawVal) ? 'ready' : 'needs_input');
        best = {
          source: 'questionBank',
          key: entry.key,
          valuePath: entry.valuePath,
          proposedValue: pm.isSupplied(rawVal) ? String(Array.isArray(rawVal) ? rawVal.join(', ') : rawVal) : '',
          profileStatus: status,
          confidence: score,
          reason,
          note: entry.note || ''
        };
      }
    }
    return best;
  }

  /**
   * Detect if a field represents a manual-only item.
   */
  function checkManualRule(field, profile) {
    const combined = `${field.label} ${field.helpText} ${field.section} ${field.name} ${field.id}`;
    for (const rule of MANUAL_PATTERNS) {
      if (rule.re.test(combined)) {
        return { matched: true, reason: rule.reason };
      }
    }
    const extraManual = pm.getByPath(profile, 'automationGuidance.alwaysManual');
    if (Array.isArray(extraManual)) {
      const norm = normalize(combined);
      for (const phrase of extraManual) {
        const np = normalize(phrase);
        if (np.length >= 6 && norm.includes(np)) {
          return { matched: true, reason: `Configured as always manual: ${phrase}` };
        }
      }
    }
    return { matched: false, reason: '' };
  }

  /**
   * Detect if a field requires explicit user review before filling.
   */
  function checkReviewRule(field) {
    const combined = `${field.label} ${field.helpText} ${field.name}`;
    for (const rule of REVIEW_PATTERNS) {
      if (rule.re.test(combined)) {
        return { matched: true, reason: rule.reason };
      }
    }
    return { matched: false, reason: '' };
  }

  /**
   * Check if a field is an open-ended written question suitable for optional Gemini drafting.
   */
  function isOpenEndedQuestion(field) {
    if (field.controlType !== 'textarea' && field.controlType !== 'contenteditable' && field.controlType !== 'text') return false;
    const text = `${field.label} ${field.helpText} ${field.placeholder}`;
    if (OPEN_ENDED_PATTERNS.some((re) => re.test(text))) return true;
    // Any unmatched textarea/contenteditable (non-address/non-work-description) is open-ended
    if (field.controlType === 'textarea' || field.controlType === 'contenteditable') {
      if (field.blockType === 'workExperience') return false;
      return !/\b(address|street|responsibilities|summary|role\s*description|work\s*description|job\s*description)\b/i.test(text);
    }
    // Long question-style text inputs (contains '?' or 5+ words, excluding personal/ID/salary/date fields)
    const label = String(field.label || '').trim();
    const wordCount = label.split(/\s+/).filter(Boolean).length;
    if ((label.includes('?') || wordCount >= 5) && !/\b(name|email|phone|mobile|address|city|state|province|postal|zip|pin|salary|ctc|date|year|month|captcha|passport|company|title|degree|university|college|school|major|cgpa|gpa|percentage)\b/i.test(label)) {
      return true;
    }
    return false;
  }

  /**
   * Match a single field descriptor against the universal profile and optional adapter mappings.
   */
  function matchField(field, profile, adapterMappings) {
    if (!field || !profile) {
      return { field, status: 'needs_decision', action: 'skip', confidence: 0, proposedValue: '', reason: 'Missing field or profile.' };
    }

    // 1. Always-manual protection (consent, declarations, signatures, demographics, govt IDs)
    // Exception: if the user explicitly supplied gender in their profile JSON, allow auto-filling it.
    const manualCheck = checkManualRule(field, profile);
    if (manualCheck.matched) {
      const explicitGender = pm.getByPath(profile, 'candidateProfile.personal.gender')
        || pm.getByPath(profile, 'candidateProfile.demographics.gender')
        || pm.getByPath(profile, 'candidateProfile.personal.sex');
      const isGenderField = /\b(gender|sex)\b/i.test(field.label || field.name || '')
        && !/\b(self\s*describe|please\s*specify)\b/i.test(field.label || field.name || '');
      if (isGenderField && pm.isSupplied(explicitGender)) {
        return {
          field,
          status: 'ready',
          action: 'fill',
          confidence: 0.95,
          proposedValue: String(explicitGender),
          valuePath: 'candidateProfile.personal.gender',
          reason: 'Explicit gender value supplied in profile JSON.',
          key: 'gender'
        };
      }
      return {
        field,
        status: 'manual',
        action: 'manual',
        confidence: 1,
        proposedValue: '',
        reason: manualCheck.reason,
        key: 'manual'
      };
    }

    // 2. Always-review protection (referral source, prior employment, eligibility, clearance, work auth)
    const reviewCheck = checkReviewRule(field);
    if (reviewCheck.matched) {
      const qb = matchQuestionBank(field, profile);
      // Respect explicit status:"ready" in user's questionBank for factual work authorization / visa sponsorship
      if (
        qb &&
        qb.profileStatus === 'ready' &&
        pm.isSupplied(qb.proposedValue) &&
        (qb.key === 'workAuthorization' || qb.key === 'visaSponsorship')
      ) {
        return {
          field,
          status: 'ready',
          action: 'fill',
          confidence: qb.confidence,
          proposedValue: qb.proposedValue,
          valuePath: qb.valuePath,
          reason: qb.reason,
          key: qb.key
        };
      }
      return {
        field,
        status: 'needs_decision',
        action: 'review',
        confidence: qb ? qb.confidence : 0.7,
        proposedValue: qb ? qb.proposedValue : '',
        valuePath: qb ? qb.valuePath : '',
        reason: reviewCheck.reason,
        key: qb ? qb.key : 'review'
      };
    }

    // 3. Resume file upload detection
    if (field.controlType === 'file') {
      const combined = `${field.label} ${field.name} ${field.id} ${field.helpText}`;
      if (/\b(resume|cv|curriculum\s*vitae)\b/i.test(combined) && !/\b(cover\s*letter|transcript|photo|certificate)\b/i.test(combined)) {
        return {
          field,
          status: 'ready',
          action: 'upload_resume',
          confidence: 0.95,
          proposedValue: '[Stored Resume PDF]',
          valuePath: 'local.resumePdf',
          reason: 'Verified resume/CV file input.',
          key: 'resume'
        };
      }
      return {
        field,
        status: 'unsupported',
        action: 'skip',
        confidence: 0,
        proposedValue: '',
        reason: 'File upload field is not a resume field; upload manually.'
      };
    }

    // 4. Open-ended written questions (only eligible for Gemini WITH approval)
    if (isOpenEndedQuestion(field)) {
      const qb = matchQuestionBank(field, profile);
      return {
        field,
        status: 'needs_decision',
        action: 'ai_draft',
        confidence: qb ? qb.confidence : 0.8,
        proposedValue: qb && qb.proposedValue ? qb.proposedValue : '',
        valuePath: qb ? qb.valuePath : '',
        reason: 'Open-ended written question. Requires your review/approval (optional Gemini draft available).',
        key: qb ? qb.key : 'openEnded'
      };
    }

    // 5. Adapter-specific verified mappings (if provided)
    if (adapterMappings && typeof adapterMappings.match === 'function') {
      const adapterHit = adapterMappings.match(field, profile);
      if (adapterHit) return adapterHit;
    }

    // 6. QuestionBank exact/alias match
    const qbMatch = matchQuestionBank(field, profile);
    if (qbMatch) {
      if (qbMatch.profileStatus === 'manual') {
        return { field, status: 'manual', action: 'manual', confidence: qbMatch.confidence, proposedValue: '', valuePath: qbMatch.valuePath, reason: qbMatch.note || 'Marked manual in questionBank.', key: qbMatch.key };
      }
      if (qbMatch.profileStatus === 'review') {
        // For closed-option dropdowns (e.g. Notice period / Availability), allow auto-selecting when a clear option matches
        if (qbMatch.key === 'availability' && field.controlType === 'select' && pm.isSupplied(qbMatch.proposedValue)) {
          return {
            field,
            status: 'ready',
            action: 'fill',
            confidence: qbMatch.confidence,
            proposedValue: qbMatch.proposedValue,
            valuePath: qbMatch.valuePath,
            reason: qbMatch.reason,
            key: qbMatch.key
          };
        }
        return { field, status: 'needs_decision', action: 'review', confidence: qbMatch.confidence, proposedValue: qbMatch.proposedValue, valuePath: qbMatch.valuePath, reason: qbMatch.note || qbMatch.reason, key: qbMatch.key };
      }
      if (qbMatch.profileStatus === 'needs_input' || !pm.isSupplied(qbMatch.proposedValue)) {
        return { field, status: 'needs_decision', action: 'needs_input', confidence: qbMatch.confidence, proposedValue: '', valuePath: qbMatch.valuePath, reason: qbMatch.note || 'Profile value is empty or needs input.', key: qbMatch.key };
      }
      return {
        field,
        status: 'ready',
        action: 'fill',
        confidence: qbMatch.confidence,
        proposedValue: qbMatch.proposedValue,
        valuePath: qbMatch.valuePath,
        reason: qbMatch.reason,
        key: qbMatch.key
      };
    }

    // 7. Canonical semantic/alias/context matching
    // Never match non-boolean canonical text rules onto a checkbox control
    const isCheckbox = field.controlType === 'checkbox';
    const normLabel = normalize(field.label);
    const normPlaceholder = normalize(field.placeholder);
    const normName = normalize(field.name);
    const normId = normalize(field.id);
    const normSection = normalize(field.section);
    const combinedText = `${field.label} ${field.placeholder} ${field.name} ${field.id} ${field.helpText}`;

    let bestMatch = null;

    for (const rule of CANONICAL_RULES) {
      if (rule.isResumeField) continue;
      if (isCheckbox && !['checkbox', 'boolean'].includes(rule.transform)) continue;
      if (rule.exclude && rule.exclude.test(combinedText)) continue;

      // Context requirement check
      if (rule.requiresContext) {
        const ctxMatch = field.blockType === rule.requiresContext ||
          (rule.requiresContext === 'education' && /\b(education|academic|degree|university|college)\b/i.test(normSection)) ||
          (rule.requiresContext === 'workExperience' && /\b(experience|employment|work|career|job\s*history)\b/i.test(normSection));
        if (!ctxMatch) continue;
      }

      // Guard: inside a Work Experience block, never match residential currentLocation for "Location" / "City"
      if (rule.key === 'currentLocation' && (field.blockType === 'workExperience' || /\b(work\s*experience|experience|employment)\b/i.test(normSection))) {
        continue;
      }

      let confidence = 0;
      let reason = '';

      if (rule.autocomplete && field.autocomplete && rule.autocomplete.includes(field.autocomplete)) {
        confidence = 0.98;
        reason = `Exact autocomplete match ("${field.autocomplete}")`;
      } else if (rule.inputTypes && rule.inputTypes.includes(field.controlType)) {
        confidence = 0.94;
        reason = `Input type match ("${field.controlType}")`;
      } else if (rule.aliases.includes(normLabel)) {
        confidence = rule.context ? 0.93 : 0.95;
        reason = `Exact semantic match ("${field.label}")`;
      } else if (normPlaceholder && rule.aliases.includes(normPlaceholder)) {
        confidence = 0.86;
        reason = `Alias match via placeholder ("${field.placeholder}")`;
      } else if (normName && rule.aliases.includes(normName)) {
        confidence = 0.85;
        reason = `Alias match via field name ("${field.name}")`;
      } else if (normId && rule.aliases.includes(normId)) {
        confidence = 0.83;
        reason = `Alias match via field id ("${field.id}")`;
      } else {
        // Controlled substring match for longer unambiguous aliases (>= 6 chars)
        const hit = rule.aliases.find((a) => a.length >= 6 && normLabel.includes(a));
        if (hit) {
          confidence = 0.76;
          reason = `Contextual phrase match ("${hit}")`;
        }
      }

      if (confidence > 0 && (!bestMatch || confidence > bestMatch.confidence)) {
        let rawVal;
        let valuePath = '';

        if (typeof rule.computed === 'function') {
          rawVal = rule.computed(profile, field.blockIndex);
          valuePath = `computed.${rule.key}`;
        } else {
          const resolved = resolveValueFromPaths(profile, rule.paths, field.blockIndex);
          rawVal = resolved.value;
          valuePath = resolved.path;
        }

        // Convert transformations
        let finalVal = pm.isSupplied(rawVal) ? String(Array.isArray(rawVal) ? rawVal.join(', ') : rawVal) : '';
        let requiresReview = false;
        let extraNote = '';

        if (finalVal && rule.transform === 'phone') {
          finalVal = formatPhone(finalVal, field);
        } else if (finalVal && rule.transform === 'salary') {
          const sal = evaluateSalary(finalVal, field);
          finalVal = sal.value;
          requiresReview = sal.requiresReview;
          extraNote = sal.note;
        } else if (finalVal && rule.transform === 'date' && field.dateFormat) {
          finalVal = formatDateValue(finalVal, field.dateFormat);
        } else if (finalVal && rule.transform === 'year') {
          finalVal = formatDateValue(finalVal, 'YYYY');
        }

        bestMatch = {
          field,
          key: rule.key,
          valuePath,
          proposedValue: finalVal,
          confidence,
          reason: extraNote ? `${reason} — ${extraNote}` : reason,
          allowEmpty: !!rule.allowEmpty,
          requiresReview
        };
      }
    }

    if (!bestMatch) {
      return {
        field,
        status: 'not_found',
        action: 'skip',
        confidence: 0,
        proposedValue: '',
        reason: 'No matching profile field found.'
      };
    }

    // Low confidence guard: never auto-fill
    if (bestMatch.confidence < 0.72) {
      return {
        ...bestMatch,
        status: 'needs_decision',
        action: 'review',
        reason: `Low confidence (${Math.round(bestMatch.confidence * 100)}%). ${bestMatch.reason}`
      };
    }

    if (bestMatch.requiresReview) {
      return { ...bestMatch, status: 'needs_decision', action: 'review' };
    }

    if (!pm.isSupplied(bestMatch.proposedValue)) {
      if (bestMatch.allowEmpty) {
        return {
          ...bestMatch,
          status: 'ready',
          action: 'skip',
          reason: `${bestMatch.reason} (optional blank value kept empty).`
        };
      }
      return {
        ...bestMatch,
        status: 'needs_decision',
        action: 'needs_input',
        reason: `${bestMatch.reason} — value is missing in profile.`
      };
    }

    return { ...bestMatch, status: 'ready', action: 'fill' };
  }

  /**
   * Match an array of detected fields against the universal profile.
   */
  function matchAllFields(fields, profile, adapterMappings) {
    return (fields || []).map((f) => matchField(f, profile, adapterMappings));
  }

  UJA.fieldMatcher = {
    matchField,
    matchAllFields,
    formatPhone,
    formatDateValue,
    evaluateSalary,
    isOpenEndedQuestion,
    checkManualRule,
    checkReviewRule,
    normalize
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UJA.fieldMatcher;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
