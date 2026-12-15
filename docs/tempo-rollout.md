# Tempo rollout for SLP Planner

December 2026 · Implementation brief and acceptance criteria

## Implementation handoff

Calendar, Sessions and Dashboard share the existing local records. The default Calendar is a uniform five-day week. Choose an hour or turn on Lens to enlarge two hours across the week. The setting is local. Follow highlights one student and keeps other groups visible for moves. Dragging a participant or using Move changes an occurrence. The separate session grip moves the whole occurrence. Availability edits constraints and finds group openings. Calendar owns the weekly overview, date navigation, deadline list, conflict details and .ics export.

- **Navigation and surfaces** use `src/components/Sidebar.tsx`, `src/lib/navModel.ts` and `src/tempo.css`. Preserve the current page on disclosure. With the rail unpinned, expanding it must leave the time columns in place.
- **Scheduling data** lives in the original plans, logs, meeting and evaluation records. `src/lib/timedCommitments.ts` validates optional local times. A confirmed meeting or assessment excludes a suggestion. A tentative meeting leaves the suggestion available with a warning. Manual moves still require confirmation for overlapping appointments. ICS retains its existing scope and privacy settings. Timed ARDs export with a clock time. Assessments remain in the app.
- **Week rendering** uses `src/components/SessionWeekGrid.tsx` and `src/lib/sessionWeekGridGeometry.ts`. Reuse the same forward and inverse time conversion for rendering, shading, clicks and drops.
- **Integration** runs through `src/pages/SessionLogs.tsx`, `src/lib/tempoCalendar.ts` and `src/components/CalendarOverview.tsx`. Keep dates without times out of the timed grid. New entry points should use the existing forms and logger.
- **Verification** uses synthetic records. Run `npm run typecheck`, `npm run build` and `npm test`. In particular, check the combined week, appointments, Lens, drag moves, sidebar and the return trip from a source form.

For future parallel changes, assign one owner per area above and share this brief plus DESIGN.md. Use medium reasoning for new agents. Keep the integration owner responsible for crossing area boundaries and for testing the combined app.

## Product decision

Give Calendar a top-level destination immediately after Dashboard. Calendar owns planning, Sessions owns service documentation, and the original student and paperwork records own their facts. Both pages open the same session logger. A move, an absence, a saved log or an amended appointment must appear consistently everywhere.

**First end-to-end test.** An SLP opens Wednesday, spots an ARD at the same time as a therapy group, moves just Maya into an existing session, checks who remains, and logs the original group. She can undo a move before logging. Reopening the week shows the intended rosters, minutes, draft state and billing history. A deadline on Wednesday stays visible throughout and never consumes a time slot.

## App-wide design

- Use the Tempo week as the visual reference. Keep the existing Nunito family, legible tabular times, sentence case, Lucide icons, lightly divided lists, clear focus and one primary action per working area. Use a neutral content surface. Reserve the strongest fill for selection and primary actions.
- Start with the existing accent and wash-partner variables. Try a light periwinkle tint at the top, a restrained rose tint lower down, and a neutral finish. Keep the tint on the rail and expanded navigation only. Use a near-opaque surface for the selected row so its legibility is independent of the gradient. In dark mode mix into the dark surface. Test every accent preset and custom high- and low-luminance values. Keep a flat variant in the study for comparison.
- Carry the sound-wave motif into the app mark and timed therapy events. One pulse per participant, a straight edge and check for logged work. Always show a readable name and time. Compact groups may use a count with an accessible full roster. Meetings and assessments get a type icon and explicit label. Use words alongside color for urgency, tentative status, conflicts and completion. Keep decorative treatments out of notes, tables and form fields.
- Keep Pip small near the sidebar footer, at empty states and meaningful milestones. No landscape banners, persistent animation or student-specific messages visible in a collapsed rail.
- Update PRODUCT.md, DESIGN.md and the local design reference when the direction is adopted. Document the calendar-specific expansion of the current one-accent rule and the new schedule-first layout so future work follows the same decisions.

## Navigation contract

Use a 68 px icon rail and a roughly 240–255 px expanded panel. Hover after a short intent delay or keyboard focus reveals labels over the content, keeping the calendar geometry fixed. A click or tap opens a section. A separate disclosure expands its children. Keep the active child visible, remember the pinned preference locally, and preserve the current page when another section is expanded. Pointer exit collapses an unpinned panel after a short grace period unless focus remains inside. Escape closes the temporary panel and restores focus. Give every icon a name and tooltip and expose expanded, current and pinned states to assistive technology.

Pinning reserves space. At 1000 × 640 or high zoom, use a temporary overlay when a pinned panel would make names or actions unusable. Do not scale down the whole window. Suppress hover expansion during a drag. Keep the scrollable navigation, Quick jump, resume drafts, Settings, Customize, lock, bug report and feedback reachable.

| Destination | Job and navigation |
| --- | --- |
| Dashboard | Today’s next appointment, drafts, due work and direct links to the relevant record or calendar date. |
| Calendar | Week, Month and Availability. Week opens on today. Layers and filters stay local to the view. |
| Caseload | Student list, student snapshot, dismissals. Keep student context when opening Goals or Calendar. |
| Sessions | Today, History, Tracker and Billing. Retain the current weekly workflow during migration and a direct therapy-only Calendar view afterward. |
| Goals | Student goals and progress. Keep scoring within the existing session log. |
| Paperwork | IEP meetings, caseload evaluations, initial evaluations and progress reports. Preserve agenda/table switches and record drawers. |
| Contacts | Caregiver log, staff log, staff info. |
| Reports and tools | Reports and age calculator. |
| Settings | Settings and Customize. Preserve the existing privacy and backup flows. |

## Calendar behavior

1. **Open the week.** Show Monday–Friday on one shared clock using configured school hours. Keep today, selected day and selected event distinct. Full week uses a uniform scale. The optional Lens expands the same two hours across all days. Mark the scale change, show true start/end times on demand and preserve the selected date and focus across view changes. Start with uniform time for first use until lens comprehension is tested. Remember the user's preference. Keep no-time, out-of-hours, weekend and closure items reachable.
2. **Separate commitments from due dates.** A compact lane above the grid lists deadlines and untimed appointments, with an accessible overflow list per day. Explicitly distinguish “Time unset” from “Due”. Timed therapy, meetings, assessments and scheduled blocks occupy the grid. Default layers show work and deadlines. Reveal classroom availability while placing or moving someone. A therapy-only filter must still account for hidden conflicts.
3. **Select an event.** Show its time, roster, location or setting, status, and contextual actions. Sessions open the current logger with the exact remaining participants and occurrence. Meetings, assessments and deadlines open their source record. Closing or going back restores week, filters, focus and scroll position.
4. **Move a student.** Drag a name or use its Move action, then pick an open slot or eligible existing session. Joining an individual creates a group. Leaving one student makes the source individual. Remove only an empty occurrence, never the recurring series. Recompute participants, labels and conflicts. Preserve protected logs, drafts, other students and future occurrences. Give reasons for invalid targets. Follow is a secondary action and never starts a move.
5. **Move a session.** Use its time grip or explicit Move session action. Check everyone’s availability. Keep one-occurrence behavior distinct from editing a recurring plan. Preview any affected people, date and time before committing broader changes. Recheck on drop and provide undo using the app's existing safety rules. If a later edit makes undo unsafe, explain why.
6. **Find a time.** Use the same candidate evaluation as manual placement, including school days, applicable student and grade restrictions, other sessions and timed commitments. Show the affected roster and why a candidate works or is unavailable. Do not auto-reschedule. If there is no common time, offer a deliberate switch to moving one student.
7. **Resolve a collision.** Show overlapping records side by side with text and a route to both records. Never reschedule a meeting by moving its deadline. A deadline change follows the original record's existing rules. Keep conflicts visible even if a layer is hidden.

## Delivery sequence

| Slice | Work | Exit check |
| --- | --- | --- |
| 1 · Shared shell | Add Calendar to the page registry, app routing, Quick jump and permitted analytics page IDs. Introduce the rail, dropdowns, theme tokens and shared controls. Initially route Calendar to the existing combined week. Preserve every old route. | Keyboard, pointer, touch and pin behavior work in both themes at minimum size. A draft can still be resumed and the app locked. |
| 2 · Unified week | Compose the existing projected session week with dated calendar items and closure data. Add the due lane, layers, stable selection, event marks and source links. Reuse current session actions. | Existing plans, logs, partial groups, no-time records and all dated items reconcile with the old screens without duplicates. No storage migration yet. |
| 3 · Timed appointments | Add optional local start minute and duration together to meeting and assessment records. Retain the source date and stable ID. Edit through the source forms. Feed timed items into conflict evaluation, proposals and exports. | Old backups import unchanged. A dated record with no time remains untimed. Moving an appointment updates one source and one calendar occurrence. Validate round trips, privacy and timezone behavior. |
| 4 · Scheduling interactions | Move the proven student and occurrence interactions to Calendar. Add click and keyboard parity, temporary availability overlays, candidate explanations, undo and optional Lens. | Test individual-to-group, group-to-group, group-to-open, last student, protected records, concurrent edits, closures and hidden conflicts. The lens maps each time to the same slot in display and hit testing. |
| 5 · Sessions and Dashboard | Make Today, current group, drafts, recently logged and makeups easy to reach. Keep log, score, tracker, history, billing and calendar entry points. | Log a group from either route, correct it, and verify one set of records. Restore navigation context on return. Keep the old week until parity is demonstrated. |
| 6 · Remaining pages | Apply Tempo to Caseload, Goals, Paperwork, Contacts, reports, utilities, settings, dialogs and empty states. Reuse shared components first. | Audit keyboard flow, contrast, dense data, text zoom, dark mode, custom accents and printing. Update design docs and onboarding. |

## Engineering notes

- Start in `src/lib/nav.tsx`, `src/lib/navModel.ts`, `src/App.tsx`, `src/components/Sidebar.tsx` and `src/styles.css`. Preserve existing navigation parameters, telemetry safeguards and old Availability links.
- Reuse `src/lib/calendarEvents.ts` for dated records and `src/lib/sessionWeekProjection.ts` for plans and logs. Reconcile using record and occurrence identifiers, never student name plus date. Avoid creating a second editable calendar store. The combined view uses `src/lib/tempoCalendar.ts` and `src/pages/SessionLogs.tsx`.
- Extract reusable handlers from `src/pages/SessionLogs.tsx` and reuse `src/components/SessionWeekGrid.tsx`, `src/lib/sessionWeekGridGeometry.ts`, `src/lib/sessionMove.ts`, `src/lib/sessionOccurrenceMove.ts`, `src/lib/sessionMoveReadiness.ts`, `src/lib/sessionDragAvailability.ts` and `src/lib/schedule.ts`. Use one forward and inverse time transform for labels, cards, overlays, pointer coordinates and keyboard actions. Freeze it during a drag. A lens distorting projected duration is the main usability risk.
- Check `src/lib/types.ts`, normalization, imports, backups, restore, deletion, exports and ICS privacy before shipping timed fields. Never infer times for legacy records. Keep identifiers, names, notes and calendar content out of analytics. Test existing and new flows with synthetic records.
- Run typecheck, desktop tests and relevant Electron scenarios for the calendar, projections, availability, moves, logger, drafts, exports and small windows. Compare light/dark and single/overlapping groups at 1000 × 640, 1280 × 800 and larger sizes. Check hover, focus, reduced motion and screen-reader labels.

## Decisions to validate with SLPs

Watch clinicians find the next group, identify a deadline versus an appointment, move one child, resolve a collision, and resume a draft. Compare time, wrong-student moves, misread durations and recovery against the current planner. Ask which layers they would keep visible. Validate the gradient in a long session. Decide whether tentative meetings block suggestions or warn, whether to offer custom recurring blocks in the first release, and whether Lens earns default status. Keep the existing scheduling rules wherever these proposals do not yet specify a change.
