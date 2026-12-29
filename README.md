# Fello Device Configuration Request (DCR)

A premium web-based form tool for configuring iPad, iPhone, hotspot, and mobile router setups for events. Built by [Fello](https://events.fello.com) to streamline the Custom Media Installation (CMI) process between clients and the Fello operations team.

## Overview

The Device Configuration Request form guides clients through a structured, multi-step wizard to specify exactly how their rented devices should be configured — from app installations and network settings to display preferences and security controls.

### Configuration Modes

| Mode | Use Case |
|------|----------|
| **POS Mode** | Square, Toast, Shopify, Lightspeed, Stripe, and other point-of-sale systems |
| **Check-in Mode** | Eventbrite, Cvent, Swoogo, Splash, RSVPify, and other registration/check-in apps |
| **Kiosk Mode** | Surveys, digital signage, self-service stations with guided access lockdown |
| **Lead Capture Mode** | iCapture, Leadature, CompuLead, and other trade show lead capture tools |
| **Custom Configuration** | Full manual configuration with granular control over every setting |

### Features

- **Smart App Search** — Search and select from a curated database of 100+ event, POS, and lead capture apps
- **Conditional Logic** — Form sections dynamically show/hide based on selections (Wi-Fi, guided access, app login, etc.)
- **Real-Time Cost Estimation** — Automatic per-device fee calculation as premium options are toggled
- **Home Screen Layout Options** — Standard, Single App, or Custom layout with description field
- **Device Lockdown** — Choose between Single App Mode or Guided Access for kiosk deployments
- **Wi-Fi Pre-Configuration** — Pre-load network credentials with support for WPA2/WPA3 security types
- **Review Summary** — Collapsible accordion review of all selections before submission
- **Auto-Save** — Form progress is saved to localStorage and restored on return
- **Responsive Design** — Works on desktop, tablet, and mobile

## Tech Stack

- **HTML5** — Semantic, accessible markup
- **CSS3** — Custom design system with CSS variables, animations, and responsive breakpoints
- **Vanilla JavaScript** — Zero dependencies, no framework required
- **Google Fonts** — Montserrat typeface
- **Font Awesome 6** — Icon library

## Getting Started

### View Live
Visit the GitHub Pages deployment:
**[https://dano-27.github.io/fello-dcr/](https://dano-27.github.io/fello-dcr/)**

### Run Locally

```bash
git clone https://github.com/dano-27/fello-dcr.git
cd fello-dcr
python3 -m http.server 3000
```

Then open [http://localhost:3000](http://localhost:3000) in your browser.

### Opened from an order's own link

Staff copy a link from the Deal in NextGen: `https://dano-27.github.io/fello-dcr/?r=<token>`.

- The token is taken out of the address at once and kept in memory only. It goes to NextGen to fill the form in, and to the Command Center with the submission (`linkToken`). Never log it or store it.
- Filled-in fields say "from your order" and can be changed. With an old link, or when NextGen can't be reached, the form opens empty and works as without a link.
- Every submission has `formVersion`, `fieldsSent` and `filesSent`, so that staff see when something got lost. Change `FORM_VERSION` in `app.js` when the fields change, and `?v=` in `index.html` with every release.

Test it without touching a real server (needs Chrome):

```bash
node --test scripts/form-link.test.js
```

## Project Structure

```
fello-dcr/
├── index.html              # Main form structure (all steps and modes)
├── index.css               # Complete design system and component styles
├── app.js                  # Form logic, navigation, validation, and submission
├── fello-logo.svg          # Fello brand logo
├── google-apps-script.js   # Google Sheets fallback receiver (deployed separately in Apps Script)
└── scripts/
    ├── secret-scan.js      # Zero-dependency secret scan (runs in CI)
    ├── secret-scan.test.js # Scanner self-test (node --test)
    └── form-link.test.js   # The form in a real Chrome, against stubs (node --test)
```

## Secrets

This repo is **public**. No credential may be committed — CI (`.github/workflows/secret-scan.yml`) fails the build if one is, and GitHub secret scanning + push protection are on.

The Google Apps Script reads its credentials from **Script Properties** (Apps Script editor → Project Settings → Script Properties):

| Property | Used by | Value |
|----------|---------|-------|
| `IMS_TOKEN` | `lookupOrder()` — IMS NextGen order lookup | IMS NextGen API token (without the `Bearer ` prefix) |
| `SIMPLEMDM_API_KEY` | `writeToSheet()` — provisioning trigger | SimpleMDM API key |

If a property is missing, only that feature is skipped. Run the scan locally with:

```bash
node scripts/secret-scan.js
node --test scripts/secret-scan.test.js
```

## Brand

The tool follows the [Fello brand guidelines](https://events.fello.com) with:

- **Primary CTA**: `#fcd230` (Fello Yellow)
- **Secondary Accent**: `#f59231` (Fello Orange)
- **Typography**: Montserrat
- **Light mode** design with clean whites, subtle borders, and warm accents

## License

Internal tool — proprietary to Fello.
