"use client";

/** Opens the browser's print dialog, where "Save as PDF" makes a PDF. */
export function PrintButton({ label = "🖨️ Print or save PDF" }: { label?: string }) {
  return <button type="button" onClick={() => window.print()} className="btn-secondary">{label}</button>;
}
