import { mutation } from "./_generated/server";
import { newId, nowIso, recomputeJobCostSummary, type Ctx } from "./lib";

const ORG = "f1a2b3c4-0000-4000-8000-000000000001";
const ORG2 = "f1a2b3c4-0000-4000-8000-000000000002";
const USER_OFFICE = "f1a2b3c4-0000-4000-8000-000000000101";
const USER_OWNER = "f1a2b3c4-0000-4000-8000-000000000102";

const TABLES = [
  "org",
  "app_user",
  "membership",
  "auth_session",
  "org_onboarding",
  "connection",
  "connection_credential",
  "sync_cursor",
  "sync_run",
  "oauth_state",
  "webhook_event",
  "provider_payload",
  "customer",
  "property",
  "worker",
  "job",
  "owner_flag",
  "job_visit",
  "visit_assignment",
  "job_worker_day",
  "estimate_line",
  "change_order",
  "vendor",
  "time_entry",
  "cost_record",
  "cost_record_line",
  "attachment",
  "cost_allocation",
  "cost_record_link",
  "channel_message",
  "channel_pending_confirm",
  "match_candidate",
  "match_decision",
  "org_settings",
  "alert",
  "write_back",
  "outbox",
  "audit_log",
  "job_cost_summary",
];

const iso = (days = 0, minutes = 0) =>
  new Date(Date.now() + days * 86_400_000 + minutes * 60_000).toISOString();
const day = (days = 0) => iso(days).slice(0, 10);

const TIMESTAMPS: Record<string, string[]> = {
  org: ["created_at", "updated_at"],
  app_user: ["created_at"],
  membership: ["created_at"],
  auth_session: ["created_at"],
  org_onboarding: ["created_at", "updated_at"],
  connection: ["created_at", "updated_at"],
  connection_credential: ["created_at"],
  oauth_state: ["created_at"],
  webhook_event: ["received_at"],
  provider_payload: ["fetched_at"],
  customer: ["created_at", "updated_at"],
  job: ["created_at", "updated_at"],
  owner_flag: ["created_at"],
  change_order: ["created_at"],
  time_entry: ["created_at", "updated_at"],
  cost_record: ["created_at", "updated_at"],
  attachment: ["created_at"],
  cost_allocation: ["created_at"],
  cost_record_link: ["created_at"],
  channel_message: ["received_at"],
  channel_pending_confirm: ["created_at"],
  match_candidate: ["created_at"],
  match_decision: ["decided_at"],
  org_settings: ["updated_at"],
  alert: ["first_seen_at", "last_seen_at"],
  write_back: ["created_at"],
  outbox: ["created_at"],
  audit_log: ["created_at"],
  job_cost_summary: ["computed_at"],
};

const NO_ID = new Set([
  "org_onboarding",
  "org_settings",
  "job_cost_summary",
  "sync_cursor",
]);

async function ins(ctx: Ctx, table: string, row: Record<string, any>) {
  const defaults: Record<string, string> = {};
  for (const field of TIMESTAMPS[table] ?? []) defaults[field] = nowIso();
  const doc = { ...defaults, ...row } as Record<string, any>;
  if (!NO_ID.has(table)) doc.id = row.id ?? newId();
  await ctx.db.insert(table, doc);
}

export const reset = mutation({
  args: {},
  handler: async (ctx) => {
    for (const table of TABLES) {
      const rows = await ctx.db.query(table).collect();
      for (const row of rows) await ctx.db.delete(row._id);
    }
    return { cleared: TABLES.length };
  },
});

export const run = mutation({
  args: {},
  handler: async (ctx) => {
    const now = nowIso();

    await ins(ctx, "org", {
      id: ORG,
      name: "G&M Outdoor",
      timezone: "America/Chicago",
      currency: "USD",
      plan: "prototype",
      loaded_rate_cents: 4200,
    });
    await ins(ctx, "org", {
      id: ORG2,
      name: "G&M Outdoor — Hill Country",
      timezone: "America/Chicago",
      currency: "USD",
      plan: "prototype",
      loaded_rate_cents: 4200,
    });

    const users = [
      {
        id: USER_OFFICE,
        email: "priya@gmoutdoor.test",
        name: "Priya Raman",
        password_hash:
          "scrypt$16384$8$1$v3mMJYh0LskJJbWipblXJg$Veuq8dGEs-golXsNb_yqACf10LzfrZjteMj3DA4cT28qhn_yZ48IjvEdWhrWx0EBao4U3sZcbR-IcQXuE3z2PQ",
      },
      {
        id: USER_OWNER,
        email: "gabe@gmoutdoor.test",
        name: "Gabe Mercer",
        password_hash:
          "scrypt$16384$8$1$vUCm81cK051XsnUjVWJkcw$u1D4ydzV_xl-mYDbWC7p6JgQwNuJqNloWrvl2BjGfGKtJHgG1QvtZo7tYjoD1SsNndYnwLyoSyJ8yo5AmCHGow",
      },
    ];
    for (const user of users) {
      await ins(ctx, "app_user", {
        ...user,
        email_lower: user.email.toLowerCase(),
      });
    }
    for (const [org, user, role] of [
      [ORG, USER_OFFICE, "office"],
      [ORG, USER_OWNER, "owner"],
      [ORG2, USER_OFFICE, "office"],
      [ORG2, USER_OWNER, "owner"],
    ]) {
      await ins(ctx, "membership", { org_id: org, user_id: user, role });
    }

    await ins(ctx, "org_settings", {
      org_id: ORG,
      duplicate_mode: "confirm",
      duplicate_window_days: 3,
      auto_propose_enabled: true,
      auto_propose_threshold: 0.9,
      ask_threshold: 0.55,
      unmatched_after_hours: 24,
      receipt_required_above_cents: 5000,
      margin_deterioration_pct: 80,
      quiet_hours_start: "19:00",
      quiet_hours_end: "07:00",
      reminders_per_day: 1,
      notification_kinds: {},
      write_off_mode: "write_off",
      write_off_requires_reason: true,
      batch_mode: "manual",
      batch_execution: "auto",
      receipt_follow_up: "nudge_sender",
      change_order_mode: "manual",
      default_channel: "whatsapp",
      sms_enabled: true,
      whatsapp_enabled: true,
      updated_by: USER_OFFICE,
      updated_at: now,
    });
    await ins(ctx, "org_onboarding", {
      org_id: ORG,
      employee_count: 7,
      company_status: "completed",
      company_completed_at: now,
      jobber_status: "completed",
      quickbooks_status: "completed",
      whatsapp_status: "skipped",
      whatsapp_number: null,
      team_status: "completed",
      completed_at: now,
    });

    await ins(ctx, "connection", {
      id: "f1a2b3c4-0000-4000-8000-000000000201",
      org_id: ORG,
      provider: "jobber",
      external_account_id: "MQ==",
      display_name: "G&M Outdoor (Jobber)",
      status: "active",
      scopes: ["read_jobs", "read_expenses", "read_timesheets"],
      api_version: "2025-04-16",
      capabilities: {
        expenses: true,
        expenseWrite: false,
        receiptAttach: false,
        timeEntries: true,
      },
      connected_at: iso(-40),
      last_synced_at: iso(0, -1),
    });
    await ins(ctx, "connection", {
      id: "f1a2b3c4-0000-4000-8000-000000000202",
      org_id: ORG,
      provider: "quickbooks",
      external_account_id: "realm-9130345",
      display_name: "G&M Outdoor (QuickBooks)",
      status: "active",
      scopes: ["com.intuit.quickbooks.accounting"],
      api_version: null,
      capabilities: { expenses: true, expenseWrite: true, receiptAttach: true },
      connected_at: iso(-35),
      last_synced_at: iso(0, -1),
    });
    for (const [id, resource, mode, start, finish, stats] of [
      [
        "f1a2b3c4-0000-4000-8000-000000000211",
        "jobs",
        "backfill",
        -120,
        -119,
        { seen: 6, upserted: 6, failed: 0 },
      ],
      [
        "f1a2b3c4-0000-4000-8000-000000000212",
        "expenses",
        "incremental",
        -0.2,
        -0.1,
        { seen: 3, upserted: 3, failed: 0 },
      ],
      [
        "f1a2b3c4-0000-4000-8000-000000000213",
        "timesheets",
        "incremental",
        -0.2,
        -0.1,
        { seen: 21, upserted: 21, failed: 0 },
      ],
    ] as const) {
      await ins(ctx, "sync_run", {
        id,
        org_id: ORG,
        connection_id: "f1a2b3c4-0000-4000-8000-000000000201",
        resource,
        mode,
        status: "succeeded",
        started_at: iso(start),
        finished_at: iso(finish),
        stats,
        error: null,
      });
    }

    const customers = [
      [
        "301",
        "client-johnson",
        "Johnson Residence",
        "johnson@example.test",
        "+15125550110",
      ],
      [
        "302",
        "client-maple",
        "Maple St Property",
        "maple@example.test",
        "+15125550111",
      ],
      [
        "303",
        "client-willow",
        "Willow Creek HOA",
        "willow@example.test",
        "+15125550112",
      ],
      [
        "304",
        "client-cedar",
        "Cedar Family",
        "cedar@example.test",
        "+15125550113",
      ],
      ["305", "client-oak", "Oak St Owner", "oak@example.test", "+15125550114"],
      [
        "306",
        "client-elm",
        "Elm Drive Owner",
        "elm@example.test",
        "+15125550115",
      ],
    ] as const;
    for (const [suffix, ext, name, email, phone] of customers) {
      await ins(ctx, "customer", {
        id: `f1a2b3c4-0000-4000-8000-000000000${suffix}`,
        org_id: ORG,
        source_provider: "jobber",
        source_external_id: ext,
        display_name: name,
        email,
        phone,
        qbo_customer_id: null,
      });
    }
    const properties = [
      ["311", "prop-johnson", "301", "18 Johnson Rd", "Austin", "78701"],
      ["312", "prop-maple", "302", "2100 Maple St", "Austin", "78702"],
      ["313", "prop-willow", "303", "9 Willow Creek Dr", "Round Rock", "78664"],
      ["314", "prop-cedar", "304", "44 Cedar Ln", "Cedar Park", "78613"],
      ["315", "prop-oak", "305", "77 Oak St", "Austin", "78704"],
      ["316", "prop-elm", "306", "12 Elm Dr", "Pflugerville", "78660"],
    ] as const;
    for (const [suffix, ext, customer, line1, city, postal] of properties) {
      await ins(ctx, "property", {
        id: `f1a2b3c4-0000-4000-8000-000000000${suffix}`,
        org_id: ORG,
        source_provider: "jobber",
        source_external_id: ext,
        customer_id: `f1a2b3c4-0000-4000-8000-000000000${customer}`,
        line1,
        line2: null,
        city,
        region: "TX",
        postal_code: postal,
        country: "US",
        latitude: null,
        longitude: null,
      });
    }

    const workers = [
      ["401", "user-dana", "Dana Ruiz", true, 5200, "+15125550142"],
      ["402", "user-miguel", "Miguel Santos", true, 4800, "+15125550143"],
      ["403", "user-ray", "Ray Whitfield", true, 5000, "+15125550144"],
      ["404", "user-devon", "Devon Price", false, 4500, "+15125550145"],
      ["405", "user-luis", "Luis Ortega", true, 4300, "+15125550146"],
      ["406", "user-sam", "Sam Okafor", true, 4600, "+15125550147"],
      ["407", "user-tara", "Tara Nguyen", true, 4900, "+15125550148"],
    ] as const;
    for (const [suffix, ext, name, active, rate, phone] of workers) {
      await ins(ctx, "worker", {
        id: `f1a2b3c4-0000-4000-8000-000000000${suffix}`,
        org_id: ORG,
        source_provider: "jobber",
        source_external_id: ext,
        display_name: name,
        is_active: active,
        loaded_rate_cents: rate,
        qbo_employee_id: null,
        phone_e164: phone,
        preferred_channel: "sms",
      });
    }

    const jobs = [
      [
        "501",
        "job-1042",
        "1042",
        "Johnson install",
        "Johnson backyard install",
        "1042",
        "in_progress",
        "active",
        "301",
        "311",
        -6,
        null,
        null,
        1840000,
        0,
      ],
      [
        "502",
        "job-1050",
        "1050",
        "Maple St hardscape",
        "Maple St hardscape",
        "1050",
        "in_progress",
        "active",
        "302",
        "312",
        -2,
        null,
        null,
        1400000,
        0,
      ],
      [
        "503",
        "job-1058",
        "1058",
        "Willow Creek steps",
        "Willow Creek steps",
        "1058",
        "scheduled",
        "active",
        "303",
        "313",
        -0.33,
        null,
        null,
        700000,
        0,
      ],
      [
        "504",
        "job-1061",
        "1061",
        "Cedar fence",
        "Cedar fence",
        "1061",
        "scheduled",
        "active",
        "304",
        "314",
        2,
        null,
        null,
        1500000,
        0,
      ],
      [
        "505",
        "job-1039",
        "1039",
        "Oak St patio",
        "Oak St patio",
        "1039",
        "completed",
        "completed",
        "305",
        "315",
        -30,
        -20,
        -20,
        1050000,
        1050000,
      ],
      [
        "506",
        "job-1046",
        "1046",
        "Elm driveway",
        "Elm driveway",
        "1046",
        "completed",
        "completed",
        "306",
        "316",
        -45,
        -35,
        -35,
        820000,
        820000,
      ],
    ] as const;
    for (const [
      suffix,
      ext,
      number,
      title,
      display,
      reference,
      status,
      raw,
      customer,
      property,
      start,
      end,
      completed,
      quoted,
      invoiced,
    ] of jobs) {
      await ins(ctx, "job", {
        id: `f1a2b3c4-0000-4000-8000-000000000${suffix}`,
        org_id: ORG,
        source_provider: "jobber",
        source_external_id: ext,
        job_number: number,
        title,
        display_name: display,
        reference,
        status,
        raw_status: raw,
        job_type: "install",
        customer_id: `f1a2b3c4-0000-4000-8000-000000000${customer}`,
        property_id: `f1a2b3c4-0000-4000-8000-000000000${property}`,
        start_at: iso(start),
        end_at: end === null ? null : iso(end),
        completed_at: completed === null ? null : iso(completed),
        quoted_total_cents: quoted,
        invoiced_total_cents: invoiced,
        currency: "USD",
        qbo_project_id: null,
        source_updated_at: iso(-0.1),
        synced_at: now,
        data_hash: null,
        raw: {},
      });
    }

    const visits = [
      ["511", "501", "visit-1042", -0.2, null, "active", "311"],
      ["512", "502", "visit-1050", -0.38, -0.04, "complete", "312"],
      ["513", "503", "visit-1058", -0.33, -0.125, "complete", "313"],
      ["514", "504", "visit-1061", 2, 2.25, "scheduled", "314"],
      ["515", "505", "visit-1039", -21, -20, "complete", "315"],
      ["516", "506", "visit-1046", -36, -35, "complete", "316"],
    ] as const;
    for (const [suffix, job, ext, start, end, status, property] of visits) {
      await ins(ctx, "job_visit", {
        id: `f1a2b3c4-0000-4000-8000-000000000${suffix}`,
        org_id: ORG,
        job_id: `f1a2b3c4-0000-4000-8000-000000000${job}`,
        source_provider: "jobber",
        source_external_id: ext,
        start_at: iso(start),
        end_at: end === null ? null : iso(end),
        status,
        property_id: `f1a2b3c4-0000-4000-8000-000000000${property}`,
      });
    }
    for (const [visit, worker] of [
      ["511", "401"],
      ["511", "403"],
      ["511", "402"],
      ["512", "401"],
      ["513", "402"],
      ["514", "401"],
      ["514", "402"],
    ] as const) {
      await ins(ctx, "visit_assignment", {
        org_id: ORG,
        visit_id: `f1a2b3c4-0000-4000-8000-000000000${visit}`,
        worker_id: `f1a2b3c4-0000-4000-8000-000000000${worker}`,
      });
    }
    for (const [job, worker, minutes] of [
      ["501", "401", 290],
      ["501", "403", 300],
      ["501", "402", 280],
      ["502", "401", 360],
      ["503", "402", 300],
    ] as const) {
      await ins(ctx, "job_worker_day", {
        org_id: ORG,
        job_id: `f1a2b3c4-0000-4000-8000-000000000${job}`,
        worker_id: `f1a2b3c4-0000-4000-8000-000000000${worker}`,
        work_date: day(),
        minutes,
        source: "visit",
      });
    }

    const estimateLines = [
      [
        "501",
        "el-1042-mat",
        "material",
        "Pavers, base and edging",
        1120000,
        "hardscape",
      ],
      ["501", "el-1042-lab", "labour", "Install crew", 720000, "install"],
      [
        "502",
        "el-1050-mat",
        "material",
        "Wall block and caps",
        860000,
        "hardscape",
      ],
      ["502", "el-1050-lab", "labour", "Install crew", 540000, "install"],
      [
        "503",
        "el-1058-mat",
        "material",
        "Step treads and gravel",
        420000,
        "hardscape",
      ],
      ["503", "el-1058-lab", "labour", "Install crew", 280000, "install"],
      [
        "504",
        "el-1061-mat",
        "material",
        "Cedar boards and posts",
        900000,
        "fence",
      ],
      ["504", "el-1061-lab", "labour", "Install crew", 600000, "install"],
      ["505", "el-1039-mat", "material", "Patio stone", 640000, "hardscape"],
      ["505", "el-1039-lab", "labour", "Install crew", 410000, "install"],
      [
        "506",
        "el-1046-mat",
        "material",
        "Driveway pavers",
        520000,
        "hardscape",
      ],
      ["506", "el-1046-lab", "labour", "Install crew", 300000, "install"],
    ] as const;
    for (const [
      job,
      ext,
      type,
      description,
      total,
      category,
    ] of estimateLines) {
      await ins(ctx, "estimate_line", {
        org_id: ORG,
        job_id: `f1a2b3c4-0000-4000-8000-000000000${job}`,
        source_provider: "jobber",
        source_external_id: ext,
        line_type: type,
        description,
        quantity: 1,
        unit: "lot",
        unit_cost_cents: total,
        unit_price_cents: null,
        total_cents: total,
        category,
        item_external_id: null,
      });
    }
    await ins(ctx, "change_order", {
      org_id: ORG,
      job_id: "f1a2b3c4-0000-4000-8000-000000000501",
      source_provider: "jobber",
      source_external_id: null,
      number: "CO-1042-1",
      description: "Extra steps at the rear",
      amount_cents: 34000,
      status: "draft",
      approved_at: null,
      raw: {},
    });
    await ins(ctx, "change_order", {
      org_id: ORG,
      job_id: "f1a2b3c4-0000-4000-8000-000000000505",
      source_provider: "jobber",
      source_external_id: null,
      number: "CO-1039-1",
      description: "Drainage correction",
      amount_cents: 45000,
      status: "approved",
      approved_at: iso(-18),
      raw: {},
    });
    for (const [suffix, name, normalized] of [
      ["601", "Home Depot", "home depot"],
      ["602", "Ace Hardware", "ace hardware"],
      ["603", "Ferguson", "ferguson"],
      ["604", "Site One", "site one"],
    ] as const) {
      await ins(ctx, "vendor", {
        id: `f1a2b3c4-0000-4000-8000-000000000${suffix}`,
        org_id: ORG,
        name,
        normalized_name: normalized,
        default_cost_type: "material",
        qbo_vendor_id: null,
      });
    }

    const timeEntries = [
      ["501", "403", "ts-1042-ray", -0.2, -0.006, 300, 8500, 5000, "matched"],
      ["501", "401", "ts-1042-dana", -0.2, -0.006, 290, 8800, 5200, "matched"],
      ["502", "401", "ts-1050-dana", -0.37, -0.04, 360, 8800, 5200, "matched"],
      [
        "503",
        "402",
        "ts-1058-miguel",
        -0.33,
        -0.125,
        300,
        8200,
        4800,
        "matched",
      ],
      [
        null,
        "403",
        "ts-unmatched-ray",
        -0.08,
        -0.04,
        45,
        8500,
        5000,
        "unmatched",
      ],
      ["505", "401", "ts-1039-dana", -20, -20, 420, 8800, 5200, "matched"],
    ] as const;
    for (const [
      job,
      worker,
      ext,
      start,
      end,
      minutes,
      bill,
      loaded,
      status,
    ] of timeEntries) {
      await ins(ctx, "time_entry", {
        org_id: ORG,
        job_id: job ? `f1a2b3c4-0000-4000-8000-000000000${job}` : null,
        worker_id: `f1a2b3c4-0000-4000-8000-000000000${worker}`,
        source_provider: "jobber",
        source_external_id: ext,
        work_date: day(),
        started_at: iso(start),
        ended_at: iso(end),
        minutes,
        bill_rate_cents: bill,
        loaded_rate_cents: loaded,
        currency: "USD",
        status,
        confidence: null,
        ingest_key: `jobber:timesheet:${ext}`,
        raw: {},
      });
    }
    for (const worker of ["401", "402", "403"]) {
      const rate = worker === "401" ? 5200 : worker === "403" ? 5000 : 4800;
      for (let d = 1; d <= 5; d += 1) {
        await ins(ctx, "time_entry", {
          org_id: ORG,
          job_id: "f1a2b3c4-0000-4000-8000-000000000501",
          worker_id: `f1a2b3c4-0000-4000-8000-000000000${worker}`,
          source_provider: "jobber",
          source_external_id: `seed-1042-${worker}-${d}`,
          work_date: day(-d),
          started_at: null,
          ended_at: null,
          minutes: 480,
          bill_rate_cents: null,
          loaded_rate_cents: rate,
          currency: "USD",
          status: "matched",
          confidence: null,
          ingest_key: `jobber:timesheet:seed-1042-${worker}-${d}`,
          raw: {},
        });
      }
    }

    const costs = [
      [
        "701",
        "capture",
        null,
        null,
        "material",
        "unmatched",
        48000,
        "601",
        "Home Depot",
        "Lumber and fasteners",
        0,
        null,
        null,
        "capture:sha256:home-depot-480",
      ],
      [
        "702",
        "capture",
        null,
        null,
        "material",
        "proposed",
        9525,
        "602",
        "Ace Hardware",
        "ace run for johnson",
        -5,
        0.92,
        "rules-v1",
        "capture:sha256:ace-9525",
      ],
      [
        "703",
        "qbo",
        "quickbooks",
        "QBO-88102",
        "material",
        "proposed",
        124000,
        "603",
        "Ferguson",
        "Ferguson delivery — irrigation supplies",
        -11,
        0.68,
        "rules-v1",
        "qbo:purchase:QBO-88102",
      ],
      [
        "704",
        "qbo",
        "quickbooks",
        "QBO-88190",
        "material",
        "unmatched",
        4175,
        "604",
        "Site One",
        "Site One — edging",
        -7,
        0.81,
        "rules-v1",
        "qbo:purchase:QBO-88190",
      ],
      [
        "705",
        "qbo",
        "quickbooks",
        "QBO-88207",
        "material",
        "unmatched",
        4175,
        "604",
        "Site One",
        "Site One — card charge",
        -6,
        null,
        null,
        "qbo:purchase:QBO-88207",
      ],
      [
        "706",
        "fsm",
        "jobber",
        "exp-9001",
        "material",
        "unmatched",
        21240,
        null,
        null,
        "Supply run — no job reference",
        -3,
        null,
        null,
        "jobber:expense:exp-9001",
      ],
      [
        "707",
        "qbo",
        "quickbooks",
        "QBO-88150",
        "material",
        "unmatched",
        76000,
        "601",
        "Home Depot",
        "Wall block delivery",
        -9,
        0.74,
        "rules-v1",
        "qbo:purchase:QBO-88150",
      ],
      [
        "708",
        "capture",
        null,
        null,
        "material",
        "proposed",
        31800,
        null,
        null,
        "three eighteen at willow creek for the steps",
        0,
        0.62,
        "rules-v1",
        "capture:sha256:willow-voice-318",
      ],
      [
        "709",
        "qbo",
        "quickbooks",
        "QBO-88001",
        "material",
        "unmatched",
        620000,
        "601",
        "Home Depot",
        "Paver pallets and base",
        -6,
        null,
        null,
        "qbo:purchase:QBO-88001",
      ],
      [
        "710",
        "qbo",
        "quickbooks",
        "QBO-88002",
        "material",
        "unmatched",
        362000,
        "601",
        "Home Depot",
        "Edging, sand and poly",
        -4,
        null,
        null,
        "qbo:purchase:QBO-88002",
      ],
      [
        "711",
        "qbo",
        "quickbooks",
        "QBO-88003",
        "material",
        "unmatched",
        640000,
        "601",
        "Home Depot",
        "Patio stone and base",
        -21,
        null,
        null,
        "qbo:purchase:QBO-88003",
      ],
      [
        "712",
        "qbo",
        "quickbooks",
        "QBO-88004",
        "material",
        "unmatched",
        520000,
        "601",
        "Home Depot",
        "Driveway pavers",
        -36,
        null,
        null,
        "qbo:purchase:QBO-88004",
      ],
    ] as const;
    for (const [
      suffix,
      source,
      provider,
      external,
      type,
      status,
      amount,
      vendor,
      vendorName,
      description,
      incurred,
      confidence,
      method,
      key,
    ] of costs) {
      await ins(ctx, "cost_record", {
        id: `f1a2b3c4-0000-4000-8000-000000000${suffix}`,
        org_id: ORG,
        source,
        source_provider: provider,
        source_external_id: external,
        cost_type: type,
        status,
        amount_cents: amount,
        allocated_cents: 0,
        currency: "USD",
        vendor_id: vendor ? `f1a2b3c4-0000-4000-8000-000000000${vendor}` : null,
        vendor_name_raw: vendorName,
        description,
        incurred_on: day(incurred),
        confidence,
        match_method: method,
        superseded_by_id: null,
        ingest_key: key,
        created_by: null,
        raw: {},
        created_at:
          suffix === "706"
            ? iso(-3)
            : suffix === "707"
              ? iso(-9)
              : iso(incurred),
      });
    }
    for (const [record, line, description, amount, category] of [
      ["703", 1, "Irrigation supplies", 124000, "irrigation"],
      ["707", 1, "Wall block delivery", 76000, "hardscape"],
      ["709", 1, "Paver pallets and base", 620000, "hardscape"],
      ["710", 1, "Edging, sand and poly", 362000, "hardscape"],
    ] as const) {
      await ins(ctx, "cost_record_line", {
        org_id: ORG,
        cost_record_id: `f1a2b3c4-0000-4000-8000-000000000${record}`,
        line_no: line,
        description,
        quantity: 1,
        unit: "lot",
        unit_price_cents: amount,
        amount_cents: amount,
        category,
        item_external_id: null,
      });
    }
    for (const [suffix, record, source, storage, contentType, size, sha] of [
      [
        "801",
        "702",
        "capture",
        "local:aa42f2dde040e2e9432a70911ce2616962732600635fc2cda618e83ea4721e25",
        "image/png",
        2172991,
        "aa42f2dde040e2e9432a70911ce2616962732600635fc2cda618e83ea4721e25",
      ],
      [
        "802",
        "703",
        "qbo",
        "local:0f1997e00ffe81bedc64d3149d7f29d4fea22815a2b7be98d499ca98539113e4",
        "image/png",
        2033469,
        "0f1997e00ffe81bedc64d3149d7f29d4fea22815a2b7be98d499ca98539113e4",
      ],
      [
        "803",
        "704",
        "capture",
        "local:9c0c685176162743060245510c3ee0365cfdf902b42cc450ed3e91ed2ef9cbe3",
        "image/png",
        2451525,
        "9c0c685176162743060245510c3ee0365cfdf902b42cc450ed3e91ed2ef9cbe3",
      ],
    ] as const) {
      await ins(ctx, "attachment", {
        id: `f1a2b3c4-0000-4000-8000-000000000${suffix}`,
        org_id: ORG,
        cost_record_id: `f1a2b3c4-0000-4000-8000-000000000${record}`,
        source,
        storage_key: storage,
        content_type: contentType,
        size_bytes: size,
        sha256: sha,
        extraction_status: "uploaded",
        extracted: null,
        extraction_model: null,
        extracted_at: null,
        uploaded_by: null,
      });
    }

    const allocations = [
      ["701", "501", 48000],
      ["704", "503", 4175],
      ["707", "502", 76000],
      ["709", "501", 620000],
      ["710", "501", 362000],
      ["711", "505", 640000],
      ["712", "506", 520000],
    ] as const;
    for (const [record, job, amount] of allocations) {
      await ins(ctx, "cost_allocation", {
        org_id: ORG,
        cost_record_id: `f1a2b3c4-0000-4000-8000-000000000${record}`,
        job_id: `f1a2b3c4-0000-4000-8000-000000000${job}`,
        amount_cents: amount,
        created_by: null,
      });
    }
    for (const [record, amount] of [
      ["701", 48000],
      ["704", 4175],
      ["707", 76000],
      ["709", 620000],
      ["710", 362000],
      ["711", 640000],
      ["712", 520000],
    ] as const) {
      const doc = await ctx.db
        .query("cost_record")
        .withIndex("by_uuid", (q: any) =>
          q.eq("id", `f1a2b3c4-0000-4000-8000-000000000${record}`),
        )
        .first();
      if (doc)
        await ctx.db.patch(doc._id, {
          status: "matched",
          allocated_cents: amount,
        });
    }

    await ins(ctx, "cost_record_link", {
      org_id: ORG,
      primary_cost_record_id: "f1a2b3c4-0000-4000-8000-000000000704",
      duplicate_cost_record_id: "f1a2b3c4-0000-4000-8000-000000000705",
      link_type: "same_expense",
      state: "proposed",
      confidence: 0.9,
      detected_by: "auto",
      decided_by: null,
    });

    for (const [record, job, rank, score, signals] of [
      [
        "702",
        "501",
        1,
        0.92,
        {
          date: 0.95,
          crew: 1,
          category: 0.4,
          amount: 0.7,
          geo: 0.5,
          prior: 0.5,
        },
      ],
      [
        "702",
        "502",
        2,
        0.41,
        {
          date: 0.05,
          crew: 0,
          category: 0.4,
          amount: 0.9,
          geo: 0.5,
          prior: 0.5,
        },
      ],
      [
        "703",
        "502",
        1,
        0.68,
        {
          date: 0.1,
          crew: 0,
          category: 0.9,
          amount: 0.8,
          geo: 0.5,
          prior: 0.5,
        },
      ],
      [
        "703",
        "501",
        2,
        0.44,
        {
          date: 0.1,
          crew: 0,
          category: 0.6,
          amount: 0.2,
          geo: 0.5,
          prior: 0.5,
        },
      ],
      [
        "708",
        "503",
        1,
        0.62,
        {
          date: 1,
          crew: 0.5,
          category: 0.2,
          amount: 0.8,
          geo: 0.5,
          prior: 0.5,
        },
      ],
      [
        "708",
        "504",
        2,
        0.33,
        {
          date: 0.1,
          crew: 0,
          category: 0.2,
          amount: 0.8,
          geo: 0.5,
          prior: 0.5,
        },
      ],
    ] as const) {
      await ins(ctx, "match_candidate", {
        org_id: ORG,
        cost_record_id: `f1a2b3c4-0000-4000-8000-000000000${record}`,
        job_id: `f1a2b3c4-0000-4000-8000-000000000${job}`,
        rank,
        score,
        signals,
        model_version: "rules-v1",
      });
    }
    for (const [record, job, amount, decider] of [
      ["701", "501", 48000, "technician"],
      ["704", "503", 4175, "user"],
      ["707", "502", 76000, "user"],
      ["709", "501", 620000, "user"],
      ["710", "501", 362000, "user"],
    ] as const) {
      await ins(ctx, "match_decision", {
        org_id: ORG,
        cost_record_id: `f1a2b3c4-0000-4000-8000-000000000${record}`,
        action: "confirm",
        chosen_job_id: `f1a2b3c4-0000-4000-8000-000000000${job}`,
        allocations: [
          {
            jobId: `f1a2b3c4-0000-4000-8000-000000000${job}`,
            amountCents: amount,
          },
        ],
        candidate_snapshot: [],
        features: {},
        model_version: "rules-v1",
        decided_by_type: decider,
        decided_by: null,
        decided_at: now,
        supersedes_id: null,
      });
    }

    const messages = [
      [
        "901",
        "sms",
        "inbound",
        "SM-1",
        "403",
        "+15125550144",
        "+15125550100",
        "ace run for johnson",
        1,
        [{ url: "/receipts/ace-hardware.png", contentType: "image/png" }],
        "702",
        "processed",
        -5,
      ],
      [
        "902",
        "sms",
        "outbound",
        "SM-2",
        "403",
        "+15125550100",
        "+15125550144",
        "Got $95.25 Ace Hardware. Johnson install? Reply Y or 2 for Maple St.",
        0,
        [],
        "702",
        "processed",
        -5,
      ],
      [
        "903",
        "sms",
        "outbound",
        "SM-3",
        "403",
        "+15125550100",
        "+15125550144",
        "Ferguson delivery — 1042 Johnson or 1050 Maple St?",
        0,
        [],
        "703",
        "processed",
        -11,
      ],
      [
        "904",
        "whatsapp",
        "inbound",
        "WA-1",
        "402",
        "+15125550143",
        "+15125550100",
        'voice note 0:06 — "three eighteen at willow creek for the steps, here is the slip"',
        1,
        [{ url: "/receipts/site-one.png", contentType: "image/png" }],
        "708",
        "processed",
        -0.083,
      ],
      [
        "905",
        "whatsapp",
        "outbound",
        "WA-2",
        "402",
        "+15125550100",
        "+15125550143",
        "Got the photo. What was the total?",
        0,
        [],
        "708",
        "processed",
        -0.083,
      ],
      [
        "906",
        "whatsapp",
        "inbound",
        "WA-3",
        "401",
        "+15125550142",
        "+15125550100",
        "home depot 480 for johnson",
        0,
        [],
        "701",
        "processed",
        -0.125,
      ],
      [
        "907",
        "whatsapp",
        "outbound",
        "WA-4",
        "401",
        "+15125550100",
        "+15125550142",
        "Logged $480.00 to Johnson backyard install.",
        0,
        [],
        "701",
        "processed",
        -0.125,
      ],
      [
        "908",
        "sms",
        "inbound",
        "SM-4",
        "404",
        "+15125550145",
        "+15125550100",
        "STOP",
        0,
        [],
        null,
        "rejected",
        -2,
      ],
    ] as const;
    for (const [
      suffix,
      channel,
      direction,
      ext,
      worker,
      from,
      to,
      body,
      mediaCount,
      refs,
      cost,
      status,
      at,
    ] of messages) {
      await ins(ctx, "channel_message", {
        id: `f1a2b3c4-0000-4000-8000-000000000${suffix}`,
        org_id: ORG,
        channel,
        direction,
        external_id: ext,
        worker_id: `f1a2b3c4-0000-4000-8000-000000000${worker}`,
        from_number: from,
        to_number: to,
        body,
        media_count: mediaCount,
        media_refs: refs,
        cost_record_id: cost
          ? `f1a2b3c4-0000-4000-8000-000000000${cost}`
          : null,
        status,
        error: null,
        payload: {},
        received_at: iso(at),
      });
    }
    await ins(ctx, "channel_pending_confirm", {
      id: "f1a2b3c4-0000-4000-8000-000000000911",
      org_id: ORG,
      channel: "sms",
      worker_id: "f1a2b3c4-0000-4000-8000-000000000403",
      phone_e164: "+15125550144",
      cost_record_id: "f1a2b3c4-0000-4000-8000-000000000703",
      state: "awaiting_job",
      candidates: [
        {
          jobId: "f1a2b3c4-0000-4000-8000-000000000502",
          title: "Maple St hardscape",
          score: 0.68,
        },
        {
          jobId: "f1a2b3c4-0000-4000-8000-000000000501",
          title: "Johnson backyard install",
          score: 0.44,
        },
      ],
      created_at: iso(-0.04),
      expires_at: iso(0.083),
    });
    await ins(ctx, "channel_pending_confirm", {
      id: "f1a2b3c4-0000-4000-8000-000000000912",
      org_id: ORG,
      channel: "whatsapp",
      worker_id: "f1a2b3c4-0000-4000-8000-000000000402",
      phone_e164: "+15125550143",
      cost_record_id: "f1a2b3c4-0000-4000-8000-000000000708",
      state: "awaiting_amount",
      candidates: [],
      created_at: iso(-0.083),
      expires_at: iso(0.083),
    });

    await ins(ctx, "owner_flag", {
      id: "f1a2b3c4-0000-4000-8000-000000000f01",
      org_id: ORG,
      job_id: "f1a2b3c4-0000-4000-8000-000000000501",
      body: "Extra steps at the rear — requested on site, bill it",
      created_by: USER_OWNER,
      created_at: iso(-0.008),
      resolved_at: null,
    });

    const alerts = [
      [
        "a01",
        "unmatched_expense",
        "high",
        null,
        "706",
        "unmatched:cost:f1a2b3c4-0000-4000-8000-000000000706",
        "Supply run has no job",
        {
          summary: "$212.40 entered 3 days ago with no job link.",
          evidence: [
            "$212.40 on the Jobber expense",
            "No linked job",
            "Older than 24 hours",
          ],
          action: "match_to_job",
        },
        -3,
        -0.04,
      ],
      [
        "a02",
        "missing_receipt",
        "medium",
        "502",
        "707",
        "receipt:cost:f1a2b3c4-0000-4000-8000-000000000707",
        "No receipt for the $760 Home Depot purchase",
        {
          summary:
            "A QuickBooks purchase above the $50 receipt threshold has no photo.",
          evidence: [
            "$760.00 from QuickBooks purchase QBO-88150",
            "Matched to 1050 Maple St",
            "No attachment on file",
          ],
          action: "request_receipt",
        },
        -9,
        -0.083,
      ],
      [
        "a03",
        "margin_deterioration",
        "high",
        "501",
        null,
        "margin:job:f1a2b3c4-0000-4000-8000-000000000501",
        "Material is 92% spent while the job is 40% scheduled",
        {
          summary:
            "Recorded material has passed the 80% threshold set in settings.",
          evidence: [
            "$10,300 known material against an $11,200 budget",
            "6 of 15 scheduled days complete",
            "No approved change order for the extra steps",
          ],
          action: "review_job",
        },
        -1,
        -0.02,
      ],
      [
        "a04",
        "unbilled_extra",
        "medium",
        "501",
        null,
        "extra:job:f1a2b3c4-0000-4000-8000-000000000501",
        "Extra steps at the rear are not on a change order",
        {
          summary:
            "Labour and material logged after the quote with no approved change order.",
          evidence: [
            "CO-1042-1 is still a draft for $340",
            "18 extra crew hours logged this week",
            "Jobber invoice line does not include the steps",
          ],
          action: "draft_change_order",
        },
        -2,
        -0.17,
      ],
      [
        "a05",
        "duplicate",
        "low",
        "503",
        "705",
        "duplicate:link:f1a2b3c4-0000-4000-8000-000000000704:f1a2b3c4-0000-4000-8000-000000000705",
        "Possible duplicate: Site One $41.75",
        {
          summary:
            "Two QuickBooks charges with the same vendor and amount, one day apart.",
          evidence: [
            "QBO-88190 on 19 Dec, matched to 1058",
            "QBO-88207 on 20 Dec, no receipt",
            "Duplicate mode is set to confirm",
          ],
          action: "confirm_duplicate",
        },
        -6,
        -1,
      ],
    ] as const;
    for (const [
      suffix,
      type,
      severity,
      job,
      cost,
      dedupe,
      title,
      detail,
      first,
      last,
    ] of alerts) {
      await ins(ctx, "alert", {
        id: `f1a2b3c4-0000-4000-8000-000000000${suffix}`,
        org_id: ORG,
        type,
        severity,
        state: "open",
        job_id: job ? `f1a2b3c4-0000-4000-8000-000000000${job}` : null,
        cost_record_id: cost
          ? `f1a2b3c4-0000-4000-8000-000000000${cost}`
          : null,
        time_entry_id: null,
        dedupe_key: dedupe,
        title,
        detail,
        first_seen_at: iso(first),
        last_seen_at: iso(last),
        acknowledged_by: null,
        acknowledged_at: null,
        resolved_at: null,
      });
    }

    for (const [actor, action, entity, id, before, after] of [
      [
        "technician",
        "cost_record.confirm",
        "cost_record",
        "701",
        {},
        { jobId: "f1a2b3c4-0000-4000-8000-000000000501" },
      ],
      [
        "user",
        "cost_record.confirm",
        "cost_record",
        "707",
        {},
        { jobId: "f1a2b3c4-0000-4000-8000-000000000502" },
      ],
      [
        "system",
        "cost_record_link.propose",
        "cost_record",
        "705",
        {},
        {
          primaryCostRecordId: "f1a2b3c4-0000-4000-8000-000000000704",
          state: "proposed",
        },
      ],
      [
        "user",
        "job.rename",
        "job",
        "501",
        { display_name: null },
        { display_name: "Johnson backyard install", reference: "1042" },
      ],
      [
        "user",
        "org_settings.update",
        "org_settings",
        ORG,
        { duplicateMode: "auto" },
        { duplicateMode: "confirm" },
      ],
    ] as const) {
      await ins(ctx, "audit_log", {
        org_id: ORG,
        actor_type: actor,
        actor_id: null,
        action,
        entity_type: entity,
        entity_id: `f1a2b3c4-0000-4000-8000-000000000${id}`,
        before,
        after,
        request_id: null,
      });
    }

    for (const suffix of ["501", "502", "503", "504", "505", "506"]) {
      await recomputeJobCostSummary(
        ctx,
        `f1a2b3c4-0000-4000-8000-000000000${suffix}`,
      );
    }
    return { seeded: true };
  },
});
