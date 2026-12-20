export function fmtMs(ms: number) {
  const m = Math.floor(ms / 60000);
  const s = ((ms % 60000) / 1000).toFixed(3);
  return m ? `${m} min ${s} s` : `${s} s`;
}
