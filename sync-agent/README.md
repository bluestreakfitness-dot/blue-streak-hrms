# Blue Streak Sync Agent

Runs on the Windows PC that has **eTimeTrack Lite**. Every 3 minutes it reads punches newer than the
last one it sent from eTimeTrack Lite's SQL Server database and posts them to the HRMS. It only reads;
eTimeTrack Lite and the devices keep working exactly as today.

## 1. In the HRMS

Settings > eSSL Sync Agents > *Add an agent*, pick the branch, and copy the `serverUrl` and `token`
it shows (the token is shown once).

## 2. A read-only SQL login (once per PC)

In SQL Server Management Studio on that PC, connected to the eTimeTrack instance:

```sql
CREATE LOGIN hrms_reader WITH PASSWORD = 'pick-a-strong-password';
USE etimetracklite1;               -- your eTimeTrack database name
CREATE USER hrms_reader FOR LOGIN hrms_reader;
ALTER ROLE db_datareader ADD MEMBER hrms_reader;
```

SQL Server must allow SQL logins (Server properties > Security > *SQL Server and Windows Authentication mode*).

## 3. Install

1. Install Node.js 20 or newer (LTS) from nodejs.org.
2. Copy this `sync-agent` folder to the PC, for example `C:\BlueStreakSync`.
3. In that folder: `npm install`
4. Copy `config.example.json` to `config.json` and fill in:
   - `serverUrl`, `token` from step 1
   - `sql.server` / `sql.instanceName` / `sql.database` / `sql.user` / `sql.password`
   - `startFrom`: the first date to send (for example the start of the current salary cycle)
5. Test: `npm run check` lists the punch tables (eTimeTrack Lite keeps one per month, `DeviceLogs_12_2026`).
6. Dry run: `npm run dry-run` prints what would be sent without sending.
7. Run: `npm start`. You should see "sent N punches", and the agent shows *Online* in the HRMS.

## 4. Keep it running

Use Windows Task Scheduler: *Create Task* > trigger **At startup** > action `node.exe` with argument
`C:\BlueStreakSync\agent.mjs` and *Start in* `C:\BlueStreakSync`. Tick *Run whether user is logged on or not*
and, under Settings, *If the task fails, restart every 1 minute*.

(Alternatively run `node agent.mjs --once` every 5 minutes from Task Scheduler.)

## How it behaves

- Remembers the last log ID per monthly table in `state.json`, so nothing is sent twice. The HRMS
  also ignores duplicates, so deleting `state.json` to resend is safe.
- If the internet is down it simply tries again next round; punches wait in eTimeTrack.
- Once a day it also sends eTimeTrack's employee names, which helps HR link unknown IDs.
- Different table or column names? Change the `logs` section of `config.json`.
