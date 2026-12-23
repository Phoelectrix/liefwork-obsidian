/** Size and date readout text for a file lief. */

const UNITS = ["B", "KB", "MB", "GB"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Decimal units (1000). Rounded when >= 100 or bytes, else one decimal. */
export function formatSize(bytes: number): string {
  let v = bytes, i = 0;
  while (v >= 1000 && i < 3) { v /= 1000; i++; }
  return (v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)) + " " + UNITS[i];
}

/** organic `27 Nov 2024`; retro `07 NOV 24`. UTC parts. "" for an invalid date. */
export function formatDate(iso: string, style: "organic" | "retro"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const day = d.getUTCDate(), mon = MON[d.getUTCMonth()]!, year = d.getUTCFullYear();
  if (style === "organic") return `${day} ${mon} ${year}`;
  return `${String(day).padStart(2, "0")} ${mon.toUpperCase()} ${String(year).slice(2)}`;
}
