---
version: 1
slug: "src-pages-sessionlogs-tsx"
primary_target: "src/pages/SessionLogs.tsx"
related_targets: ["src/styles.css","src/components/Sidebar.tsx","src/components/Page.tsx"]
---

## Scope

The Sessions screen (Sessions tab of the Sessions group), Operate mode, desktop app at 1280–1920 wide. First surface of the app-wide redesign; the shell (sidebar, page tabs, header, buttons, inputs, dialogs), Dashboard, Caseload + student page and the table pages follow in the same world.

## Audience and job

A school SLP between therapy sessions, in short bursts: see who is left this week, log a session (often a group) in seconds, fix a mistake in something just logged. Most of her app time is spent here.

## Constraints

- Calm, not chaotic: one accent, few callouts, one primary action.
- No schedule exists in the data yet: "today" is built from logs and the weekly tracker (who is still owed sessions this week), never from invented times.
- Keyboard-complete logging flow; light and dark themes; the existing Log session panel stays the logging surface.

## Direction contract

THESIS: Today first. The screen opens on the day, not on a table or a wall of cards: a strip of the school week with each day's progress, then one calm checklist of who still needs a session this week, ticked off by logging. Refuses the category default of a dashboard grid of colored stat cards and a sortable log table as the first view.

OWN-WORLD: Things 3 / Todoist / Headspace calm. White ground, a soft lavender-gray sunken layer for the sidebar and the selected day, ink #2B2838, muted #6E6A7C, hairlines #EEEBF5. One violet accent #7C5CFA for the primary action, today and selection; green #2FA36B only for done checks; amber only for makeups owed. Nunito everywhere, heavy weights for names and numbers, tabular figures. Generous radii (12–14px), large round checkboxes, hairlines instead of boxes, no emoji icons.

STORY: She sees where the week stands (14 of 22 logged, 3 makeups), sees exactly who is left, ticks one student (or several for a group) and logs; the row checks itself off with a small satisfying burst, and the week strip fills.

FIRST VIEWPORT: Page tabs; header with "Sessions", the week line and a plain summary sentence, This week / Table switch and the one filled "Log session" button at top right. Under it the Mon–Fri day strip, today raised in the accent. Main column: "Today" (sessions logged today, checked) then "Still to see this week" as the large checklist with sessions-left counts and a group action appearing when 2+ are ticked. Narrow right column: Makeups owed, then Recently logged with filters.

FORM: Today First, a grounded direction from the second round (steered safer hand toward the category standard made playful), seed:c998cd3d1c322876.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Memorable moment

Ticking the last student of the week: every day in the strip is full and the checklist turns into a short, quiet "Everyone's seen this week" with a single celebratory check.

## Unresolved / next

- Sessions scheduled ahead of time (recurring weekly slots per student or group) so Today lists real planned sessions with times.
- Marking a scheduled session as missed and rescheduling it.
