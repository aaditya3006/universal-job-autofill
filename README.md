# Universal Job Application Autofill (Manifest V3)

A privacy-first, user-controlled Chrome Extension (Manifest V3) that detects job application fields across career portals, matches them semantically against your own universal profile JSON (with optional **Gemini semantic matching** for paraphrased forms), fills fields using an animated virtual cursor, verifies every attempted value, and displays a live **Selection Chance %** match score in the nav bar on job pages.

## Features

- **Animated Virtual Cursor Autofill**: Smoothly moves to native `<select>` dropdowns, custom comboboxes/listboxes, and styled Yes/No radio buttons, opens/highlights options, clicks them, and dispatches React/Vue/Angular-compatible events.
- **Gemini Semantic Matching (Optional)**: Automatically maps paraphrased form labels and dropdown options (e.g., *"Are you open to moving for this position?"* → *"Open to moving anywhere nationwide"*) using your own Gemini API key. Also drafts optional answers for open-ended questions with explicit review before insertion.
- **Universal Selection Chance % (Nav Bar Only)**: Shows your live match score in the popup top nav bar and Chrome toolbar badge on job sites (LinkedIn, Workday, Greenhouse, Lever, Indeed, Naukri, Internshala, etc.), with a full breakdown of **Skills Matched** and **Profile Categories Matched** (Education, Experience, Certifications, Languages, Location & Work Auth). Automatically skips non-job websites like WhatsApp, Gmail, and YouTube.
- **Post-Fill Verification & Completion Report**: Re-reads every attempted field and reports verified fills, existing values, items needing review, and manual items.
- **Duplicate Prevention**: Prevents duplicate entries in repeating education/experience/certification blocks and avoids attaching the resume twice in the same run.
- **Fetch New Values → Add to JSON**: Capture manually filled fields on new forms and save them back into your local profile JSON.

## Safety Guarantees

- Never clicks **Next**, **Continue**, **Save and Continue**, **Apply**, **Submit**, or **Finish**.
- Never accepts terms, conditions, consent checkboxes, or accuracy declarations.
- Never overwrites existing field values unless **Overwrite Existing Values** is enabled.
- Keeps API keys strictly in `chrome.storage.local` (never injected into page DOM).
- Never sends PII (email, phone, address, government IDs) to Gemini for field matching or drafting.

## Installation (For Anyone)

1. Clone or download this repository.
2. Open Chrome and go to `chrome://extensions`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `universal-job-autofill` folder.
5. Click the extension icon → **Options**.
6. Under **Universal Candidate Profile (JSON)**, import your own profile JSON (see `profile/profile-schema.json` for the schema).
7. Optionally upload your **Resume PDF** and paste your **Gemini API key** (from Google AI Studio) in **Options**.
8. Open any job page to see your **Selection Chance %** in the nav bar, then click **Scan This Page** → review matches → **Fill This Page**.

## Running Automated Tests

Requires Node.js 18+ (zero external npm dependencies):

```bash
node --test tests/*.test.js
```

## Portal Support & Verification Status

| Platform | Detection | Field Engine | Status |
|---|---|---|---|
| Generic HTML Forms | Default | Accessible-field engine (`core/*`) | **Verified on mock pages** |
| Workday | Hostname pattern | Generic fallback | **Not yet tested** |
| Greenhouse | Hostname pattern | Generic fallback | **Not yet tested** |
| Lever | Hostname pattern | Generic fallback | **Not yet tested** |
| SmartRecruiters | Hostname pattern | Generic fallback | **Not yet tested** |
| SAP SuccessFactors | Hostname pattern | Generic fallback | **Not yet tested** |
| Oracle Recruiting Cloud | Hostname/path pattern | Generic fallback | **Not yet tested** |
| Taleo | Hostname pattern | Generic fallback | **Not yet tested** |
| Custom Portals / iCIMS / Ashby / Zoho / LinkedIn Jobs | URL pattern | Generic fallback | **Not yet tested** |

## Final Application Review Checklist

Before submitting any application manually:
1. Verify name, email, phone, and location formatting.
2. Confirm education, dates, and expected CTC match the portal's format.
3. Confirm your resume PDF is attached (once).
4. Review any approved written answers, complete consent checkboxes/signatures yourself, and click **Submit** manually.
