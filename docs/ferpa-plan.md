# Plan: a FERPA-ready browser version of SLP Planner (Texas first)

Status: planning only, nothing built. First target: Texas public school districts (ISDs). Not legal advice: have a Texas education-privacy lawyer review this plan before launch.

## 1. What the law actually asks

| Rule | Applies because | What it means for us |
|---|---|---|
| **FERPA** (34 CFR Part 99) | Caseloads, IEP dates, goals, session notes and attendance are *education records* once a vendor keeps them for a school | We can hold them only as a **"school official"** of the district. The [ED vendor guidance](https://studentprivacy.ed.gov/sites/default/files/resource_document/file/Vendor%20FAQ.pdf) sets four conditions: (1) we do work the district would otherwise do itself; (2) we meet the district's published "school official" criteria; (3) the district keeps **direct control** over use and upkeep of the records; (4) we use them only for that purpose and never re-disclose them. |
| **IDEA confidentiality** (34 CFR 300.610–627) | Special-education records (IEPs, evals) | Same direction as FERPA with extra duties on the district (access logs, destruction notices). The product should make those easy: an access log and per-student export/delete. |
| **Texas Education Code ch. 32, subch. D** (§§32.151–32.157) | We'd be an "operator" of a service designed and marketed for school purposes | See section 1b. |
| **Texas breach law** (Bus. & Com. Code §521.053) | Any sensitive personal data of Texans | As a vendor holding a district's data, tell the district **immediately** on discovering a breach. The data owner must notify individuals within 60 days and the Attorney General within 30 days if 250+ Texans are affected. |
| Other states (later) | CA SOPIPA, NY Ed Law 2-d, IL SOPPA and 20+ others | Similar rules with different deadlines and exhibits; add them per state when expanding. |
| **ADA Title II** (WCAG 2.1 AA, 2024 rule) | Districts must use accessible web tools | Meet WCAG 2.1 AA and publish an accessibility conformance report (VPAT/ACR). |
| COPPA | Not applicable: users are adult staff, students never sign in | Keep it that way. |
| HIPAA | Generally not: school records under FERPA are excluded from HIPAA | Re-check if we ever submit Medicaid/insurance claims. |

FERPA also treats **metadata and aggregates as PII** if someone could tell which student they refer to. That matters for analytics (section 3).

## 1b. Texas specifics

- **Texas Education Code ch. 32, subchapter D** ([§32.151 ff.](https://statutes.capitol.texas.gov/Docs/ED/htm/ED.32.htm#32.151)):
  - **Who it covers:** operators whose service is used mainly for school purposes. *Covered information* includes anything a school employee enters about a student: names, health and special-ed records, notes.
  - **No** targeted advertising, **no** student profiles except for a school purpose, **no** selling or renting data (§32.152). Disclosure only as §§32.153–32.154 allow.
  - **Reasonable security** procedures and practices (§32.155(a)).
  - **Delete a student's data within 60 days of a district request**, unless the contract sets another timeline (§32.156). Build delete-by-student and delete-everything flows that finish well inside 60 days, backups included.
  - A district's FERPA authorization doesn't waive these duties.
- **TEA standards under HB 18 (2023), §32.1021:** districts must minimize data collection, and need parental consent before *students* use most software. Our users are staff and students never sign in, so this shouldn't apply directly. Expect districts to pass the data-minimization terms through in contracts anyway.
- **The Texas DPA (TX-NDPA):** Texas districts contract through the **Texas Student Privacy Alliance (TXSPA)**, run by TETL (Texas K-12 CTO Council) on the SDPC platform. The current standard is the **TX-NDPA v1r6** (older districts still use TxDPA v2).
  - Sign it with the first pilot district, together with **Exhibit "E" (General Offer of Privacy Terms)**.
  - Exhibit E lets any other Texas district join the same terms by signing a single page, which is how you scale across Texas without negotiating each contract.
  - Signed agreements are posted publicly on the SDPC registry. Texas Public Information Act rules also make district contracts public.
- **TX-RAMP** (cloud security certification): required by law for **state agencies and public universities**, not for ISDs. Some districts ask for it in procurement anyway. Plan the security program so a Level 1 application is possible later; confirm the current rules with Texas Cyber Command, which took the program over from DIR in 2025.
- **Texas Data Privacy and Security Act** (Bus. & Com. Code ch. 541): exempts political subdivisions such as districts, and student data governed by FERPA. Have the lawyer confirm it doesn't add duties for us as the district's processor.
- **Records retention:** districts follow the TSLAC **Local Schedule SD** for school records, including special education. Retention must be a district setting, and deletion must never happen without the district's instruction.
- **District security expectations:** Texas districts must have a cybersecurity coordinator and policy (Ed. Code §11.175), and they send vendors security questionnaires. Keep standard answers ready (section 6).

## 2. The key decision: who is the customer?

FERPA lets a district share records with a vendor; an individual SLP signing up on their own generally can't make us a "school official". Many districts block unapproved apps for this reason.

**Recommendation:** two modes.

1. **Personal mode (no server copy):** the web app stores data only in the browser, like the desktop app does today. We never receive student data, so no DPA is needed. Good for trying the product.
2. **District mode (synced, multi-device):** only for districts that sign a data privacy agreement and approve the tool. The district is the account owner, and its SLPs are members.

## 3. Architecture: privacy by design

- **End-to-end encryption.** Records are encrypted in the browser (WebCrypto AES-256-GCM, key derived from the user's secret, the same design as the desktop app lock). The server stores only ciphertext, so a server breach exposes no student data and staff can't read it.
  - Recovery: an **organization recovery key** held by the district admin, not by us. This keeps the district in "direct control" and avoids lost data when an SLP leaves or forgets a password.
  - Caveat: E2EE reduces risk but doesn't remove our school-official status; plan the contracts as if we could see the data.
- **Tenant isolation.** One Durable Object (or D1 database) per district, US location only. No cross-tenant queries.
- **Data minimization.** Store only what the planner needs. No student SSNs, Medicaid IDs, addresses or photos. Make the date of birth optional, since the age calculator works without storing it.
- **Sign-in:** Google Workspace / Microsoft Entra SSO, which districts prefer, plus passkeys. MFA required for admins.
- **Subprocessors:** Cloudflare (hosting, storage, email). Publish the list and notify districts before adding any.
- **Logging:** no PII in logs. Request logs off (the API already does this). An **audit log** of who opened, exported or deleted which student record, visible to the district admin.
- **Analytics** (keep today's rules, plus):
  - Only feature and page counts, never tied to a student, a record or free text.
  - Never send counts per district, small enough to point to individual students.
  - Off by default in district mode unless the district enables it in its agreement.
- **Bug reports:**
  - **No screenshots in district mode**, or only after on-device redaction of names.
  - Diagnostics stay counts and versions.
  - Report text gets a "don't include student names" hint and goes only to the support inbox.
- **Retention and deletion:**
  - The district sets the retention period.
  - Export everything (JSON/CSV), or one student's records (for parent access requests, due within 45 days under FERPA).
  - Fix or delete records on request.
  - At contract end: delete everything within an agreed number of days, backups included, and issue a **certificate of destruction**.
- **Backups:** encrypted, US-only, with a fixed retention period so deletion reaches them too.

## 4. Features needed for "direct control"

- District admin console: invite/remove users, assign caseloads, view the audit log, export and delete, set retention, hold the recovery key.
- Removing a user cuts off access immediately. Their caseload stays with the district.
- Per-student export and delete, for parent requests the district handles.
- A clear in-app notice of any change to data use (a requirement, not marketing).

## 5. Security program (written, reviewed yearly)

- **Written information security plan** mapped to **NIST CSF 2.0**. It answers most Texas district questionnaires and is the basis for TX-RAMP if a district ever requires it.
- **Incident response plan:** roles, evidence handling, telling the district immediately (Texas law and the TX-NDPA), and helping the district meet its 60-day individual and 30-day Attorney General notices. Run one tabletop exercise a year.
- **Secure development:**
  - Dependency and secret scanning (GitHub Dependabot, secret scanning, CodeQL).
  - Branch protection, with reviewed changes for the API.
  - Rotated secrets and least-privilege Cloudflare API tokens.
- **Access:** only named people can reach production, with MFA, and that access is logged.
- **Testing:** a third-party penetration test before the first district goes live, then yearly.
- **Insurance:** cyber liability coverage, which districts often require in contracts.
- **Later, if large districts ask:** SOC 2 Type II.

## 6. Paperwork to prepare

- A **student-data privacy policy** in plain language: no selling, no ads, no profiling, and the data elements, subprocessors, retention and deletion.
- **Terms of service** that can't be changed without notice to districts. Unilateral changes undermine "direct control".
- **DPA (Texas):** the **TX-NDPA v1r6** through TXSPA/SDPC, with Exhibit E (general offer) and any district-specific Exhibit G/H, and register on the SDPC resource registry. For other states later, use the [SDPC National Data Privacy Agreement v2](https://privacy.a4l.org/national-dpa) with that state's exhibits.
- A standard **security questionnaire** answer set. Texas districts often use their own forms or the TXSPA vendor questions, and may ask about TX-RAMP.
- A public **data inventory** (every field we store and why) and **subprocessor list**.
- The accessibility report (VPAT/ACR).
- A data destruction procedure and certificate template.

## 7. Roadmap

| Phase | Work | Rough cost |
|---|---|---|
| 0. Validate | Talk to 2–3 Texas district privacy/technology officers (or a regional Education Service Center) and the TXSPA/TETL contacts. Confirm they'd approve a staff-only special-ed planner, and that the TX-NDPA + Exhibit E is the path. | time |
| 1. Personal-mode web app | Browser-only storage, encryption, offline support, no server copy of student data | ~1–2 weeks |
| 2. Foundations | Privacy policy, ToS, data inventory, security plan, incident plan, lawyer review | lawyer review roughly $2k–10k |
| 3. District mode | Org accounts, SSO, E2EE sync, admin console, audit log, export/delete, retention | ~4–8 weeks |
| 4. Assurance | Penetration test, cyber insurance, WCAG audit and accessibility report, TX-NDPA + Exhibit E signed with a pilot Texas district | pen test ~$3k–15k; insurance ~$1k–3k/yr |
| 5. Scale | Other Texas districts join through Exhibit E; TX-RAMP if districts ask; other states' exhibits; SOC 2 if requested | SOC 2 ~$15k–50k |

## 8. Worth doing now in the desktop app

- **Bug-report screenshots** can show student names. A teacher sending one to us is arguably a disclosure of education records. The box is already unticked by default with a warning. Consider removing screenshots or blurring the page before capture.
- Add a "please don't include student names" hint to the bug and feedback text boxes.
- Keep analytics free of anything that could point to a student (true today: fixed event names and coarse buckets only).
- Publish a short privacy page listing what the desktop app sends: usage counts if allowed, and bug reports only when sent.

## 9. Questions for the lawyer

1. With end-to-end encryption, does storing ciphertext still make us a school official? (Assume yes.)
2. Can individual SLPs use district mode under their district's existing "school official" criteria, or do we always need a signed DPA?
3. Does the TX-NDPA v1r6 plus Exhibit E need changes for an end-to-end-encrypted design (e.g. how "Provider access" and data return are worded)?
4. Liability caps and insurance amounts Texas districts typically require.
5. Does the Texas Data Privacy and Security Act add duties for us as a district's processor, or does the FERPA exemption cover it?
6. Is TEA's HB 18 parental-consent standard (§32.1021) triggered by a staff-only tool?
7. How long we should keep audit logs after contract end, given IDEA's access-record rules and TSLAC Schedule SD.
