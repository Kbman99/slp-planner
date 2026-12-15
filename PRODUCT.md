# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(Electron desktop app for Windows and macOS; the UI is a React web app.)

## Users

School-based speech-language pathologists (SLPs), starting in Texas: educators who carry a caseload of students with IEPs. They use the app on school-issued Windows laptops or Macs, between and right after therapy sessions, in short bursts throughout the day: logging a session (often a group), checking who still needs to be seen this week, and keeping ahead of IEP meetings, evaluations, progress reports and parent/staff contacts.

Calendar is the planning workspace. The five-day week brings therapy, IEP meetings, assessments and deadlines together. Sessions is the documentation workspace for today's roster, unfinished notes, history, tracking and billing. Both use the same logger and underlying records. Dashboard points to the next appointment and unfinished work.

## Product Purpose

Replace the SLP's planning spreadsheet with one place that keeps caseload paperwork and session logging on track: what's due, who's owed sessions or makeups, what was logged and billed. Success is an SLP logging sessions in seconds, never missing an IEP or eval deadline, and finishing paperwork inside the contracted day.

## Positioning

- Grew out of the planner spreadsheet SLPs already use, and imports it; the sheet was inspiration, not a template the design must follow.
- Student data stays on the SLP's own computer: optional password lock with encryption, the SLP's own backups (e.g. to their Google Drive folder), no student data sent anywhere.
- Warm and fun to use, not clinical or corporate.

## Operating Context

- Used during the school day between sessions, often with little time; must be glanceable and quick.
- Typical caseloads of tens of students; group sessions of 2–6 students are common.
- Districts may have rules about where student information is stored; privacy wording matters.
- Optional anonymous usage data and in-app bug/feedback reporting exist; both are consent-based.

## Capabilities and Constraints

- Pages: Dashboard, Calendar (week, month and availability), Caseload (with per-student pages), Sessions (today, week, history, log panel, tracker, billing), Goals, Availability, Dismissals, IEP Meetings, Evals (caseload and initial), Progress Reports, Contacts (caregiver log, staff log, staff info), Age Calculator, Settings and Customize.
- Users can choose their own accent colors in Customize; the visual system must work with any colors they pick.
- Light and dark mode (and "match computer") are required.
- Desktop window, minimum 1000×640; mostly used at laptop sizes.
- Not decided: whether a browser version follows (see private notes).

## Brand Commitments

- Name: "SLP Planner".
- App icon: purple-to-pink rounded tile with a white speech bubble and sound-wave bars (build/icon.svg).
- Personality: fun and warm. The mascot images and emoji icons from the original sheet are not binding and may be replaced.
- Direction (Dec 2026 redesign): convention first. The familiar scheduling-app layout, played straight at the polish of Things 3, Todoist and Headspace. Playfulness comes from warmer, friendlier color with a rounder typeface, and from satisfying moments (checking a student off, finishing the week), never from extra cards, colors or buttons.

## Evidence on Hand

- Real sample data shape: reference/sheet.xlsx (the original planner sheet, not committed).
- No testimonials, customers or metrics to cite; don't invent any.

## Product Principles

1. Calm, not chaotic. Teachers already deal with chaos all day; the app must not add to it. Few colors at once, few callouts, few competing buttons, one clear next action per screen.
2. Fast beats complete: the most common jobs (log a session, see who's next, see what's due) take the fewest steps.
3. Show what needs attention first; everything else is one click away.
4. Student privacy is visible and trustworthy, never buried.
5. Fun lives in warmth and small moments, never at the cost of calm, clarity or speed.

## Accessibility & Inclusion

Educators of all ages on ordinary laptop screens: readable sizes, strong contrast in both themes, full keyboard use for the logging flow.
