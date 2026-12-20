// Offer letter text, built from the Roorkee Sports Complex sample Vishal shared (Dec 2026):
// 7 days unpaid training, 3-month probation with no SL/CL, the 23rd-22nd salary cycle, 1 month's notice,
// transfer, documents, exclusivity, intoxication, uniform recovery (₹1,000 each if leaving within 3 months),
// and acceptance within 48 hours. Pure functions: the same blocks render as HTML and as Word.

import { rupeesInWords } from "../payroll/compute";
import { CL_NOTICE_WORKING_DAYS, LEAVE_PER_YEAR } from "../leave/rules";

export type Offer = {
  candidate_name: string;
  salutation: string; // "Mr." / "Ms."
  candidate_address: string | null;
  designation: string;
  branch_name: string;
  monthly_salary: number;
  joining_date: string; // ISO
  shift_text: string;
  training_days: number;
  probation_months: number;
  notice_months: number;
  uniform_cost: number;
  accept_hours: number;
  duties: string; // one per line, "Title: what it means"
  hr_email: string | null;
  signatory: string;
  letter_date: string; // ISO
};

/** A run of text; bold runs are wrapped in ** in the source strings. */
export type Run = { text: string; bold?: boolean };
export type Block =
  | { kind: "p"; runs: Run[]; align?: "right" }
  | { kind: "h"; text: string }
  | { kind: "li"; runs: Run[]; level?: 1 | 2 }
  | { kind: "gap" }
  | { kind: "sign"; lines: string[] };

/** "**Bold:** rest" -> runs */
export function runs(s: string): Run[] {
  return s.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((t) => (t.startsWith("**") ? { text: t.slice(2, -2), bold: true } : { text: t }));
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
export function longDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${ordinal(d)} ${MONTHS[m - 1]} ${y}`;
}
const money = (n: number) => `₹${n.toLocaleString("en-IN")}/-`;
const words = (n: number) => rupeesInWords(n).replace(/ Rupees Only$/, "");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const DUTY_TEMPLATES: Record<string, string> = {
  "Sales Executive": [
    "Lead Management & Conversion: Actively prospect, call, and follow up with inbound leads and interested prospects to drive memberships and facility bookings.",
    "Member Tours & Consultation: Conduct professional tours of the facility for visitors, explaining the available facilities, training programs, and services tailored to their needs.",
    "Data & Revenue Tracking: Maintain meticulous records of prospective leads, daily footfall, follow-up interactions, and payment receipts in the facility management database.",
    "Customer Relationship & Grievance Management: Act as the primary point of contact for member grievances; ensure customer complaints are logged accurately and escalated to management for prompt resolution.",
    "Facility & Quality Audits: Perform daily inspections to ensure all facilities, equipment, and customer areas are fully operational, clean, and safe before and during shift hours.",
    "Sales Targets: Consistently meet or exceed monthly individual and team sales targets set by the management.",
  ].join("\n"),
  "Personal Trainer": [
    "Member Training: Plan and deliver safe, effective workouts for members on the floor and in personal training sessions.",
    "Assessments & Programs: Carry out fitness assessments and design progressive programs suited to each member's goals and health.",
    "Floor Supervision: Correct form, guide new members on equipment, and ensure the gym floor is safe and orderly during your shift.",
    "Personal Training Sales: Promote and sell personal training packages and support the membership team in retaining members.",
    "Records: Keep accurate records of sessions, member progress, and attendance in the facility system.",
  ].join("\n"),
  "Front Desk Executive": [
    "Reception: Welcome members and visitors, manage check-ins, and keep the front desk professional and well organised.",
    "Enquiries & Bookings: Handle walk-in and phone enquiries, book trials and facility slots, and pass leads to the sales team.",
    "Payments & Records: Collect payments, issue receipts, and keep member records accurate and up to date in the facility system.",
    "Member Service: Resolve routine member requests and log complaints for management with complete details.",
  ].join("\n"),
  "Housekeeping": [
    "Cleanliness: Keep the gym floor, washrooms, changing rooms, and common areas clean and hygienic throughout the shift.",
    "Equipment Care: Wipe and sanitise equipment regularly and report any damage or faults immediately.",
    "Supplies: Maintain stock of cleaning materials and washroom supplies and inform the manager before they run out.",
  ].join("\n"),
  "Manager": [
    "Operations: Run the daily operations of the facility, including staff rosters, opening and closing, and service quality.",
    "Team Leadership: Lead, train, and review the performance of the team; approve leave and attendance requests in the HRMS.",
    "Revenue: Drive membership sales, renewals, and personal training revenue towards the monthly targets.",
    "Reporting: Share daily and monthly reports with the management and escalate issues promptly.",
  ].join("\n"),
};

export function offerBlocks(o: Offer): Block[] {
  const first = o.candidate_name.trim().split(/\s+/)[0];
  const duties = o.duties.split("\n").map((l) => l.trim()).filter(Boolean)
    .map((l) => (l.includes(":") && !l.startsWith("**") ? `**${l.slice(0, l.indexOf(":") + 1)}**${l.slice(l.indexOf(":") + 1)}` : l));
  const sal = o.monthly_salary;
  const blocks: Block[] = [
    { kind: "p", runs: [{ text: `Date: ${longDate(o.letter_date)}` }], align: "right" },
    { kind: "p", runs: [{ text: "To," }] },
    { kind: "p", runs: [{ text: `${o.salutation} ${o.candidate_name}`, bold: true }] },
    ...(o.candidate_address ? o.candidate_address.split("\n").filter((l) => l.trim()).map((l): Block => ({ kind: "p", runs: [{ text: l.trim() }] })) : []),
    { kind: "gap" },
    { kind: "p", runs: [{ text: "Subject: Offer of Employment", bold: true }] },
    { kind: "p", runs: [{ text: `Dear ${first},` }] },
    { kind: "p", runs: runs(`With reference to your application and subsequent interview, we are pleased to offer you the position of **${o.designation}** at **${o.branch_name}**. Your Date of Joining (DOJ) will be **${longDate(o.joining_date)}**.`) },
    { kind: "p", runs: [{ text: "Please find the terms and conditions of your employment outlined below:" }] },

    { kind: "h", text: "1. Remuneration & Working Hours" },
    { kind: "li", runs: runs(`**Monthly Salary:** You will receive a consolidated monthly salary of **${money(sal)} (Rupees ${words(sal)})**. In the event that Provident Fund (PF) and Employee State Insurance (ESI) deductions are implemented in the future, these statutory components will be deducted from this gross amount, and a revised salary breakup will be shared with you.`) },
    { kind: "li", runs: runs(`**Training & Probation:** As part of your onboarding process, you are required to attend a mandatory ${plural(o.training_days, "day")} training period${o.training_days ? " which shall be unpaid" : ""}. You are subject to a ${plural(o.probation_months, "month")}' probation period, during which no SL or CL shall be allowed. All off days during probation shall be deducted from the salary.`) },
    { kind: "li", runs: runs(`**Shift Timing:** Your daily shift will be scheduled from **${o.shift_text}**, or strictly as per the operational roster issued by the management.`) },
    { kind: "li", runs: runs("**Salary Cycle:** Salary is calculated from the 23rd of the previous month to the 22nd of the current month and processed between the 1st and 7th of the following month. Work done after the 22nd is included in the next month's salary, and the cycle continues the same way every month.") },
    { kind: "li", runs: runs("**Attendance:** Attendance is recorded on the biometric machine. A late arrival of 15 minutes or more, or leaving 10 minutes or more before the shift ends, counts as a strike; the first 2 of each in a salary cycle are excused, after which the late or early minutes are deducted from the salary.") },

    { kind: "h", text: `2. Core Duties & Responsibilities of ${o.designation}` },
    ...duties.map((d): Block => ({ kind: "li", runs: runs(d) })),

    { kind: "h", text: "3. Leave Policy" },
    { kind: "p", runs: [{ text: "a) Prior Intimation", bold: true }] },
    { kind: "li", runs: [{ text: `Leave must be applied for through the Blue Streak HRMS app and approved by your manager and HR. Casual leave must be applied for at least ${CL_NOTICE_WORKING_DAYS} working days in advance; sick leave may be applied for on the day.` }] },
    { kind: "li", runs: [{ text: "You must also inform your Superior and HR accordingly." }] },
    { kind: "li", runs: [{ text: `After probation, employees are allowed ${LEAVE_PER_YEAR} Sick Leaves (SL) and ${LEAVE_PER_YEAR} Casual Leaves (CL) in a calendar year, with at most 2 of each in a month. Unused leave lapses at the end of the year.` }] },
    { kind: "p", runs: [{ text: "b) Emergency Leave", bold: true }] },
    { kind: "li", runs: [{ text: "In case of emergencies, immediate intimation is mandatory and an MBBS doctor's medical certificate must be provided." }] },
    { kind: "li", runs: [{ text: "Failure to notify may result in the leave being treated as unapproved, and an unpaid penalty may apply." }] },
    { kind: "p", runs: [{ text: "c) Leave During Probation", bold: true }] },
    { kind: "li", runs: [{ text: `No leave will be granted during the ${plural(o.probation_months, "month")} probation period. Any leave taken during probation will be treated as unpaid leave.` }] },
    { kind: "li", runs: [{ text: "Any unapproved leave will attract a penalty as per company policy." }] },

    { kind: "h", text: "4. Termination / Resignation Policy" },
    { kind: "li", runs: [{ text: `If you wish to resign, you are required to provide at least ${o.notice_months === 1 ? "one (1) month's" : `${o.notice_months} months'`} written notice.` }] },
    { kind: "li", runs: [{ text: "Failure to serve the notice period may result in the forfeiture of pending salary, incentives, and any other documents." }] },

    { kind: "h", text: "5. Transfer Clause" },
    { kind: "p", runs: [{ text: "The management reserves the right to transfer or assign the employee to any branch, unit, department, or location of the company based on operational requirements and business needs. The employee agrees to comply with such transfers and perform duties as assigned at the new location. Any such transfer will be communicated by the management in advance, and the employee will be expected to report to the assigned location within the stipulated time." }] },

    { kind: "h", text: "6. Documents Required (to be submitted at the time of joining)" },
    ...["Aadhaar Card", "Police Verification / Character Certificate", "Bank Account Details", "Educational Documents", "Experience Letter (if any)", "Last 3 Months' Salary Slips (if any)"]
      .map((t): Block => ({ kind: "li", runs: [{ text: t }] })),

    { kind: "h", text: "7. Exclusivity & Conflict of Interest Clause" },
    { kind: "p", runs: [{ text: "The Employee shall devote their full professional time, attention, and abilities to the business of the Company during the term of employment. The Employee shall not, directly or indirectly, engage in, be employed by, consult for, or provide services to any other organization, individual, or entity operating in the same or similar industry as the Company, whether on a full-time, part-time, freelance, contractual, or advisory basis, during or outside working hours, without prior written consent from the Company." }] },
    { kind: "p", runs: [{ text: "Any breach of this clause shall be treated as gross misconduct. In such an event, the Company reserves the right to take disciplinary action, including but not limited to immediate termination of employment without prior notice. Additionally, any pending salary, incentives, commissions, or other monetary benefits may be forfeited at the sole discretion of the Company. The Company further reserves the right to initiate appropriate legal proceedings, including civil and/or criminal action, against the Employee in accordance with applicable laws, in case of any fraudulent activity, misrepresentation, or breach causing loss or damage to the Company." }] },

    { kind: "h", text: "8. Intoxication & Substance Policy" },
    { kind: "p", runs: [{ text: "Any kind of intoxication or being under the influence of alcohol is strictly prohibited during company duty hours or at the company premises. If found guilty, the employee shall be terminated immediately and all pending salary shall be forfeited as penalty." }] },

    { kind: "h", text: "9. Uniform Dress Policy & Grooming" },
    { kind: "li", runs: [{ text: "Employees must be well-groomed and wear the prescribed uniform during all working hours." }] },
    { kind: "li", runs: [{ text: `The company will provide official uniform to employees for work purposes. In the event that an employee leaves the organization within 3 months of joining, the cost of the issued uniform will be recovered. A deduction of INR ${o.uniform_cost.toLocaleString("en-IN")} per uniform will be made from the employee's salary or final settlement. Accordingly, if two uniforms have been issued, a total of INR ${(o.uniform_cost * 2).toLocaleString("en-IN")} will be deducted.` }] },

    { kind: "gap" },
    { kind: "p", runs: [{ text: `We look forward to having you as part of the ${o.branch_name} family. Please review this offer and formally communicate your acceptance${o.hr_email ? ` via email to ${o.hr_email}` : ""} within ${o.accept_hours} hours from the receipt of this letter, failing which this offer shall stand automatically withdrawn.` }] },
    { kind: "gap" },
    { kind: "sign", lines: [o.signatory || "Authorized Signatory", o.branch_name] },
  ];
  return blocks;
}

// ---------------------------------------------------------------------------
// Word (WordprocessingML) rendering
// ---------------------------------------------------------------------------
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export type DocxStyle = { font: string; size: number; indentLeft: number; indentRight: number };

/** Letter body as WordprocessingML paragraphs, to drop into a letterhead template. */
export function blocksToDocx(blocks: Block[], st: DocxStyle): string {
  const rPr = (bold?: boolean, size = st.size) =>
    `<w:rPr><w:rFonts w:ascii="${st.font}" w:hAnsi="${st.font}" w:cs="${st.font}"/>${bold ? "<w:b/><w:bCs/>" : ""}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>`;
  const r = (x: Run, size?: number) => `<w:r>${rPr(x.bold, size)}<w:t xml:space="preserve">${esc(x.text)}</w:t></w:r>`;
  const pPr = (extra = "", left = 0, after = 100) =>
    `<w:pPr><w:spacing w:before="0" w:after="${after}" w:line="264" w:lineRule="auto"/><w:ind w:left="${st.indentLeft + left}" w:right="${st.indentRight}"${left ? ` w:hanging="240"` : ""}/>${extra}</w:pPr>`;
  return blocks.map((b) => {
    switch (b.kind) {
      case "p":
        return `<w:p>${pPr(b.align ? `<w:jc w:val="${b.align}"/>` : `<w:jc w:val="both"/>`)}${b.runs.map((x) => r(x)).join("")}</w:p>`;
      case "h":
        return `<w:p>${pPr(`<w:keepNext/>`, 0, 80).replace('w:before="0"', 'w:before="160"')}${r({ text: b.text, bold: true }, st.size + 2)}</w:p>`;
      case "li":
        return `<w:p>${pPr(`<w:jc w:val="both"/>`, 360, 60)}${r({ text: "•\t" })}${b.runs.map((x) => r(x)).join("")}</w:p>`;
      case "gap":
        return `<w:p>${pPr()}</w:p>`;
      case "sign":
        return [`<w:p>${pPr()}</w:p>`, `<w:p>${pPr()}</w:p>`,
          ...b.lines.map((l, i) => `<w:p>${pPr("", 0, 0)}${r({ text: l, bold: i === 0 })}</w:p>`)].join("");
    }
  }).join("");
}
