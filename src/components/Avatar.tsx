export function Avatar({ name, size = "h-9 w-9 text-sm" }: { name: string; size?: string }) {
  const initials = name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span className={`grid shrink-0 place-items-center rounded-full font-bold text-white ${size}`}
      style={{ background: `linear-gradient(135deg, hsl(${hue} 70% 55%), hsl(${(hue + 40) % 360} 70% 45%))` }}>
      {initials}
    </span>
  );
}
