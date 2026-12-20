import type { Block } from "@/lib/offers/letter";

/** The letter on screen and in print, under a simple branded heading (the Word file carries the real letterhead). */
export function LetterView({ blocks, brand, entity, address }: { blocks: Block[]; brand: string; entity: string | null; address: string | null }) {
  return (
    <article className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 text-[13.5px] leading-relaxed shadow-sm print:max-w-none print:border-0 print:p-0 print:shadow-none sm:p-10">
      <header className="mb-6 border-b-4 border-brand-600 pb-3">
        <p className="text-2xl font-black tracking-tight text-brand-700">{brand}</p>
        {entity && <p className="text-sm font-semibold">{entity}</p>}
        {address && <p className="text-xs text-slate-500">{address}</p>}
      </header>
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "p":
            return <p key={i} className={`mb-2 ${b.align === "right" ? "text-right" : "text-justify"}`}>{b.runs.map((r, j) => r.bold ? <b key={j}>{r.text}</b> : <span key={j}>{r.text}</span>)}</p>;
          case "h":
            return <h3 key={i} className="mt-4 mb-1.5 font-bold">{b.text}</h3>;
          case "li":
            return <p key={i} className="mb-1 pl-5 -indent-3 text-justify">• {b.runs.map((r, j) => r.bold ? <b key={j}>{r.text}</b> : <span key={j}>{r.text}</span>)}</p>;
          case "gap":
            return <div key={i} className="h-3" />;
          case "sign":
            return <div key={i} className="mt-10">{b.lines.map((l, j) => <p key={j} className={j === 0 ? "font-bold" : ""}>{l}</p>)}</div>;
        }
      })}
    </article>
  );
}
