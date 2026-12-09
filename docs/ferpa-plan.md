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

## 2. The model: an app individual SLPs sign up for (like SLP Toolkit)

SLPs find the app and sign up themselves; districts come later, often after several of their SLPs already use it. SLP Toolkit, the closest comparable, does this with two tiers, and it's the template to follow. (Their public [student data agreement for individuals](https://www.slptoolkit.com/sdpa/), [district page](https://www.slptoolkit.com/district/) and [Texas page](https://intercom.help/slp-toolkit-knowledgebase/en/articles/8695304-texas-privacy-laws).)

| | **Personal** (the SLP pays) | **District** (the district pays) |
|---|---|---|
| Who signs | The SLP accepts our **student data privacy agreement** at signup (clickwrap, modeled on the national standard agreement, the NDPA) | The district signs the **TX-NDPA v1r6** (plus Exhibit E), or our generic agreement if it prefers |
| Who controls the data | The SLP (acting for their school) | The district |
| What we commit to | Under either agreement: we act as a FERPA "school official", don't re-disclose or sell data, don't advertise, delete after cancellation, report breaches within a set time | Same |
| Extra features | Everything clinical | District-owned accounts, admins who invite, remove and reassign SLPs, caseload transfer when an SLP leaves, team reports (later: Medicaid documentation reports) |
| Moving between them | A district invitation converts a personal account into a district one, and its data moves to district ownership | |

Plus an optional **local-only free tier**: data stays in the browser and never reaches us, which is useful where a district hasn't approved any cloud tool.

**The honest gap.** Strictly, only the district can make a vendor its "school official". When an individual SLP clicks "I agree", that's a gray area, and many Texas districts require approval of any app holding student data. The industry handles this by making approval quick:

- A **ready-to-sign TX-NDPA** (SLP Toolkit has a signed TX-NDPA with North East ISD on the SDPC registry).
- Public pages listing every **student data element** collected and why, the **subprocessors** we use, and our **security practices**.
- A named **privacy contact** (e.g. privacy@…).
- In the app, a plain note telling SLPs to check that their district allows it, with a one-click "send this to my district" packet.

So: **launch Personal (cloud sync) with the clickwrap agreement and the district-approval packet, and add District accounts once the first district asks.** Our duties (security, no ads or selling, deletion, breach notice) are the same under both, so the engineering doesn't change.

## 3. Architecture: privacy by design

- **End-to-end encryption.** Records are encrypted in the browser (WebCrypto AES-256-GCM, key derived from the user's secret, the same design as the desktop app lock). The server stores only ciphertext, so a server breach exposes no student data and staff can't read it.
  - Recovery for Personal accounts: a **recovery code** shown at signup that the SLP saves. We can't reset passwords, which is the price of not being able to read the data.
  - Recovery for District accounts: an **organization recovery key** held by the district admin, not by us. This keeps the district in "direct control" and lets it reassign a caseload when an SLP leaves.
  - Caveat: E2EE reduces risk but doesn't remove our school-official status; plan the contracts as if we could see the data.
  - Trade-off: with E2EE the server can't produce cross-caseload reports (e.g. Medicaid summaries), so those run in the admin's browser after decryption. Decide this before building District mode.
- **Tenant isolation.** One Durable Object (or D1 database) per account, and per district for District accounts, US location only. No cross-tenant queries.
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
- **Testing:** a third-party penetration test before paid Personal accounts go live (that's when student data first reaches the server), then yearly.
- **Insurance:** cyber liability coverage, which districts often require in contracts.
- **Later, if large districts ask:** SOC 2 Type II.

## 6. Paperwork to prepare

- A **student-data privacy policy** in plain language: no selling, no ads, no profiling, and the data elements, subprocessors, retention and deletion.
- **Terms of service** that can't be changed without notice to districts. Unilateral changes undermine "direct control".
- **Personal-account student data privacy agreement** (clickwrap at signup), modeled on the NDPA. It says we act as a school official, refer parent and law-enforcement requests to the SLP or district, delete within 30 days of cancellation, notify the user within 72 hours of a confirmed breach (and the district "immediately" when we know it, per Texas law), and give way to any district agreement.
- **District DPA (Texas):** the **TX-NDPA v1r6** through TXSPA/SDPC, with Exhibit E (general offer) and any district-specific Exhibit G/H, and register on the SDPC resource registry. Offer a generic signed agreement for districts outside TXSPA. For other states later, use the [SDPC National Data Privacy Agreement v2](https://privacy.a4l.org/national-dpa) with that state's exhibits.
- A **"for your district" packet** an SLP can forward: the data elements list, subprocessors, security summary, the signed TX-NDPA template, and a privacy contact.
- A standard **security questionnaire** answer set. Texas districts often use their own forms or the TXSPA vendor questions, and may ask about TX-RAMP.
- A public **data inventory** (every field we store and why) and **subprocessor list**.
- The accessibility report (VPAT/ACR).
- A data destruction procedure and certificate template.

## 7. Roadmap

| Phase | Work | Rough cost |
|---|---|---|
| 0. Validate | Talk to SLPs (price, must-have features) and 2–3 Texas district special-ed or technology officers (or a regional Education Service Center). Confirm a staff-only SLP planner can be approved through the TX-NDPA + Exhibit E. | time |
| 1. Local-only web app | Browser-only storage, encryption, offline support, no server copy of student data. Can launch right away as the free tier. | ~1–2 weeks |
| 2. Foundations | Privacy policy, ToS, Personal clickwrap agreement, data elements and subprocessor pages, district packet, security plan, incident plan, Texas lawyer review | lawyer review roughly $2k–10k |
| 3. Personal accounts (paid) | Sign-up and billing, E2EE sync across devices, recovery code, per-student export/delete, deletion after cancel, pen test and cyber insurance before launch | ~3–5 weeks; pen test ~$3k–15k; insurance ~$1k–3k/yr |
| 4. District accounts | District-owned accounts and admins, converting personal accounts by invitation, caseload transfer, SSO, audit log, district recovery key, TX-NDPA + Exhibit E signed with a pilot Texas district, WCAG audit and accessibility report | ~3–5 weeks |
| 5. Scale | Other Texas districts join through Exhibit E; Medicaid documentation reports; TX-RAMP if districts ask; other states' exhibits; SOC 2 if requested | SOC 2 ~$15k–50k |

## 8. Worth doing now in the desktop app

- **Bug-report screenshots** can show student names. A teacher sending one to us is arguably a disclosure of education records. The box is already unticked by default with a warning. Consider removing screenshots or blurring the page before capture.
- Add a "please don't include student names" hint to the bug and feedback text boxes.
- Keep analytics free of anything that could point to a student (true today: fixed event names and coarse buckets only).
- Publish a short privacy page listing what the desktop app sends: usage counts if allowed, and bug reports only when sent.

## 9. Questions for the lawyer

1. With end-to-end encryption, does storing ciphertext still make us a school official? (Assume yes.)
2. How much risk do we (and the SLP) carry when an individual SLP signs up under our clickwrap agreement without district approval, and what should the signup flow say about checking with the district?
3. Does the TX-NDPA v1r6 plus Exhibit E need changes for an end-to-end-encrypted design (e.g. how "Provider access" and data return are worded)?
4. Liability caps and insurance amounts Texas districts typically require.
5. Does the Texas Data Privacy and Security Act add duties for us as a district's processor, or does the FERPA exemption cover it?
6. Is TEA's HB 18 parental-consent standard (§32.1021) triggered by a staff-only tool?
7. How long we should keep audit logs after contract end, given IDEA's access-record rules and TSLAC Schedule SD.
