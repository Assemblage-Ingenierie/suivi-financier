// Mise en forme française des montants et des dates.
const euros0 = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const euros2 = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 2 });
const nombre1 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

type Montant = number | string | null | undefined;

export const num = (v: Montant): number | null => (v === null || v === undefined || v === "" ? null : Number(v));

export function eur(v: Montant, decimales = false): string {
  const n = num(v);
  if (n === null || Number.isNaN(n)) return "–";
  return (decimales ? euros2 : euros0).format(n);
}

// Montant en milliers d'euros, pour les indicateurs : « 1 234 k€ »
export function keur(v: Montant): string {
  const n = num(v);
  if (n === null) return "–";
  return `${nombre1.format(Math.round(n / 100) / 10)} k€`;
}

export function pct(v: Montant, decimales = 1): string {
  const n = num(v);
  if (n === null) return "–";
  return `${n.toLocaleString("fr-FR", { maximumFractionDigits: decimales })} %`;
}

export function jours(v: Montant): string {
  const n = num(v);
  return n === null ? "–" : `${Math.round(n)} j`;
}

export function date(v: string | null | undefined): string {
  if (!v) return "–";
  const [a, m, j] = v.slice(0, 10).split("-");
  return `${j}/${m}/${a}`;
}

export function dateHeure(v: string | null | undefined): string {
  if (!v) return "–";
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(v));
}
