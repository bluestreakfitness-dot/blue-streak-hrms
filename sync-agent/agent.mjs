// Blue Streak HRMS Sync Agent
// Runs on the PC with eTimeTrack Lite. Every few minutes it reads punches newer than the last one
// it sent from the eTimeTrack Lite SQL Server database (read-only) and posts them to the HRMS.
//
//   node agent.mjs            run forever
//   node agent.mjs --once     one pass, then exit (for Task Scheduler)
//   node agent.mjs --check    test the database connection and list punch tables
//   node agent.mjs --dry-run  read and print, send nothing, save nothing

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sql from "mssql";

const VERSION = "1.0.0";
const DIR = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(DIR, "config.json");
const STATE_PATH = path.join(DIR, "state.json");
const BATCH = 2000;
const args = new Set(process.argv.slice(2));
const DRY = args.has("--dry-run");

function log(...a) {
  console.log(new Date().toISOString(), ...a);
}

function loadJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}

const config = loadJson(CONFIG_PATH, null);
if (!config) {
  console.error(`No config.json next to agent.mjs. Copy config.example.json to config.json and fill it in.`);
  process.exit(1);
}
const logs = { tablePattern: "DeviceLogs_{M}_{YYYY}", idColumn: "DeviceLogId", userColumn: "UserId",
  timeColumn: "LogDate", deviceColumn: "DeviceId", monthsBack: 1, ...(config.logs ?? {}) };
const state = loadJson(STATE_PATH, { tables: {}, directoryAt: null });

function saveState() {
  if (DRY) return;
  fs.writeFileSync(STATE_PATH + ".tmp", JSON.stringify(state, null, 2));
  fs.renameSync(STATE_PATH + ".tmp", STATE_PATH);
}

const ident = (s) => `[${String(s).replace(/]/g, "]]")}]`;

function tableFor(year, month) {
  return logs.tablePattern
    .replace("{YYYY}", String(year))
    .replace("{MM}", String(month).padStart(2, "0"))
    .replace("{M}", String(month));
}

/** Monthly log tables to read: this month and `monthsBack` before it (punches near month end). */
function tablesToRead(now = new Date()) {
  const out = [];
  for (let i = logs.monthsBack; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push(tableFor(d.getFullYear(), d.getMonth() + 1));
  }
  return [...new Set(out)];
}

// eTimeTrack stores local (IST) wall-clock time without a zone. mssql reads it as UTC by default,
// so the UTC fields of the Date are the wall-clock fields.
function wallClock(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

async function post(payload) {
  if (DRY) {
    log(`[dry run] would send ${payload.punches.length} punches`, payload.punches.slice(0, 5));
    return { inserted: 0 };
  }
  const res = await fetch(new URL("/api/sync/punches", config.serverUrl), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${config.token}` },
    body: JSON.stringify({ ...payload, agentVersion: VERSION }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HRMS answered ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

async function tableExists(pool, name) {
  const r = await pool.request().input("n", sql.NVarChar, name).query("SELECT OBJECT_ID(@n, 'U') AS id");
  return r.recordset[0].id !== null;
}

async function syncTable(pool, table) {
  if (!(await tableExists(pool, table))) return 0;
  let sent = 0;
  for (;;) {
    const last = state.tables[table] ?? 0;
    const q = `SELECT TOP (${BATCH}) ${ident(logs.idColumn)} AS id, ${ident(logs.userColumn)} AS userId,
                 ${ident(logs.timeColumn)} AS logTime, ${logs.deviceColumn ? ident(logs.deviceColumn) : "NULL"} AS deviceId
               FROM ${ident(table)}
               WHERE ${ident(logs.idColumn)} > @last AND ${ident(logs.timeColumn)} >= @from
               ORDER BY ${ident(logs.idColumn)}`;
    const r = await pool.request()
      .input("last", sql.BigInt, last)
      .input("from", sql.DateTime, new Date(`${config.startFrom ?? "2000-01-01"}T00:00:00Z`))
      .query(q);
    const rows = r.recordset;
    if (rows.length === 0) break;
    const punches = rows
      .filter((x) => x.userId !== null && x.logTime instanceof Date)
      .map((x) => ({
        enrolmentNo: String(x.userId).trim(),
        time: wallClock(x.logTime),
        ...(x.deviceId !== null && x.deviceId !== undefined ? { deviceRef: String(x.deviceId) } : {}),
      }));
    const res = await post({ punches });
    state.tables[table] = Number(rows[rows.length - 1].id);
    saveState();
    sent += punches.length;
    log(`${table}: sent ${punches.length} punches (${res.inserted ?? 0} new) up to id ${state.tables[table]}`);
    if (rows.length < BATCH || DRY) break;
  }
  return sent;
}

async function syncDirectory(pool) {
  if (!config.directory?.enabled) return;
  const day = new Date().toISOString().slice(0, 10);
  if (state.directoryAt === day) return;
  try {
    const r = await pool.request().query(config.directory.query);
    const directory = r.recordset
      .filter((x) => x.code !== null && x.code !== undefined)
      .map((x) => ({ enrolmentNo: String(x.code).trim(), name: String(x.name ?? "").trim() }));
    await post({ punches: [], directory });
    state.directoryAt = day;
    saveState();
    log(`Sent ${directory.length} names from eTimeTrack`);
  } catch (e) {
    log(`Couldn't read employee names (not required): ${e.message}`);
  }
}

async function pass() {
  let pool;
  try {
    pool = await sql.connect({ ...config.sql, options: { encrypt: false, trustServerCertificate: true, ...(config.sql.options ?? {}) } });
    let total = 0;
    for (const t of tablesToRead()) total += await syncTable(pool, t);
    await syncDirectory(pool);
    if (total === 0) await post({ punches: [] }); // heartbeat: shows the agent is alive
  } catch (e) {
    log(`Error: ${e.message}`);
    try {
      await post({ punches: [], error: String(e.message).slice(0, 400) });
    } catch {
      // offline; the next pass retries
    }
  } finally {
    await pool?.close();
  }
}

async function check() {
  const pool = await sql.connect({ ...config.sql, options: { encrypt: false, trustServerCertificate: true, ...(config.sql.options ?? {}) } });
  const r = await pool.request().query("SELECT name FROM sys.tables WHERE name LIKE 'DeviceLogs%' ORDER BY name");
  log("Connected. Punch tables:", r.recordset.map((x) => x.name).join(", ") || "(none found)");
  for (const t of tablesToRead()) {
    if (await tableExists(pool, t)) {
      const c = await pool.request().query(`SELECT COUNT(*) AS n, MAX(${ident(logs.timeColumn)}) AS latest FROM ${ident(t)}`);
      log(`${t}: ${c.recordset[0].n} rows, latest ${c.recordset[0].latest ? wallClock(c.recordset[0].latest) : "-"}`);
    } else log(`${t}: not found (check logs.tablePattern in config.json)`);
  }
  await pool.close();
}

if (args.has("--check")) {
  check().catch((e) => {
    console.error("Couldn't connect:", e.message);
    process.exit(1);
  });
} else if (args.has("--once") || DRY) {
  await pass();
} else {
  log(`Blue Streak Sync Agent ${VERSION} started. Every ${config.pollSeconds ?? 180} s.`);
  for (;;) {
    await pass();
    await new Promise((r) => setTimeout(r, (config.pollSeconds ?? 180) * 1000));
  }
}
