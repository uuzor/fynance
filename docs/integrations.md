# Provider API research

What the field service and accounting APIs actually expose, read on 22 Dec 2026 from official docs. This document feeds `docs/architecture.md`.

Confidence tags follow `idea.md`:

- **[Confirmed]** seen in official docs during this session.
- **[Reported]** from secondary sources or a catalogue, not read field by field.
- **[Verify]** must be checked hands-on before we build on it.

Method: Jobber and Housecall Pro docs fetched directly. Jobber object schemas come from the SDL printed on `developer.getjobber.com/docs/`. QuickBooks Online entity pages were read in the Intuit developer portal. ServiceTitan's developer portal is a single-page app whose API detail routes did not resolve without a signed-in session, so ServiceTitan stays at catalogue level.

---

## 1. Jobber

### 1.1 Transport

| Item | Value | Tag |
|---|---|---|
| Endpoint | `POST https://api.getjobber.com/api/graphql` (single GraphQL endpoint) | [Confirmed] |
| Headers | `Authorization: Bearer <token>`, `X-JOBBER-GRAPHQL-VERSION: <date>`, `Content-Type: application/json` | [Confirmed] |
| Versions | Date based, e.g. `2025-04-16`, supported at least 12 months, warning returned near end of support | [Confirmed] |
| Object IDs | `EncodedId`, base64 of `gid://Jobber/<Type>/<id>` (e.g. `Z2lkOi8vSm9iYmVyL0NsaWVudC8xMTkxOTUzNDA` decodes to `gid://Jobber/Client/119195340`). Strings, pass straight between calls | [Confirmed] |
| Pagination | `first`/`last` required on collections; without it the API assumes up to 100 nodes and charges full estimated cost | [Confirmed] |
| Response metadata | `extensions.cost.requestedQueryCost`, `actualQueryCost`, `throttleStatus.maximumAvailable/currentlyAvailable/restoreRate`, `extensions.versioning.version` | [Confirmed] |
| Error shape | Top level `errors[]` with HTTP 200 (throttling, auth, bad arguments); mutation business failures come back as `data.<mutation>.userErrors[]` with `message` and `path` | [Confirmed] |
| Rate limit | 10,000 cost points per app/account pair, restoring 500 points/sec, plus 2,500 requests per 5 minutes | [Confirmed] |

Two consequences for us:

1. Cost-based throttling means every read has a price we can read *after* the fact, so the client must keep its own budget estimate and back off before hitting zero.
2. HTTP 200 with `errors` means the transport layer cannot treat status codes as success. GraphQL errors must be parsed and classified.

### 1.2 Auth

- OAuth 2.0 authorization-code grant. Access tokens expire after 60 minutes; refresh tokens are long lived and rotate. [Confirmed]
- PKCE with `S256` is required on every authorization request, `code_verifier` 43-128 unreserved characters, `code_challenge` derived, never sent in the authorization URL. [Confirmed]
- Scopes are configured per app in the Developer Center and shown to the user on the consent screen. Webhook topics require the matching read scope. [Confirmed]
- Apps published to the marketplace must handle `APP_DISCONNECT`. [Confirmed]

### 1.3 Object graph

```text
Account
  ├─ Client ──── Property ──── Job ─┬─ Visit ──── TimeSheetEntry
  │                                 ├─ Expense
  │                                 ├─ JobLineItem  (from ProductOrService)
  │                                 ├─ Quote ──── QuoteLineItem
  │                                 ├─ Request ── Assessment
  │                                 └─ Invoice ── InvoiceLineItem / PaymentRecord
  └─ User  (assigned to visits, owns timesheets, enters expenses)
```

### 1.4 Objects we depend on

`Job` — the anchor for every cost match.

| Field | Type | Note |
|---|---|---|
| `id` | `EncodedId!` | |
| `jobNumber` | `Integer!` | Human-facing number |
| `title`, `instructions` | `String` | |
| `jobStatus` | `JobStatusTypeEnum!` | |
| `jobType` | `JobTypeTypeEnum!` | |
| `client`, `property` | `Client!`, `Property` | |
| `quote`, `request` | `Quote`, `Request` | Upstream sales context |
| `startAt`, `endAt`, `completedAt` | `ISO8601DateTime` | |
| `total` | `Float!` | Chargeable amount |
| `invoicedTotal`, `uninvoicedTotal` | `Float!` | |
| `completedAndUninvoicedVisitsCount/Total` | `Int!`, `Float!` | Visit-billed jobs only |
| `lineItems` | `JobLineItemConnection!` | |
| `expenses` | `ExpenseConnection!` | |
| `timesheetEntries` | `TimeSheetEntryConnection!` | |
| `visits` | `VisitConnection!` | |
| `invoices` | `InvoiceConnection!` | |
| `jobCosting` | `JobCosting` | Jobber's own profitability fields, shape not documented |
| `billingType` | `BillingStrategy!` | |
| `createdAt`, `updatedAt` | `ISO8601DateTime!` | `updatedAt` is the delta-sync candidate |
| `customFields` | `[CustomFieldUnion!]!` | |

`Visit` — the work window that anchors date and crew matching.

| Field | Type |
|---|---|
| `id`, `job`, `client`, `property` | `EncodedId!`, `Job!`, `Client!`, `Property!` |
| `startAt`, `endAt`, `duration` | `ISO8601DateTime`, `Int` (minutes) |
| `isComplete`, `completedAt`, `completedBy` | `Boolean!`, `ISO8601DateTime`, `String` |
| `assignedUsers` | `UserConnection` |
| `visitStatus` | `VisitStatusTypeEnum!` |
| `invoice` | `Invoice` |
| `lineItems`, `timeSheetEntries` | connections |
| `title`, `instructions`, `allDay`, `arrivalWindow` | misc |

`Expense` — the important gap.

```graphql
type Expense {
  id: EncodedId!
  createdAt: ISO8601DateTime!
  date: ISO8601DateTime!
  description: String
  enteredBy: User
  linkedJob: Job
  paidBy: User
  reimbursableTo: User
  title: String!
  total: Float
  updatedAt: ISO8601DateTime!
}
```

What is **not** in the type: vendor or merchant, category or account code, receipt or file attachment, line items, tax, payment method, currency. [Confirmed from the printed SDL]

Implications, and these are load-bearing for the product:

- A Jobber expense arrives as *amount + date + title + optional job link*. Nothing else.
- We cannot read a receipt image through the API, so receipt capture has to live in our app. Jobber's own receipt photos, if any, are not exposed. [Verify with a live query]
- We cannot record a vendor, so vendor attribution is ours. That is fine: vendor-normalised spend is a wedge feature, not a duplicate of Jobber.
- `linkedJob` is authoritative when present. Treat it as a confirmed match with `match_method = 'provider_link'` rather than a guess.

`TimeSheetEntry` — labour source.

| Field | Type | Note |
|---|---|---|
| `id` | `EncodedId!` | |
| `job`, `visit`, `client` | `Job`, `Visit`, `Client` | Nullable job, so unlinked labour exists |
| `user` | `User` | Who worked |
| `startAt` | `ISO8601DateTime!` | |
| `endAt` | `ISO8601DateTime` | |
| `finalDuration` | `Seconds!` | Seconds, not minutes |
| `labourRate` | `Float` | Bill or cost rate, semantics [Verify] |
| `approved`, `approvedBy`, `payable`, `paidBy` | approval workflow | |
| `ticking` | `Boolean!` | Timer still running |
| `timeSheetCategory` | `TimeSheetEntryConfigurationCategory` | |
| `visitDurationTotal` | `Int!` | Seconds on the related visit |

`Invoice`, `Quote`, `ProductOrService`, `Property`, `Client`, `User` are all documented with field lists; the fields we need are captured in the mapping tables in §6.

### 1.5 Webhooks

- Configured per app in the Developer Center: one topic plus one URL per webhook. Topics are `OBJECT_ACTION` and enumerate as `WebHookTopicEnum` in the schema. [Confirmed]
- Payload is thin, it identifies but does not carry the object:

```json
{
  "data": {
    "webHookEvent": {
      "topic": "CLIENT_CREATE",
      "appId": "3ef22a50-072d-430c-a78f-b7646657560b",
      "accountId": "MQ==",
      "itemId": "MQ==",
      "occurredAt": "2026-07-16T16:31:31-06:00"
    }
  }
}
```

- Must respond within 1 second; process asynchronously. [Confirmed]
- At-least-once delivery, so handlers must be idempotent. [Confirmed]
- A single user action can fire the same topic more than once, typically about a second apart (adding a payment fires `INVOICE_UPDATE` twice). Deduplicate on `itemId` plus topic in a short window, or make handling idempotent. [Confirmed]
- Authenticity: base64 HMAC-SHA256 of the raw request body using the app's OAuth client secret, sent in `X-Jobber-Hmac-SHA256`. Compare in constant time. [Confirmed]
- Apps created before 8 Dec 2023 use `occuredAt` (typo); before 11 Apr 2022 the content type is form-encoded. We only create new apps, so JSON plus `occurredAt`. [Confirmed]
- `APP_DISCONNECT` handling is mandatory for marketplace apps. [Confirmed]

### 1.6 What is still unverified on Jobber

- The exact mutation and input type for creating an expense, and whether `linkedJob` is settable. [Verify]
- Whether an expense can carry a file, or whether a separate attachment mutation exists. [Verify]
- Field shape of `JobCosting`. [Verify]
- Whether collection queries accept an `updatedAt`/`since` filter for delta sync. [Verify]
- The full `WebHookTopicEnum` list (only visible in Developer Center or GraphiQL). [Verify]

---

## 2. QuickBooks Online

### 2.1 Transport

| Item | Value | Tag |
|---|---|---|
| Base URLs | `https://quickbooks.api.intuit.com`, sandbox `https://sandbox-quickbooks.api.intuit.com` | [Confirmed] |
| Path | `/v3/company/<realmID>/<entity>` | [Confirmed] |
| Query | SQL-like: `GET /v3/company/<realmID>/query?query=select * from Purchase where TotalAmt < '100.00'` | [Confirmed] |
| Auth | OAuth 2.0 via the Intuit developer portal; tokens are per realm | [Confirmed] |
| Versioning | `minorversion` query parameter selects a minor version | [Reported] |
| Concurrency | `SyncToken` on every entity; a stale token fails the update | [Confirmed] |
| CDC | `ChangeDataCapture` entity returns changes since a timestamp | [Reported] |
| Webhooks | Entity change notifications, HMAC verified | [Reported] |

### 2.2 `Purchase` — the write target for a job cost

| Field | Required | Note |
|---|---|---|
| `PaymentType` | Yes | `Cash`, `Check`, `CreditCard` |
| `AccountRef` | Yes | Bank account for Check, card account for CreditCard |
| `Line[]` | Yes | `AccountBasedExpenseLine` on create; `ItemBasedExpenseLine` when Products and Services for purchase is enabled |
| `TxnDate` | Optional | Posting date, defaults to server date |
| `EntityRef` | Optional | Party the expense is for: `Vendor`, `Customer`, or `Employee` |
| `DocNumber` | Optional | 21 chars; duplicate handling depends on `VendorAndPurchasesPrefs.UseCustomTxnNumbers` |
| `PrivateNote` | Optional | Maps to the Memo field, 4000 chars |
| `CurrencyRef` | Conditional | Required when multicurrency is on |
| `DepartmentRef` | Optional | When department tracking is on |
| `LinkedTxn[]` | Optional | `ReimburseCharge` only |
| `Credit` | Optional | `true` = refund, CreditCard only |
| `PrintStatus` | Optional | Check only |
| `TotalAmt` | Read only | Server computed, must equal the sum of line amounts |

Line detail carries `AccountRef`, `Amount`, `Description`, `BillableStatus`, `TaxCodeRef`, and references we care about: `CustomerRef` and `ProjectRef` (a project reference appears in Intuit's own sample payloads). [Confirmed for `ProjectRef` presence in sample data, Verify naming on your minor version]

Update semantics: full update, the request must include all writable fields, omitted fields are set to NULL, `Id` and `SyncToken` required. Delete is `POST /purchase?operation=delete` with `Id` and `SyncToken`.

Related entities we may need instead of or alongside `Purchase`: `Bill` (vendor bill, accrual), `BillPayment`, `VendorCredit`, `JournalEntry`, `ReimburseCharge` (owner reimbursements), `RefundReceipt`.

### 2.3 `Attachable` — receipts

| Field | Note |
|---|---|
| `FileName` | Required for file attachments, up to 1000 chars |
| `Note` | Standalone note or note about the file, 2000 chars |
| `Category` | `Contact Photo`, `Document`, `Image`, `Receipt`, `Signature`, `Sound`, `Other` |
| `ContentType`, `Size`, `FileAccessUri`, `TempDownloadUri`, `ThumbnailTempDownloadUri` | Returned for files |
| `AttachableRef` | `EntityRef.type` plus `EntityRef.value` of the target transaction |
| `Lat`, `Long`, `PlaceName`, `Tag` | Optional capture metadata |

- Upload: `POST /v3/company/<realmID>/upload`, `multipart/form-data`, multiple files per request, total request under 100 MB. Metadata can ride along in the same request. [Confirmed]
- Note-only: `POST /v3/company/<realmID>/attachable`. [Confirmed]
- Download: `GET /v3/company/<realmID>/download/<attachableId>` returns a temporary URL valid 15 minutes. [Confirmed]
- Query by target: `select Id from attachable where AttachableRef.EntityRef.Type = 'purchase' and AttachableRef.EntityRef.value = '611'`. [Confirmed]

### 2.4 `TimeActivity` — labour

| Field | Note |
|---|---|
| `NameOf` | `Employee` or `Vendor`, required |
| `EmployeeRef` / `VendorRef` | Matching the `NameOf` value |
| `CustomerRef` | Customer **or job** |
| `ProjectRef` | Project associated with the time |
| `ItemRef` | Service item |
| `ClassRef`, `DepartmentRef` | When tracking is enabled |
| `TxnDate` | Posting date |
| `Hours`, `Minutes` or `StartTime`/`EndTime` | One shape or the other |
| `BreakHours`, `BreakMinutes` | Optional |
| `HourlyRate` | Bill rate, required when billable |
| `CostRate` | Pay rate, this is our labour cost input |
| `BillableStatus` | `Billable`, `NotBillable`, `HasBeenBilled`; read only, flips when invoiced |
| `Description`, `Taxable` | |

`BillableStatus` being read-only matters: we cannot mark time as billed, we can only observe it after an invoice is created.

### 2.5 What is still unverified on QuickBooks

- Exact webhook payload shape, entity list, and `intuit-signature` HMAC details. [Verify]
- CDC entity list and practical latency. [Verify]
- Whether `Request-Id` is honoured as an idempotency key on create. [Verify]
- Rate limits per realm (commonly cited as 500 requests/minute per realm). [Verify]
- `ProjectRef` availability and naming on the current minor version. [Verify]

---

## 3. Housecall Pro

Read from the docs landing page, which is a Stoplight project. The endpoint-level reference did not render for an anonymous reader this session.

| Item | Value | Tag |
|---|---|---|
| API type | REST/JSON, docs at `docs.housecallpro.com` | [Confirmed] |
| Plan gate | Public API available to Pros on the **MAX or XL** plan, and to third-party software companies building an integration | [Confirmed] |
| Auth (Pro) | API key generated in the HCP app | [Confirmed] |
| Auth (partner) | OAuth 2.0 for verified integration partners | [Confirmed] |
| Partner route | Email `apideveloper@housecallpro.com` with company and integration details; contractual agreement required | [Confirmed] |
| Documented capabilities | Create/get customers, employees, jobs; create, get, add attachments and links to jobs; webhooks for job, estimate, customer, invoice and payment events | [Confirmed] |
| Rate limit | 429 with `RateLimit-Reset` (epoch) header | [Confirmed] |
| Partner Jobs API | For companies that *generate* leads or work orders. Accounting and workflow tools are explicitly told not to use it | [Confirmed] |

The attachments-and-links-to-jobs capability is the interesting one: unlike Jobber, HCP looks like it may accept a file against a job. [Verify the endpoint shape and whether a job can also carry a cost/expense object]

Expenses are still the open question. The landing page lists customers, employees, jobs, estimates, invoices, payments, attachments, links, webhooks, and no expense resource. [Verify against the full endpoint list] If there is no expense object, HCP support is read-jobs plus our own capture, with no write-back of costs.

Note for the spec: `idea.md` §6.3 says MAX only. The current docs say MAX **or XL**. [Confirmed correction]

---

## 4. ServiceTitan

| Item | Value | Tag |
|---|---|---|
| Docs | `developer.servicetitan.io`, single-page app, API detail routes require a session | [Confirmed] |
| Access | Partner/developer account plus tenant app registration and client credentials | [Reported] |
| Shape | Tenant-scoped REST, `/jpm/v2/tenant/{tenant}/jobs`, `/jpm/v2/tenant/{tenant}/appointments` | [Reported] |
| Accounting | `/accounting/v2/tenant/{tenant}/invoices`, payments, adjustments | [Reported] |
| Inventory | `/inventory/v2/tenant/{tenant}/purchase-orders`, receipts, returns | [Reported] |
| Payroll | `/payroll/v2/tenant/{tenant}/timesheets`, pay rates | [Reported] |
| Webhooks | Supported, subscription based | [Reported] |

ServiceTitan is an enterprise sale with a long access path. Keep the adapter interface provider-agnostic so it can be added later without schema changes, and do not spend the MVP budget here.

---

## 4b. Capture channels: Twilio SMS and WhatsApp

These are not cost sources. They are how a technician gets a receipt into the system, so the research question is narrower: can we receive media, and can we reply.

### Twilio SMS/MMS

| Item | Finding | Tag |
|---|---|---|
| Inbound webhook | `application/x-www-form-urlencoded` POST with `From`, `To`, `Body`, `MessageSid`, `NumMedia`, `MediaUrl{n}`, `MediaContentType{n}` | [Confirmed by protocol docs] |
| Media retrieval | The `MediaUrl` requires HTTP basic auth with the account SID and auth token; it is not a public link | [Confirmed] |
| Signature | `X-Twilio-Signature` = base64 HMAC-SHA1 over the full URL followed by every POST parameter sorted by key | [Confirmed] |
| Reply | `POST /2010-04-01/Accounts/{sid}/Messages.json` with `From`, `To`, `Body` | [Confirmed] |
| US compliance | 10DLC brand and campaign registration before production traffic; carrier review takes days | [Reported, Verify current rules] |
| Works on iPhone | Yes, it is plain SMS/MMS | [Confirmed] |

### WhatsApp Business Platform (Cloud API)

| Item | Finding | Tag |
|---|---|---|
| Inbound webhook | JSON `entry[].changes[].value.messages[]` with `id`, `from`, `type`, and `text.body` or `image.id` / `audio.id` / `document.id` | [Confirmed] |
| Media retrieval | `GET /{media-id}` returns a short-lived URL, then a second authenticated GET returns the bytes | [Confirmed] |
| Signature | `X-Hub-Signature-256` = `sha256=` + hex HMAC-SHA256 of the raw body using the app secret | [Confirmed] |
| Verification handshake | `GET` with `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge`; echo the challenge | [Confirmed] |
| Reply | `POST /{phone-number-id}/messages` with `messaging_product: whatsapp`, `to`, `type: text` | [Confirmed] |
| Free-form window | Replies allowed for 24 hours after the worker's last message; outside it a pre-approved template is required | [Confirmed] |
| Inbound cost | Inbound messages are free. Service messages are reported as charged after 1,000 free per number per month from 1 October 2026 | [Reported by the product owner, Verify against the rate card] |
| Setup | Meta business account, dedicated number, business verification. A BSP such as Twilio or 360dialog is faster to start | [Reported] |

### iMessage

No open API. Messages for Business runs through approved providers, requires Apple business registration, and is designed for a customer starting a chat from an Apple surface rather than a worker texting a number. Unofficial Mac-based bridges break Apple's terms and fail often. iPhone workers use SMS. [Reported, Verify if it ever becomes a requirement]

### Why SMS first

The target customers are US contractors and their crews mostly text. SMS reaches both iPhone and Android with one adapter, so it ships first and WhatsApp reuses the same pipeline behind `MessageChannel`.

## 5. Capability matrix

| Capability | Jobber | QuickBooks Online | Housecall Pro | ServiceTitan |
|---|---|---|---|---|
| Read jobs | Yes, `Job` with visits, lines, totals | Projects and customers, not jobs | Yes | Yes [Reported] |
| Read job cost lines | `Expense` (amount, date, title, optional job) | `Purchase`, `Bill`, `VendorCredit` | Not documented [Verify] | Purchase orders and inventory receipts [Reported] |
| Vendor on a cost | **No field** | `EntityRef` Vendor | n/a | Vendor on PO [Reported] |
| Receipt on a cost | **No field** | `Attachable` with `Category: Receipt` | Attachments and links to jobs [Verify] | Attachments [Reported] |
| Create a cost | Mutation exists [Verify] | `POST /purchase` | Not documented [Verify] | PO/invoice APIs [Reported] |
| Labour with cost rate | `TimeSheetEntry.finalDuration` + `labourRate` | `TimeActivity` with `CostRate`, `HourlyRate` | Not documented [Verify] | Timesheets with pay rates [Reported] |
| Webhooks | Yes, thin payload, HMAC | Yes, HMAC [Reported] | Yes for jobs/estimates/customers/invoices | Yes [Reported] |
| Delta sync | `updatedAt` filter [Verify] | CDC plus webhooks [Reported] | Daily pull [Verify] | Daily pull [Verify] |
| Rate limit shape | Cost budget 10k/500 per sec plus 2.5k req/5 min | Per-realm request cap [Verify] | 429 + `RateLimit-Reset` | Per-tenant quotas [Reported] |
| Access path | Self-serve developer app | Self-serve app plus production review | MAX/XL key, or partner agreement | Partner agreement |

The decisive line is **Vendor on a cost** and **Receipt on a cost**: neither exists on Jobber's `Expense`. Any design that assumes we can read the vendor or the receipt image from the FSM is wrong. The FSM tells us *that* money was spent on a job; vendor, category and evidence are ours to capture, and QuickBooks is where they get written.

---

## 6. Mapping to the canonical model

### 6.1 Jobs

| Canonical (`job`) | Jobber | QuickBooks Online | Housecall Pro |
|---|---|---|---|
| `source_external_id` | `Job.id` (EncodedId) | Customer/Project id | job id |
| `job_number` | `jobNumber` | n/a | job number |
| `title` | `title` | Project name | job name |
| `status` | `jobStatus` mapped to `unscheduled/scheduled/in_progress/completed/cancelled/archived`, raw kept in `raw_status` | n/a | status |
| `customer_id` | `Job.client` | `CustomerRef` | customer id |
| `property_id` | `Job.property` | n/a | address |
| `start_at`, `end_at`, `completed_at` | `Job.startAt/endAt/completedAt` | n/a | schedule |
| `quoted_total_cents` | `Quote.total` or `Job.total` | Estimate | estimate total |
| `invoiced_total_cents` | `Job.invoicedTotal` | Invoice total | invoice total |
| `qbo_project_id` | n/a | Project id used on write-back | n/a |

`Job.total` and `Quote.total` are `Float` in Jobber. Convert once at the boundary into integer cents and never carry floats past the normaliser.

### 6.2 Costs

| Canonical (`cost_record`) | Jobber `Expense` | QBO `Purchase` | Capture |
|---|---|---|---|
| `amount_cents` | `total` | `TotalAmt` (read only) / sum of `Line[].Amount` | extracted total, confirmed by user |
| `incurred_on` | `date` | `TxnDate` | extracted date |
| `description` | `title` + `description` | `Line[].Description` / `PrivateNote` | extracted merchant and items |
| `vendor_name_raw` | **absent** | `EntityRef.name` when type is Vendor | extracted merchant |
| `cost_type` | default `material` | from mapped `AccountRef` | from category or default |
| `source_external_id` | `Expense.id` | `Purchase.Id` | null |
| job link | `Expense.linkedJob` | `Line[].CustomerRef` / `ProjectRef` | our match decision |
| receipt | **absent** | `Attachable` | our `attachment` row |

### 6.3 Labour

| Canonical (`time_entry`) | Jobber `TimeSheetEntry` | QBO `TimeActivity` |
|---|---|---|
| `minutes` | `finalDuration / 60` | `Hours * 60 + Minutes`, or `EndTime - StartTime - Break` |
| `work_date` | `startAt::date` in org timezone | `TxnDate` |
| `started_at`, `ended_at` | `startAt`, `endAt` | `StartTime`, `EndTime` |
| `worker_id` | `user` | `EmployeeRef` or `VendorRef` |
| `bill_rate_cents` | `labourRate` [Verify semantics] | `HourlyRate` |
| `loaded_rate_cents` | absent, use `worker.loaded_rate_cents` | `CostRate` |
| job link | `job` (authoritative when set) | `CustomerRef` / `ProjectRef` |
| `source_external_id` | `TimeSheetEntry.id` | `TimeActivity.Id` |

### 6.4 Attachments

| Canonical (`attachment`) | QBO | Jobber | Capture |
|---|---|---|---|
| `storage_key` | `FileAccessUri` / `TempDownloadUri` fetched into our bucket | n/a | our S3 key |
| `sha256` | computed on download | n/a | computed on upload |
| `extracted` | n/a | n/a | vendor, total, date, line items, confidence |
| link | `AttachableRef` to the Purchase | n/a | `cost_record_id` |

### 6.5 StepFun AI

| Item | Finding |
|---|---|
| API shape | OpenAI-compatible `POST https://api.stepfun.ai/v1/chat/completions` [Confirmed] |
| Auth | `Authorization: Bearer <STEPFUN_API_KEY>` [Confirmed] |
| Models used | `step-3.7-flash` for vision and text; `step-5` is available when higher-quality OCR is worth the cost [Confirmed] |
| Vision input | `image_url` content part, base64 data URL, JPG/PNG/WebP/static GIF; `detail: "high"` for receipts [Confirmed] |
| Structured output | `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }` [Confirmed] |
| Limits | Keep the longest image side under 4096px and combined images under 20MB [Confirmed] |
| Pricing | `step-3.7-flash` $0.20 / 1M input, $1.15 / 1M output [Confirmed] |

`CaptureInterpreter` and `JobClassifier` validate the returned JSON again. A schema constraint is not a factual guarantee; reject invented job ids and impossible totals.

---

## 7. Verification checklist

Run these before committing to the write-back story. Each is a day or less.

1. Jobber GraphiQL: introspect `Expense`, `ExpenseCreateInput` (or equivalent), `WebHookTopicEnum`. Confirm whether an expense create mutation exists and whether `linkedJob` is settable. [Decides Jobber write-back]
2. Jobber: query an account with a receipt photographed in the app, check whether any file or attachment field appears anywhere reachable from `Expense`. [Decides whether receipts must always be ours]
3. Jobber: test `jobs(first: 10, updatedAt: {after: ...})` or the documented equivalent for delta sync. [Decides polling design]
4. Jobber: subscribe to `EXPENSE_CREATE`/`EXPENSE_UPDATE` and `TIME_SHEET_*` topics on a dev app; record real payloads and whether duplicate bursts occur. [Confirms dedupe window]
5. Jobber: measure `extensions.cost.actualQueryCost` for the queries we plan (job with visits, expenses, timesheets, line items) to size the budget. [Sizes backfill]
6. QBO sandbox: create a `Purchase` with `AccountBasedExpenseLineDetail`, `EntityRef` Vendor and a `ProjectRef`, then upload a receipt via `/upload` with `AttachableRef`. [Proves the write path end to end]
7. QBO sandbox: send the same create twice with the same `Request-Id` and confirm whether the second is deduplicated. [Decides idempotency design]
8. QBO: capture a real webhook, verify `intuit-signature`, record the entity names and payload shape. [Decides intake parser]
9. HCP: pull the full endpoint list from the Stoplight project and check for expense, attachment-to-job and time tracking endpoints. [Decides HCP depth]
10. HCP: confirm plan gating in a trial account, MAX or XL, and whether an API key can be created without partner status. [Decides HCP onboarding]

Until 1, 2 and 6 are answered, treat FSM write-back as unavailable and QuickBooks write-back as the only path.
