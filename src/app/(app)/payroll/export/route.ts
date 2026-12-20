import ExcelJS from "exceljs";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { cycleDays } from "@/lib/attendance/cycle";
import { listBranches } from "@/lib/data";
import { branchPayroll, cycleKey, parseCycle, savedSlips } from "@/lib/payroll/data";
import { seesPay } from "@/lib/roles";

/** Branch payroll as Excel: a payroll sheet, an attendance grid (person x date) and a bank transfer sheet. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!seesPay(user.role)) return new Response("Forbidden", { status: 403 });
  const url = new URL(request.url);
  const branchId = url.searchParams.get("branch") ?? "";
  const cycle = parseCycle(url.searchParams.get("cycle"));
  const branch = (await listBranches()).find((b) => b.id === branchId);
  if (!branch) return new Response("Branch not found", { status: 404 });

  const { run, rows } = await branchPayroll(branchId, cycle);
  const saved = run && (run.status === "locked" || run.status === "paid") ? await savedSlips(run.id) : null;
  const supabase = await createClient();
  const { data: bank } = await supabase.from("employee_private").select("employee_id, bank_account_no, bank_ifsc, bank_account_name")
    .in("employee_id", rows.map((r) => r.slip.employee.id));
  const bankBy = new Map((bank ?? []).map((b) => [b.employee_id as string, b]));

  const wb = new ExcelJS.Workbook();
  wb.creator = "Blue Streak HRMS";
  const status = run?.status ?? "draft";

  const pay = wb.addWorksheet("Payroll", { views: [{ state: "frozen", xSplit: 2, ySplit: 3 }] });
  pay.addRow([`${branch.name} · ${cycle.name} Salary (${cycle.start} to ${cycle.end}) · ${status.toUpperCase()}`]).font = { bold: true, size: 13 };
  pay.addRow([]);
  const head = ["Employee ID", "Name", "Designation", "Working days", "Paid days", "Present", "Half days", "SL", "CL", "Unpaid leave",
    "Absent", "Holidays", "Extra days", "Per day", "Salary", "Sunday/holiday pay", "Bonus / class pay / additions",
    "Strike minutes", "Strike deduction", "Other deductions", "Gross", "Total deductions", "Net pay", "On hold"];
  pay.addRow(head).font = { bold: true };
  for (const r of rows) {
    const s = saved?.get(r.slip.employee.id)?.slip ?? r.slip;
    const x = s.result;
    const earn = (l: string) => x.earnings.find((e) => e.label === l)?.amount ?? 0;
    const strikeCut = x.deductions.find((d) => d.label === "Late / early strikes")?.amount ?? 0;
    const salary = earn("Salary");
    const offPay = earn("Sunday / holiday working");
    pay.addRow([s.employee.employee_code, s.employee.full_name, s.employee.designation ?? "", x.workingDays, x.paidDays,
      x.counts.present, x.counts.halfDays, x.counts.sl, x.counts.cl, x.counts.ul, x.counts.absent, x.counts.holidays, x.extraDays,
      x.perDay, salary, offPay, Math.round((x.gross - salary - offPay) * 100) / 100, x.strikes.deductedMinutes, strikeCut,
      Math.round((x.totalDeductions - strikeCut) * 100) / 100, x.gross, x.totalDeductions, x.net, x.held.join("; ")]);
  }
  const last = pay.rowCount;
  const total = pay.addRow(["", "Total"]);
  for (const col of [15, 16, 17, 19, 20, 21, 22, 23]) {
    const letter = pay.getColumn(col).letter;
    total.getCell(col).value = { formula: `SUM(${letter}4:${letter}${last})` };
  }
  total.font = { bold: true };
  pay.columns.forEach((c, i) => { c.width = i === 1 ? 24 : i === 23 ? 30 : 12; });
  for (const col of [14, 15, 16, 17, 19, 20, 21, 22, 23]) pay.getColumn(col).numFmt = "#,##0.00";

  const grid = wb.addWorksheet("Attendance", { views: [{ state: "frozen", xSplit: 2, ySplit: 1 }] });
  const dates = cycleDays(cycle);
  grid.addRow(["Employee ID", "Name", ...dates.map((d) => Number(d.slice(8))), "P", "HD", "SL", "CL", "UL", "A", "MP", "Paid days"]).font = { bold: true };
  for (const r of rows) {
    const by = new Map(r.days.map((d) => [d.date, d]));
    const x = r.slip.result;
    grid.addRow([r.slip.employee.employee_code, r.slip.employee.full_name,
      ...dates.map((d) => { const day = by.get(d); return day ? (day.pending ? "" : day.status + (day.extraDay ? "+" : "")) : ""; }),
      x.counts.present, x.counts.halfDays, x.counts.sl, x.counts.cl, x.counts.ul, x.counts.absent, x.counts.missing, x.paidDays]);
  }
  grid.getColumn(2).width = 24;
  for (let i = 3; i < 3 + dates.length; i++) grid.getColumn(i).width = 4.5;

  const bankSheet = wb.addWorksheet("Bank transfer");
  bankSheet.addRow(["Employee ID", "Name", "Account holder", "Account number", "IFSC", "Amount", "Narration"]).font = { bold: true };
  for (const r of rows) {
    const s = saved?.get(r.slip.employee.id)?.slip ?? r.slip;
    if (s.result.net <= 0) continue;
    const b = bankBy.get(s.employee.id);
    bankSheet.addRow([s.employee.employee_code, s.employee.full_name, b?.bank_account_name ?? s.employee.full_name,
      b?.bank_account_no ?? "MISSING", b?.bank_ifsc ?? "MISSING", s.result.net, `Salary ${cycle.name}`]);
  }
  bankSheet.columns.forEach((c) => { c.width = 20; });
  bankSheet.getColumn(4).numFmt = "@";

  const buf = await wb.xlsx.writeBuffer();
  const name = `Payroll ${branch.code} ${cycleKey(cycle)}${status === "draft" || status === "submitted" ? " DRAFT" : ""}.xlsx`;
  return new Response(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
