# TaifaCare Nurse Suite

A full-screen nursing workspace browser extension (Chrome, Edge, Brave & Firefox) for **OpenMRS 3.x / KenyaEMR (TaifaCare)** — built with React 19, TypeScript, Tailwind CSS v4, and Shadow DOM isolation.

## Key Features
- **Hospital-Scoped Ward Picker & Unit Census:** Automatically scopes to the logged-in hospital (`/openmrs/ws/rest/v1/session` + Bed Management `/admissionLocation` + child ward tree), surfaces NEWS2 escalations, overdue vitals, overdue meds, and critical labs.
- **Persistent Patient Banner & Clinical Summary:** Demographics, hospital day, weight, allergy status badge, NEWS2 score & escalation guidance, vitals tiles, abnormal/critical lab results, and active medications.
- **Shift MAR Time Grid + 5-Rights Verification:** Scheduled 06:00–22:00 / STAT medication grid with overdue/due highlights, mandatory 5-rights check before signing *Given*, required reason for *Held* / *Refused*, and OpenMRS persistence (FHIR R4 `MedicationAdministration` with structured nursing observation fallback).
- **Safe Drug Ordering & Universal Care Sets:** Zero hardcoded facility UUIDs — dynamically discovers routes, frequencies, dosing/dispensing/duration units from `/openmrs/ws/rest/v1/orderentryconfig`, enforces age/visit/provider safety gates, checks drug-class allergies, submits atomically via `POST /encounter`, and prints 80mm pharmacy runner slips.
- **Rapid Bedside Vitals, NEWS2 & Nursing Notes:** Keyboard-first entry with live NEWS2 scoring and standard CIEL observation saving.
- **SBAR Shift Handover:** Acuity-sorted ward handover board with printable A4 landscape sheet and text export.

## Build & Install

```bash
npm install
npm run build
```

This generates two ready-to-load extension folders:
- **Chrome / Edge / Brave:** `dist-chrome/` → load via `chrome://extensions` → **Developer mode** → **Load unpacked**
- **Firefox:** `dist/` → load via `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → select `dist/manifest.json`
