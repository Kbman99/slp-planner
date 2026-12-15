# Tempo UX review

These are design proposals. The review used synthetic Calendar and Availability renders and the implementation of the other workflows. It did not measure usage or observe clinicians. Keep the calendar, compact rail, student moves and Pip.

## Five changes worth testing

1. **Finish a group after an interruption.** In the shared logger, keep “3 of 5 ready” and “Next unfinished student” beside the participant tabs, including after resuming a draft. Show which entries are already saved separately. Optional blanks should never send the clinician back through a completed tab. Test a six-student group with one absence, two saved entries and a keyboard-only return from a draft.
2. **Choose a student once.** In Quick Jump, keep Enter for Snapshot and the existing direct logging shortcut. Offer a secondary action menu for Log session, Find a time, Add caregiver contact and Review goals. Carry the selected student into the existing form and restore the originating list on return. Check duplicate names, enrollment, dismissed students and an existing draft.
3. **Bring paperwork into one agenda.** Combine IEP, evaluation and progress-report actions in Overdue, This week and Waiting. Use a verb on each row, such as “Send parent copy”, and open the precise record. Keep statutory dates visible while waiting. Use the existing source rules and deduplicate by record and action. Confirm that an edit removes only the completed action and preserves keyboard position.
4. **Disambiguate overlapping events.** Two Monday 9:00 entries in the synthetic week both truncate to “Maya L…”. Show the shortest distinct labels that fit. Where names still collide, open a compact comparison within the calendar with full names, times and the conflict reason before moving a student. Keep existing keyboard and drag actions. Check three overlapping events, hidden layers and duplicate names.
5. **Make controls predictable on a laptop.** Carry Calendar’s two-row header across Caseload, Contacts, Billing and Paperwork. Keep title, view switch and primary action on top, then counts and filters. In Availability the synthetic 1000 × 640 grid begins 266 pixels down. Collapse selected names to one expandable line, keep common openings visible and aim for six full student rows. Check every active filter can be found and cleared with a keyboard.

## Dashboard

Use a compact date and Pip header. Give the first screen to the current appointment, the next two, unfinished documentation and today's deadlines. A 9:00–9:30 group should still be visible at 9:01, when the current upcoming-only query has already moved on. Keep both appointments visible in a conflict. Put one primary action on the current group and show roster and setting.

Under the schedule, let Resume reopen the exact draft and Log remaining select only undocumented participants. Keep notes private. Reserve visible space for today's deadlines even with five older overdue items. Show due dates and untimed status, link directly to records, and fold later preparation into Looking ahead.

Below that, distinguish remaining visits from makeups and students, for example “7 visits left across 5 students”. Put annual totals in Year at a glance. Try a five-minute gap, a closure, an untimed meeting and the end of the day.

## Goals

Keep student groups, clickable names, Add goal, sparklines and Table. The current action column disappears below 1500 pixels. Make All active, Needs a look, At target and No active goals available as filters at laptop widths, with counts scoped to the search.

Show the evidence behind a score, for example “82% average · last 3 scores · target 80%”. Separate unscored work from never worked. Open Review with the full criterion, dated scores and cueing above the edit form. A 60%, 90%, 90% series averages 80% but does not meet an 80% criterion for three consecutive sessions. Label the average as such and leave mastery to the clinician.

Keep closed goals accessible after closing the last active one. Preserve search, scroll and focus on return from a student or session. Test at 1000 × 640 and 1366 × 768 with long titles, both themes and custom accents.
