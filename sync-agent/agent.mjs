// Blue Streak HRMS Sync Agent
// Runs on the PC with eTimeTrack Lite. Every few minutes it reads punches newer than the last one
// it sent from the eTimeTrack Lite SQL Server database (read-only) and posts them to the HRMS.
//
//   node agent.mjs            run forever
//   node agent.mjs --once     one pass, then exit (for Task Scheduler)
//   node agent.mjs --check    test the database connection and list punch tables
//   node agent.mjs --dry-run  read and print, send nothing, save nothing
//   node agent.mjs --report   write report.txt describing the database layout (no personal data)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sql from "mssql";

const VERSION = "1.4.0";
const DIR = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(DIR, "config.json");
const STATE_PATH = path.join(DIR, "state.json");
const LOG_PATH = path.join(DIR, "sync-log.txt");
const LOG_MAX_BYTES = 1024 * 1024;
const BATCH = 2000;
const args = new Set(process.argv.slice(2));
const DRY = args.has("--dry-run");

const p2 = (n) => String(n).padStart(2, "0");
/** This PC's own clock, e.g. 2026-12-30 19:35:02. */
function localStamp(d = new Date()) {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

/** Appends a line to sync-log.txt. At 1 MB it becomes sync-log.old.txt and a new file starts
 *  (about two weeks of runs each). A failure to write never stops the sync. */
function record(line) {
  if (DRY) return;
  try {
    if (fs.existsSync(LOG_PATH) && fs.statSync(LOG_PATH).size > LOG_MAX_BYTES) {
      fs.renameSync(LOG_PATH, path.join(DIR, "sync-log.old.txt"));
    }
    fs.appendFileSync(LOG_PATH, `${localStamp()}  ${line}\r\n`);
  } catch {
    // e.g. the file is open in a program that locks it
  }
}

function log(...a) {
  console.log(new Date().toISOString(), ...a);
  record(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
}

function loadJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}

let config;
if (!fs.existsSync(CONFIG_PATH)) {
  console.error(`No config.json next to agent.mjs. Copy config.example.json to config.json and fill it in.`);
  process.exit(1);
}
try {
  config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8").replace(/^\uFEFF/, ""));
} catch (e) {
  console.error(`config.json has a typo: ${e.message}`);
  console.error(`Usually a missing " or , near that line. Compare it with config.example.json.`);
  process.exit(1);
}

// The token can live in token.txt (easier to paste into: anything around it, even line breaks, is ignored)
// or in config.json. Only the bsa_... part is used.
const TOKEN_PATH = path.join(DIR, "token.txt");
const findToken = (text) => String(text ?? "").match(/bsa_[A-Za-z0-9_-]{20,}/)?.[0] ?? null;
config.token = (fs.existsSync(TOKEN_PATH) && findToken(fs.readFileSync(TOKEN_PATH, "utf8"))) || findToken(config.token);
const needsToken = !args.has("--report") && !args.has("--check") && !args.has("--dry-run");
if (needsToken && !config.token) {
  console.error(`No agent token found. In the HRMS go to Settings > eSSL Sync Agents > Add an agent, copy the token
(it starts with bsa_) and paste it into token.txt next to agent.mjs:  notepad token.txt`);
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

/** The newest punch eTimeTrack has saved (newest month table first), to tell a delay in eTimeTrack
 *  apart from one in the agent. */
async function newestInSource(pool) {
  for (const t of tablesToRead().reverse()) {
    if (!(await tableExists(pool, t))) continue;
    const r = await pool.request().query(`SELECT MAX(${ident(logs.idColumn)}) AS id, MAX(${ident(logs.timeColumn)}) AS at FROM ${ident(t)}`);
    const row = r.recordset[0];
    if (row && row.at instanceof Date) return { table: t, id: Number(row.id), at: wallClock(row.at) };
  }
  return null;
}

async function columnsOf(pool, table) {
  const r = await pool.request().input("t", sql.NVarChar, table)
    .query("SELECT COLUMN_NAME AS name, DATA_TYPE AS type FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = @t ORDER BY ORDINAL_POSITION");
  return r.recordset;
}

/** eTimeTrack punches carry the code typed into the machine (EmployeeCodeInDevice), which can differ
 *  from the HR code (EmployeeCode). Use the machine code when the table has it. */
async function directoryQuery(pool) {
  if (config.directory?.query) return config.directory.query;
  const cols = new Set((await columnsOf(pool, "Employees")).map((c) => c.name.toLowerCase()));
  const code = cols.has("employeecodeindevice") ? "EmployeeCodeInDevice" : "EmployeeCode";
  return `SELECT ${code} AS code, EmployeeName AS name FROM Employees`;
}

/** The machines eTimeTrack knows, so the HRMS can tell which branch each punch came from. */
async function readDevices(pool) {
  if (!(await tableExists(pool, "Devices"))) return [];
  const cols = (await columnsOf(pool, "Devices")).map((c) => c.name);
  const pick = (...names) => cols.find((c) => names.includes(c.toLowerCase()));
  const id = pick("deviceid");
  if (!id) return [];
  const name = pick("devicefname", "devicename");
  const short = pick("devicesname");
  const serial = pick("serialnumber", "deviceserialno", "serialno");
  const r = await pool.request().query(`SELECT ${ident(id)} AS id${name ? `, ${ident(name)} AS name` : ""}${short ? `, ${ident(short)} AS short` : ""}${serial ? `, ${ident(serial)} AS serial` : ""} FROM Devices`);
  return r.recordset.filter((d) => d.id !== null).map((d) => ({
    deviceRef: String(d.id).trim(),
    ...(d.name ? { name: String(d.name).trim().slice(0, 120) } : {}),
    ...(d.short ? { shortName: String(d.short).trim().slice(0, 120) } : {}),
    ...(d.serial ? { serial: String(d.serial).trim().slice(0, 64) } : {}),
  }));
}

const normCode = (v) => {
  const t = String(v).trim();
  return /^\d+$/.test(t) ? String(Number(t)) : t;
};

/** The machine each person last punched on (this month and last), so the HRMS can file their
 *  name under the right branch. People with no recent punches are left out. */
async function lastMachines(pool) {
  const out = new Map();
  if (!logs.deviceColumn) return out;
  for (const t of tablesToRead().reverse()) {
    if (!(await tableExists(pool, t))) continue;
    const r = await pool.request().query(`SELECT userId, deviceId FROM (
        SELECT ${ident(logs.userColumn)} AS userId, ${ident(logs.deviceColumn)} AS deviceId,
               ROW_NUMBER() OVER (PARTITION BY ${ident(logs.userColumn)} ORDER BY ${ident(logs.timeColumn)} DESC) AS rn
        FROM ${ident(t)}) x WHERE rn = 1`);
    for (const x of r.recordset) {
      const k = normCode(x.userId ?? "");
      if (k && x.deviceId !== null && !out.has(k)) out.set(k, String(x.deviceId));
    }
  }
  return out;
}

async function syncDirectory(pool) {
  if (config.directory?.enabled === false) return;
  const day = new Date().toISOString().slice(0, 10);
  if (state.directoryAt === day) return;
  let devices = [];
  try {
    devices = await readDevices(pool);
  } catch (e) {
    log(`Couldn't read the machine list (not required): ${e.message}`);
  }
  try {
    const r = await pool.request().query(await directoryQuery(pool));
    const machines = await lastMachines(pool);
    const directory = r.recordset
      .filter((x) => x.code !== null && x.code !== undefined && String(x.code).trim() !== "")
      .map((x) => ({ enrolmentNo: String(x.code).trim(), name: String(x.name ?? "").trim().slice(0, 120),
        deviceRef: machines.get(normCode(x.code)) }))
      .filter((x) => x.deviceRef && x.name);
    await post({ punches: [], directory, devices });
    state.directoryAt = day;
    saveState();
    log(`Sent ${directory.length} names and ${devices.length} machines from eTimeTrack`);
  } catch (e) {
    log(`Couldn't read employee names (not required): ${e.message}`);
    if (devices.length) await post({ punches: [], devices }).catch(() => {});
  }
}

async function pass() {
  let pool;
  try {
    pool = await sql.connect({ ...config.sql, options: { encrypt: false, trustServerCertificate: true, ...(config.sql.options ?? {}) } });
    // Names and machines first, so the HRMS knows each machine's branch before its punches arrive.
    await syncDirectory(pool);
    let total = 0;
    for (const t of tablesToRead()) total += await syncTable(pool, t);
    let newest = null;
    try {
      newest = await newestInSource(pool);
    } catch (e) {
      log(`Couldn't read the newest punch time (not required): ${e.message}`);
    }
    // Heartbeat: shows the agent is alive, and how far eTimeTrack itself has got.
    await post({ punches: [], ...(newest ? { sourceLatest: newest.at } : {}) });
    const seen = newest
      ? `Newest punch in eTimeTrack: ${newest.at.replace("T", " ")} (${newest.table} id ${newest.id}); agent has sent up to id ${state.tables[newest.table] ?? 0}.`
      : "No punch table found for this month or last.";
    record(`OK     ${total ? `sent ${total} punches.` : "no new punches."} ${seen}`);
  } catch (e) {
    console.log(new Date().toISOString(), `Error: ${e.message}`);
    record(`ERROR  ${e.message}`);
    try {
      await post({ punches: [], error: String(e.message).slice(0, 400) });
    } catch {
      // offline; the next pass retries
    }
  } finally {
    await pool?.close();
  }
}

const SECRET = /pass|pwd|key|secret|token/i;

/** Writes report.txt: what the database looks like, so the agent can be matched to it.
 *  Table and column names, machine list, punch counts. No names, salaries or passwords. */
async function report() {
  const lines = [];
  const out = (...a) => { lines.push(a.join(" ")); console.log(...a); };
  const section = (t) => out(`\n== ${t} ==`);
  const cfgSql = { ...config.sql, options: { encrypt: false, trustServerCertificate: true, ...(config.sql.options ?? {}) } };
  out(`Blue Streak Sync Agent ${VERSION} report, ${new Date().toISOString()}`);
  out(`Node ${process.version}, ${process.platform}`);
  out(`Server ${config.sql.server}${config.sql.instanceName ? `\\${config.sql.instanceName}` : ""}${config.sql.port ? `:${config.sql.port}` : ""}, database ${config.sql.database}`);
  let pool;
  try {
    pool = await new sql.ConnectionPool(cfgSql).connect();
  } catch (e) {
    out(`Couldn't open database "${config.sql.database}": ${e.message}`);
    try {
      const rest = { ...cfgSql, database: undefined };
      const p = await new sql.ConnectionPool(rest).connect();
      const r = await p.request().query("SELECT name FROM sys.databases ORDER BY name");
      out("Databases on this server:", r.recordset.map((x) => x.name).join(", "));
      await p.close();
    } catch (e2) {
      out(`Couldn't list databases either: ${e2.message}`);
    }
    return finish();
  }
  try {
    const v = await pool.request().query("SELECT @@VERSION AS v, DB_NAME() AS db");
    out(String(v.recordset[0].v).split("\n")[0].trim());
    const dbs = await pool.request().query("SELECT name FROM sys.databases ORDER BY name");
    out("Databases on this server:", dbs.recordset.map((x) => x.name).join(", "));

    section("Tables (rows)");
    const t = await pool.request().query(`SELECT t.name, SUM(p.rows) AS n FROM sys.tables t
      JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1) GROUP BY t.name ORDER BY t.name`);
    out(t.recordset.map((x) => `${x.name} (${x.n})`).join(", ") || "(none)");
    const logTables = t.recordset.map((x) => x.name).filter((n) => /^devicelogs/i.test(n));

    const describe = async (name) => {
      const cols = await columnsOf(pool, name);
      out(`${name}: ${cols.map((c) => `${c.name} ${c.type}`).join(", ") || "(not found)"}`);
      return cols;
    };
    section("Columns");
    const wanted = tablesToRead();
    const current = wanted.at(-1);
    const logCols = await describe(logTables.includes(current) ? current : (logTables.at(-1) ?? current));
    for (const n of ["Employees", "Devices"]) await describe(n);

    section("Punch tables this agent will read");
    for (const name of wanted) {
      if (!(await tableExists(pool, name))) { out(`${name}: not found`); continue; }
      const c = await pool.request().query(`SELECT COUNT(*) AS n, MIN(${ident(logs.idColumn)}) AS minId, MAX(${ident(logs.idColumn)}) AS maxId,
        MIN(${ident(logs.timeColumn)}) AS first, MAX(${ident(logs.timeColumn)}) AS latest FROM ${ident(name)}`);
      const x = c.recordset[0];
      out(`${name}: ${x.n} punches, ids ${x.minId}-${x.maxId}, ${x.first ? wallClock(x.first) : "-"} to ${x.latest ? wallClock(x.latest) : "-"}`);
      if (logs.deviceColumn && logCols.some((col) => col.name.toLowerCase() === logs.deviceColumn.toLowerCase())) {
        const d = await pool.request().query(`SELECT ${ident(logs.deviceColumn)} AS d, COUNT(*) AS n, MAX(${ident(logs.timeColumn)}) AS latest
          FROM ${ident(name)} GROUP BY ${ident(logs.deviceColumn)} ORDER BY 1`);
        for (const r of d.recordset) out(`  machine ${r.d}: ${r.n} punches, latest ${r.latest ? wallClock(r.latest) : "-"}`);
      }
      // Shape of the enrolment numbers (lengths, leading zeros) without listing them.
      const u = await pool.request().query(`SELECT LEN(CAST(${ident(logs.userColumn)} AS NVARCHAR(50))) AS len,
        SUM(CASE WHEN CAST(${ident(logs.userColumn)} AS NVARCHAR(50)) LIKE '0%' THEN 1 ELSE 0 END) AS zeros,
        COUNT(DISTINCT ${ident(logs.userColumn)}) AS people FROM ${ident(name)} GROUP BY LEN(CAST(${ident(logs.userColumn)} AS NVARCHAR(50))) ORDER BY 1`);
      out(`  enrolment numbers: ${u.recordset.map((r) => `${r.people} people with ${r.len}-character codes${r.zeros ? " (some start with 0)" : ""}`).join("; ") || "-"}`);
    }

    section("Machines");
    if (await tableExists(pool, "Devices")) {
      const cols = (await columnsOf(pool, "Devices")).map((c) => c.name).filter((c) => !SECRET.test(c));
      const r = await pool.request().query(`SELECT ${cols.map(ident).join(", ")} FROM Devices`);
      for (const row of r.recordset) {
        out(Object.entries(row).filter(([, v]) => v !== null && v !== "").map(([k, v]) => `${k}=${v instanceof Date ? wallClock(v) : String(v).trim()}`).join(", "));
      }
    } else out("(no Devices table)");

    section("Employees in eTimeTrack");
    if (await tableExists(pool, "Employees")) {
      const q = await directoryQuery(pool);
      const r = await pool.request().query(`SELECT COUNT(*) AS n FROM (${q}) x`);
      out(`${r.recordset[0].n} employees. Names would be read with: ${q}`);
      const cols = new Set((await columnsOf(pool, "Employees")).map((c) => c.name.toLowerCase()));
      if (cols.has("employeecode") && cols.has("employeecodeindevice")) {
        const m = await pool.request().query("SELECT SUM(CASE WHEN EmployeeCode = EmployeeCodeInDevice THEN 1 ELSE 0 END) AS same, COUNT(*) AS n FROM Employees");
        out(`EmployeeCode equals EmployeeCodeInDevice for ${m.recordset[0].same} of ${m.recordset[0].n}`);
      }
    } else out("(no Employees table)");

    section("What the agent would send first");
    const sample = [];
    for (const name of wanted) {
      if (!(await tableExists(pool, name))) continue;
      const r = await pool.request().query(`SELECT TOP (3) ${ident(logs.idColumn)} AS id, ${ident(logs.timeColumn)} AS logTime
        FROM ${ident(name)} ORDER BY ${ident(logs.idColumn)} DESC`);
      for (const x of r.recordset) sample.push(`${name} id ${x.id} at ${x.logTime instanceof Date ? wallClock(x.logTime) : x.logTime}`);
    }
    out(sample.join("\n") || "(nothing)");
  } catch (e) {
    out(`Stopped early: ${e.message}`);
  } finally {
    await pool.close();
  }
  return finish();

  function finish() {
    fs.writeFileSync(path.join(DIR, "report.txt"), lines.join("\r\n") + "\r\n");
    console.log(`\nSaved ${path.join(DIR, "report.txt")}. Open it, copy everything, and paste it to Claude.`);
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

if (args.has("--report")) {
  await report();
} else if (args.has("--check")) {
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
