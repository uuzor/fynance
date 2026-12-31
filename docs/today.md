# Today tab implementation map

Last updated: 27 Dec 2026

`/app/today` is live against the Nest API and Convex. This map records the component tree, the data each tab reads, and the gaps that remain. It is not a promise that every edge case is handled.

## 1. Route and component tree

```
app/app/today/page.tsx
└─ components/today/today-tabs.tsx        floor | close-day | close-month
   ├─ components/today/today-view.tsx     The floor
   │  ├─ components/today/sync-sheet.tsx  Sync strip + arrivals sheet
   │  └─ components/today/today-job-card.tsx
   ├─ components/close-day/close-day-view.tsx
   └─ components/today/close-month-view.tsx
```

`TodayTabs` keeps the tab in state and mirrors it to `?tab=floor|close-day|close-month`. The page validates the query string. The app layout provides `JobsProvider`, `QueueProvider`, `ThreadsProvider` and `WorkersProvider`; Today does not depend on `QueueProvider` for its numbers.

## 2. Data flow

`components/today/today-store.tsx` loads `GET /api/today/floor` once and exposes `data`, `loading`, `error` and `refresh()`. Every action calls `refresh()` after the API succeeds, so the four steps and the closing summary stay in sync without a reload.

| Surface | Source | State |
| --- | --- | --- |
| Floor job cards | `today/floor` `jobs`, `alerts`, `closing` | Live |
| Floor “On site now” | `today/floor` `onSite` | Live |
| Floor “Today’s visits” | `today/floor` `visits` | Live |
| Sync strip and sheet | `today/floor` `connections`, `arrivals` | Live |
| Closing summary | `today/floor` `closing` | Live |
| Close-day steps 1–4 | `today/floor` `review`, `receiptChase`, `alerts`, `changeOrders`, `writeBack`, `settings` | Live |
| Close-day actions | nudge, write-off/waive, change order, batch send/recall | Live |
| Close-month checklist and totals | `today/floor` plus `GET /api/exports/month` | Live |
| Month CSV | `GET /api/exports/month?format=csv` | Live |

The aggregate is `convex/today.ts` (`floor` query). It reads `job`, `job_visit`, `visit_assignment`, `job_worker_day`, `worker`, `alert`, `cost_record`, `cost_allocation`, `change_order`, `write_back`, `outbox`, `connection` and `org_settings` through `byOrg`. The Nest route is thin.

## 3. Live API inventory

All routes are under `/api` and require the session cookie. The API guards with `OrgGuard`.

| Endpoint | Returns | Today use |
| --- | --- | --- |
| `GET /today/floor` | Jobs, visits, on-site crew, review, receipt chase, change orders, batch state, alerts, connections, settings | All three tabs |
| `GET /connections/health` | Provider status, connection id, last sync, probes | Sync sheet (also embedded in the floor) |
| `POST /connections/:id/sync` | Provider sync result | Sync sheet button |
| `GET /connections/:id/runs` | Sync run history | Sync detail |
| `POST /cost-records/:id/nudge` | Sends a receipt follow-up | Receipt step |
| `POST /cost-records/:id/write-off` | Writes off an unallocated cost | Receipt step |
| `POST /cost-records/:id/waive-receipt` | Accepts a missing receipt without removing the expense | Receipt step for allocated costs |
| `POST /change-orders` | Creates or returns an existing draft change order | Extras step |
| `GET /write-back/eligible` | Eligible cost records, count and total | Batch preview |
| `POST /write-back/batches` | Batch result, mode and capability | Send batch |
| `POST /write-back/batches/:batchId/recall` | Recalls a dry-run batch | Recall |
| `GET /write-back` | Write-back rows with status and external ids | Batch history |
| `GET /exports/month?month=YYYY-MM` | Month summary, costs, written off, closed jobs, batches | Close month |
| `GET /exports/month?month=YYYY-MM&format=csv` | CSV download | Bookkeeper export |
| `GET /settings` | Batch, receipt and change-order modes | Labels and allowed actions |

## 4. UI-to-data map

### The floor

| UI section | Live mapping | Notes |
| --- | --- | --- |
| Job cards | `jobs` plus job-level alerts | Cards show budget, known cost, proposed amount and flags |
| “N jobs need attention” | Jobs with open alerts or proposed work | Cost-level alerts without a job stay in the closing summary |
| On site now | `onSite` from `job_worker_day` and `worker` | Seed dates are relative, so the list can be empty |
| Today’s visits | `visits` from `job_visit` and `visit_assignment` | Empty state is expected when no visit starts today |
| Sync strip | `connections` and `arrivals` | Disabled Sync buttons mean the provider is not connected |
| Sync sheet | Same data plus `POST /connections/:id/sync` | Each feed shows a relative last-sync label |
| Closing summary | `closing` | Counts and totals match the close-day steps |

### Close day

| Step | Live mapping | Notes |
| --- | --- | --- |
| Progress header | `review`, `receiptChase`, `alerts`, `writeBack` | Derived, not persisted |
| 1 · Zero unmatched | `review.items` | Status chips come from `ReviewItemDto.status` |
| 2 · Receipts chased | `receiptChase` | Nudge only works when a worker is waiting |
| 2 · Write off | `POST /cost-records/:id/write-off` | Only for unallocated costs |
| 2 · Waive receipt | `POST /cost-records/:id/waive-receipt` | Allocated costs keep the expense on the job |
| 3 · Extras to bill | `alerts` type `unbilled_extra` plus `changeOrders` | Create returns the existing draft instead of duplicating |
| 4 · Batch preview | `writeBack.eligible` | Empty after a dry-run batch consumes the eligible rows |
| 4 · Send batch | `POST /write-back/batches` | A `dry_run` result is “recorded, not sent” |
| 4 · Recall | `POST /write-back/batches/:batchId/recall` | Dry-run only; live QuickBooks rows cannot be recalled |
| Written off today | `writtenOffToday` | Cost records with `match_method` starting `write_off:` and today’s `updated_at` |

### Close month

| UI section | Live mapping | Notes |
| --- | --- | --- |
| Header count | Derived from the checklist | No server checklist record |
| Reconcile purchases | `export.summary.costRecords` and `export.costs[]` | “Unplaced” comes from `jobId === null` |
| Receipts | Open `missing_receipt` alerts | Waived receipts disappear |
| QuickBooks batch | `export.summary.batches`, `export.batches[]` | Shows “no batch yet” when empty |
| Change orders | `changeOrders` in the floor | Draft and approved counts |
| Labour vs schedule | `jobs` budget and known cost | Uses the job summary fields |
| Bookkeeper totals | `export.summary` and `export.costs/closedJobs/writtenOff` | Written-off count includes cost write-offs only |
| Export | `downloadMonthExport(month)` | Streams the CSV with the session cookie |

## 5. Remaining gaps

1. **Persisted close-day completion.** The four steps are derived. A reload does not remember that the office deliberately closed the day.
2. **Arrivals last-seen state.** `arrivals` is a count of new items, not a per-user unread marker. The sheet cannot tell what the user already saw.
3. **Per-feed sync timestamp.** `connections/health` has `lastSyncAt`, but the sheet’s relative label is provider-level, not per resource.
4. **Batch recall is dry-run only.** Live QuickBooks batches cannot be recalled, so the UI must not offer it after QuickBooks accepted.
5. **Live QuickBooks is disabled.** `QBO_LIVE_ENABLED=false`; batch send stays in dry-run until a sandbox connection is verified.
6. **Change-order approval is not in Today.** Today can create a draft. Approval remains outside this screen.
7. **Month selection.** The close-month tab uses the current month. A month picker is still missing.
8. **Empty states.** The floor and close day render empty lists, but the copy is still tuned to the seeded demo data.

## 6. Constraints and gotchas

- **Dry-run is the safe batch path by default.** `WritebackService.createBatch` uses Convex for `dry_run`; live send also runs through Convex and QuickBooks, and stays disabled unless `QBO_LIVE_ENABLED` and the connection capability allow it.
- **Seed dates are relative.** The seeded visits and on-site rows move with the seed run, so the live lists can be empty after time passes.
- **Review includes duplicates and time entries.** Step 1 must show both, and the amount total should match the workbench.
- **Alerts are not jobs.** `unmatched_expense` and `missing_receipt` can have `jobId: null`; keep them in the closing summary.
- **Allocated costs cannot be written off.** `costActions:writeOff` refuses when `allocated_cents > 0`. Use the receipt waiver for those rows; it resolves the alert and leaves the cost on the job.
- **Waived receipts are filtered in two places.** `convex/alerts.ts` stops recreating the missing-receipt alert, and `convex/today.ts` drops the row from `receiptChase`.
- **Settings are live but not enforced everywhere.** `batchExecution` is enforced by the batch service; `receiptFollowUp` and `changeOrderMode` still need full UI/server enforcement.
