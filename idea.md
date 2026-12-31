# TradeLedger: Job Cost Capture & Reconciliation

Working name. Version 0.2, 22 Dec 2026. Status: pre-validation. Build the prototype and interview in parallel.

---

## 1. One-line product

A financial control layer between a contractor's field-service software and accounting software. It matches field purchases, labour and extra work to the right job, queues the exceptions for the office, and shows the owner what is known, what is missing and what needs approval.

It does not replace Jobber, Housecall Pro, ServiceTitan or QuickBooks.

## 2. Problem

Contractors with software still reconstruct job costs by hand.

Evidence so far (public, not yet validated by our own interviews):

- G&M Outdoor Services (Jobber + QuickBooks): office staff allocate expenses and split payroll across jobs manually.
- Landscaping owners: crews write supplies and time on paper or truck agendas, then someone re-keys them into a spreadsheet weekly.
- Plumbing/heating owner: receipts pile up, job allocation is guessed afterward, and future pricing suffers.
- HVAC install company on Jobber: technician notes become double work when the office builds quotes and invoices.
- HVAC accountant interview: install margins leak through unquoted materials, extra labour, supply-house purchases and missing purchase-order control.

Caveats: about 8 distinct accounts, only 2 or 3 in the target size band, Reddit selection bias, and no willingness-to-pay evidence yet.

## 3. Target customer

- Installation-heavy contractors: landscaping install and hardscaping first, HVAC install second.
- 5 to 30 field employees, owner plus an office manager or bookkeeper.
- Already on a field-service tool (Jobber first) and QuickBooks Online.
- Not targeted: solo operators, large enterprise contractors, routine maintenance only.

## 4. Product scope

### MVP wedge (build this first)

1. **Unmatched cost queue.** Pull jobs, expenses and time from the FSM. Flag expenses with no job, ambiguous job, duplicates or missing receipts. Office confirms with one tap.
2. **Field capture.** Technician sends a receipt photo or short voice note. System extracts amount, vendor and date, proposes a job, and asks for confirmation only when uncertain.
3. **Estimate vs actual and change-order alerts.** Compare estimated vs recorded materials and hours. Alert on extra work with no approved change order.

### Alerts (MVP)

| Alert | Trigger |
|---|---|
| Unmatched expense | Expense with no job after N hours, or matching confidence below threshold |
| Missing receipt | Expense with no attachment above a set amount |
| Margin deterioration | Recorded cost passes a set share of estimated cost before job completion |
| Unbilled extra | Extra labour or materials logged with no change order or invoice line |
| Duplicate | Same vendor, amount and date across records |

### Output principle

Never show a profit number as final while costs are unmatched. Every job shows: **known cost, unmatched cost, estimated cost, variance, status (Complete / Needs review).**

### Explicit non-goals

CRM, scheduling, booking site, full accounting system, generic AI assistant, or a dashboard that depends on manual entry.

## 5. Architecture

### 5.1 Stack (matches existing skills)

- Next.js + TypeScript (office web app, technician PWA)
- NestJS API + background workers
- PostgreSQL (system of record) + object storage for receipt images
- Queue (BullMQ/Redis) for webhook intake and sync jobs
- Vision/LLM extraction service for receipts and voice transcripts

### 5.2 Components

```
Technician PWA ──► Capture API ──► Extraction (OCR/LLM) ──┐
Office web app ◄── Review API  ◄── Matching engine ◄───────┤
                                                          │
Integration layer (per provider adapter)                  │
  Jobber (GraphQL + webhooks) ──► Ingest queue ───────────┤
  Housecall Pro (REST)        ──►                         │
  ServiceTitan (REST)         ──►                         │
  QuickBooks Online (REST)    ◄──► Sync (write approved)  │
                                                          ▼
                                                  PostgreSQL
```

1. **Provider adapters.** One interface per provider: `listJobs`, `listExpenses`, `listTimeEntries`, `createExpense`, `attachReceipt`, `subscribe`. Everything is normalised into our schema so the rest of the app is provider-agnostic.
2. **Ingest queue.** Webhooks must be acknowledged fast (Jobber requires a response within 1 second and delivers at least once), so the endpoint only verifies the signature, enqueues the event, and returns 200. Workers fetch the current object and upsert idempotently.
3. **Extraction service.** Receipt photo to vendor, date, total, line items. Voice note to transcript to structured extras (item, quantity, job reference).
4. **Matching engine.** Scores candidate jobs for each unmatched record (see 5.4).
5. **Review queue.** Office UI: confirm, reassign, split across jobs, dismiss. Every decision is stored as training data for the matcher.
6. **Variance engine.** Compares estimate lines vs actual lines per job and fires alerts.
7. **Accounting sync.** Writes approved job costs back to QuickBooks (and the FSM where its API allows).

### 5.3 Core data model

| Table | Key fields |
|---|---|
| org | id, plan, timezone |
| connection | org_id, provider, tokens (encrypted), scopes, status, last_sync |
| job | org_id, provider, external_id, customer, status, estimate_total, start/end |
| estimate_line | job_id, type (material/labour/other), qty, unit_cost |
| cost_record | job_id (nullable), source (fsm/qbo/capture), type, amount, vendor, date, receipt_url, status (matched/unmatched/disputed), confidence |
| time_entry | job_id, worker, minutes, loaded_rate |
| change_order | job_id, amount, approved flag |
| match_decision | cost_record_id, candidate_job_ids, chosen_job_id, decided_by, features |
| alert | org_id, job_id, type, severity, state |
| audit_log | actor, action, before/after |

Implemented model: see `docs/architecture.md` and `convex/schema.ts`. Three refinements from API research. Cost to job is a `cost_allocation` row (one for a normal confirm, several for a split) instead of `cost_record.job_id`. Labour stays in `time_entry` because a timesheet and a receipt do not share fields. Jobber's `Expense` has no vendor, category or receipt field, so vendor and evidence are ours and QuickBooks is the write target.

The same real expense can arrive twice, as a Jobber expense and as the QuickBooks purchase or the captured receipt. A `cost_record_link` row pairs them and the weaker row becomes `superseded`, so job cost counts the money once while both records stay auditable. Labour needs a rate neither provider supplies, so it resolves per time entry, then per worker, then per org default.

### 5.4 Matching approach

Start with deterministic scoring, add ML only after real decisions are stored.

Signals per candidate job:

- Receipt date vs job visit dates and crew assignment
- Purchaser vs crew members on that job that day
- Vendor and category vs estimate lines (e.g. pavers vs hardscape job)
- Amount vs estimated material cost
- Job location vs purchase location if available
- Past decisions by the same office (vendor to job-type patterns)

Output: ranked candidates with confidence. Above a high threshold, auto-propose. In the middle band, ask. Below, leave in the queue. **Never silently assign.**

### 5.4.1 Capture channels

Technicians send a receipt photo or a short voice note from their phone. SMS first, because US crews text and one Twilio adapter covers iPhone and Android. WhatsApp second, behind the same interface. iMessage is not buildable: there is no open API and the approved route expects the customer to start the chat.

The reply is one tap: "Got $480.00 Home Depot. Johnson install? Reply Y or 2 for Maple St." Confirming allocates the cost; "N" leaves it in the office queue. If the photo cannot be read, the bot asks for the total instead of guessing.

### 5.5 Security and trust

- OAuth tokens encrypted at rest, least-privilege scopes, refresh-token rotation.
- Per-org tenant isolation.
- Immutable audit log of every cost edit.
- Read-only mode by default. Writes back to QuickBooks/FSM only after explicit approval.

## 6. Integration research

Confidence tags: **[Confirmed]** seen in official or detailed docs this session. **[Reported]** from third-party summaries. **[Verify]** must be checked hands-on before building on it.

### 6.1 Jobber (primary target)

| Item | Finding |
|---|---|
| API type | Single GraphQL endpoint, `https://api.getjobber.com/api/graphql`. [Confirmed] |
| Auth | OAuth 2.0 authorization-code grant, scoped tokens, refresh-token rotation. [Confirmed] |
| Versioning | Date-based via `X-JOBBER-GRAPHQL-VERSION` header (docs example `2025-04-16`). [Confirmed] |
| Objects | Clients, Requests, Quotes, Jobs, Invoices, Visits, Properties, Products, Services, Expenses, TimeSheetEntries, Users, Accounts, CustomFieldConfigurations. [Confirmed] |
| Webhooks | Configured per app in the Developer Center. Must respond within 1 second, at-least-once delivery, signed with the app secret, thin payload (fetch object after). Scopes gate which events you receive. [Confirmed] |
| Rate limits | Leaky-bucket query-cost budget (reported 10,000 points default, 500 points/sec restore) plus 2,500 requests per 5 minutes. Cost shown in `extensions.cost`. [Reported] |
| Mutations | Create/edit/delete on most objects. [Reported] |
| Expense write + receipt upload via API | **[Verify]** Check the schema in GraphiQL for the expense create mutation, linked job field, and whether a receipt file can be attached through the API. This decides whether we can write back to Jobber or only read. |
| Time entries to jobs | `TimeSheetEntries` exist as a queryable object, so labour read looks feasible. [Confirmed object, Verify job linkage fields] |
| Marketplace/approval | Apps can stay private/draft while building, publishing adds review. Adding scopes after publishing forces all connected accounts to re-authorise. [Confirmed] |

**Competitive finding (important):** Jobber already offers receipt capture with AI auto-fill on the Plus plan, or on Connect/Grow with the Bookkeeping add-on. Expenses are linked to jobs in-app. Our value cannot be "scan a receipt and link it to a job." It has to be the exceptions Jobber doesn't catch: unmatched or late purchases, supply-house runs with no job reference, split costs, duplicates, extras with no change order, and reconciliation against QuickBooks.

### 6.2 QuickBooks Online

| Item | Finding |
|---|---|
| API type | REST/JSON, base `https://quickbooks.api.intuit.com/v3/company/<realmId>`. [Confirmed] |
| Auth | OAuth 2.0 through the Intuit developer portal. [Confirmed] |
| Expenses | `Purchase` entity supports create/update; lines can carry customer and project references. [Confirmed via integrator docs, Verify exact fields for your minor version] |
| Receipts | `Attachable` resource uploads a file and links it to a transaction such as a Purchase. [Confirmed] |
| Change detection | Change Data Capture endpoint exists for polling modified entities. [Reported] Webhooks also exist. [Verify] |
| Job costing | Depends on the customer's QBO plan and use of Projects/Classes. [Verify] |
| Production approval | Intuit app review/production keys required for real customers. [Verify timeline] |

Role in our product: destination for approved job costs and the source of truth for what was actually paid (bank-fed expenses). Reconciling QBO purchases against FSM jobs is the heart of the unmatched queue.

### 6.3 Housecall Pro

| Item | Finding |
|---|---|
| API type | REST/JSON, `https://api.housecallpro.com`, docs on Stoplight. [Confirmed] |
| Access | Public API available on the MAX or XL plan, or to approved integration partners. API key for a Pro, OAuth 2.0 for partners. [Confirmed 22 Dec 2026, Verify current pricing and the 8-user ceiling] |
| Auth | API keys (`Authorization: Token ...`) and OAuth 2.0 for partner apps. [Reported] |
| Resources | Customers, leads, jobs, estimates, invoices, payments, employees, schedule items, line items. [Reported] |
| Webhooks | Available for customer, estimate, invoice, job events. [Reported] |
| Expenses/receipts | **Not seen in the resource list.** [Verify] If absent, we can read jobs and invoices but not write or read field expenses, so HCP support is weaker than Jobber. |
| Support | No dedicated developer support, so expect slower debugging. [Reported] |

### 6.4 ServiceTitan

| Item | Finding |
|---|---|
| API type | REST, large endpoint set across accounting, inventory, job planning, payroll, pricebook, projects. [Confirmed via endpoint catalogue] |
| Relevant endpoints | Inventory purchase orders, receipts, vendors; accounting invoices, inventory bills, journal entries; payroll job timesheets. [Confirmed] |
| Auth | Client ID/secret plus app key and tenant ID via developer portal. [Confirmed] |
| Fit | Strong data model for our purpose, but ServiceTitan customers are larger and already have purchasing and costing. Treat as a later integration, not an MVP target. |
| Access/approval | Developer portal credentials and app approval process. [Verify] |

### 6.5 Others worth checking later

- **LMN / Aspire** (landscaping): large landscaping players with built-in costing. Check API availability before deciding if they are competitors or integrations.
- **Workyard** (time tracking), **Expensify/Ramp/Dext** (receipt and spend tools): overlapping point solutions; map where they stop (job link).
- **Unified API vendors** (Merge, Apideck, Ampersand): can shorten QuickBooks and FSM integration time at a cost per connection. Evaluate against building adapters ourselves.

### 6.6 Integration matrix

| Capability needed | Jobber | Housecall Pro | ServiceTitan | QuickBooks |
|---|---|---|---|---|
| Read jobs | Yes | Yes | Yes | Customers/projects |
| Read expenses | Yes (verify fields) | Not seen | Via purchase orders/bills | Yes (Purchase) |
| Write expense | Verify | Not seen | Verify | Yes |
| Receipt attach | Verify | Not seen | Verify | Yes (Attachable) |
| Read time/labour | Yes (verify) | Verify | Yes | Time entries (verify) |
| Webhooks | Yes | Yes | Yes (verify) | Yes (verify) |
| Plan barrier | Plan-dependent features | MAX or XL plan | Enterprise-oriented | Any plan, API approval |

## 7. Build plan

**Week 1: feasibility**
- Create a Jobber developer account and a test Jobber account. Run GraphiQL: read jobs, expenses, time entries. Test expense create and receipt attach.
- Create an Intuit developer sandbox. Create a Purchase with line project/customer ref and attach a receipt.
- Record results here and update section 6 tags.

**Week 2: prototype**
- Normalised schema, Jobber read adapter, QuickBooks read adapter, seeded fake data (landscaping and HVAC install jobs).
- Unmatched queue UI with one-tap confirm. Deterministic matcher.

**Week 3: capture and alerts**
- Receipt photo upload with extraction, voice note to proposed cost record.
- Margin deterioration, missing receipt, unbilled extra alerts.

**Week 3 onward: interviews with prototype open**
- 10 operators (5 landscaping install, 5 HVAC install), 5 to 30 field staff.
- Ask for a real completed job walkthrough. Record: minutes to reconcile one job, % of purchases job-linked at purchase time, % labour job-linked, missing receipts per week, unbilled extras found, hours of office time per week, current cost of that time, what they would pay.

## 8. Decision rules

- **Continue** if at least 3 of 10 interviewees show weekly manual matching or missed extras they would pay to remove.
- **Narrow** if the pain is real but only in one vertical or one FSM.
- **Pivot or stop** if most already have a working process in their FSM, or the cost is cheaper than a bookkeeper hour.

## 9. Key risks

| Risk | Mitigation |
|---|---|
| FSM APIs don't expose expense write/receipt attach | Feasibility week 1. Fall back to read-only plus QuickBooks write, or a capture-first app that owns the receipt |
| Jobber's built-in receipt capture covers the basics | Position on exceptions and reconciliation, not capture |
| Housecall Pro API gated to the MAX or XL plan | Prioritise Jobber and QuickBooks first |
| Pain is time, not money, and a bookkeeper is cheaper | Measure office hours and cost per interview |
| Technicians won't use a new capture flow | Keep it to photo or voice, in a PWA, no login friction |
| Webhook limits (1 second response, at-least-once) | Queue-first intake, idempotent upserts |
| Mis-assigned costs erode trust | Never auto-assign silently, audit log, show unmatched cost on every job |

## 10. Open questions

1. Does Jobber's API let us create expenses and attach receipts, and link them to jobs and visits?
2. Can we read Jobber time entries with job and rate info accurate enough for loaded labour?
3. Which QuickBooks plans expose project job costing, and what share of target customers use it?
4. Who pays, the owner or the office manager, and at what price per month?
5. Is landscaping or HVAC install the faster first vertical?

## 11. Sources checked this session

- Jobber Developer Center and API docs: developer.getjobber.com (overview, webhooks, building an app), plus the api-evangelist Jobber API summaries.
- Jobber Help Center: expenses and receipt capture articles.
- Intuit developer docs: attach images and notes (Attachable), plus integrator references for Purchase.
- Housecall Pro: docs.housecallpro.com index, api-evangelist summary, Rollout and Activepieces guides.
- ServiceTitan: endpoint catalogue via the Titanpy library.
- Operator evidence: G&M Outdoor Services interview, HVAC Know It All accountant interview, and the Reddit threads from the earlier research.

Items tagged [Reported] and [Verify] come from third-party summaries and must be tested against the live docs or sandbox before they drive design decisions.
