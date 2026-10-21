"use client";

import { useState } from "react";

// Graphique en cascade : du chiffre d'affaires au résultat net.
// Couleurs par rôle (palette validée, daltonisme compris) : produits en bleu, charges en rouge,
// soldes en violet. Le tableau du compte de résultat sert de vue tabulaire.
export type Etape = { libelle: string; montant: number; solde?: boolean };

const COULEURS = { produit: "#3B6EA5", charge: "#E30513", solde: "#30323E" };
const fmt = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const k = (v: number) => `${Math.round(v / 1000).toLocaleString("fr-FR")} k€`;

export function Cascade({ etapes }: { etapes: Etape[] }) {
  const [survol, setSurvol] = useState<number | null>(null);

  const barres = positions(etapes);

  const valeurs = barres.flatMap((b) => [b.de, b.a, 0]);
  const max = Math.max(...valeurs);
  const min = Math.min(...valeurs);
  const L = 900, H = 300, gauche = 64, bas = 64, haut = 16;
  const hauteurUtile = H - bas - haut;
  const y = (v: number) => haut + ((max - v) / (max - min || 1)) * hauteurUtile;
  const pas = (L - gauche) / barres.length;
  const largeur = Math.min(24, pas * 0.6);

  // Graduations rondes
  const etendue = max - min || 1;
  const unite = Math.pow(10, Math.floor(Math.log10(etendue / 4)));
  const pasGrad = [1, 2, 5, 10].map((m) => m * unite).find((p) => etendue / p <= 6) ?? unite * 10;
  const graduations: number[] = [];
  for (let v = Math.ceil(min / pasGrad) * pasGrad; v <= max; v += pasGrad) graduations.push(v);

  const actif = survol !== null ? barres[survol] : null;

  return (
    <div className="relative">
      <div className="mb-2 flex flex-wrap gap-4 text-[12px] text-noir70">
        {(["produit", "charge", "solde"] as const).map((r) => (
          <span key={r} className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded-sm" style={{ background: COULEURS[r] }} />
            {r === "produit" ? "Produits" : r === "charge" ? "Charges" : "Soldes"}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${L} ${H}`} className="w-full" role="img" aria-label="Cascade du chiffre d'affaires au résultat net">
        {graduations.map((g) => (
          <g key={g}>
            <line x1={gauche} x2={L} y1={y(g)} y2={y(g)} stroke={g === 0 ? "#999" : "#e5e5e5"} strokeWidth={1} />
            <text x={gauche - 8} y={y(g) + 4} textAnchor="end" fontSize={11} fill="#4D4D4D">{k(g)}</text>
          </g>
        ))}
        {barres.map((b, i) => {
          const x = gauche + i * pas + (pas - largeur) / 2;
          const yHaut = y(Math.max(b.de, b.a));
          const h = Math.max(1, Math.abs(y(b.de) - y(b.a)));
          return (
            <g
              key={b.libelle}
              tabIndex={0}
              onPointerEnter={() => setSurvol(i)}
              onPointerLeave={() => setSurvol(null)}
              onFocus={() => setSurvol(i)}
              onBlur={() => setSurvol(null)}
              className="cursor-default outline-none"
            >
              <rect x={gauche + i * pas} y={haut} width={pas} height={hauteurUtile} fill="transparent" />
              <rect x={x} y={yHaut} width={largeur} height={h} rx={3} fill={COULEURS[b.role]} opacity={survol === null || survol === i ? 1 : 0.55} />
              {i < barres.length - 1 && !barres[i + 1].solde && (
                <line x1={x + largeur} x2={x + pas} y1={y(b.a)} y2={y(b.a)} stroke="#bbb" strokeWidth={1} />
              )}
              <text x={gauche + i * pas + pas / 2} y={H - bas + 14} textAnchor="middle" fontSize={10.5} fill="#4D4D4D">
                {decouper(b.libelle).map((ligne, j) => (
                  <tspan key={j} x={gauche + i * pas + pas / 2} dy={j === 0 ? 0 : 12}>{ligne}</tspan>
                ))}
              </text>
              {b.solde && (
                <text x={x + largeur / 2} y={yHaut - 6} textAnchor="middle" fontSize={11} fontWeight={600} fill="#000">
                  {k(b.a)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {actif && (
        <div
          className="pointer-events-none absolute top-8 rounded bg-white px-3 py-2 text-[12px] shadow-md ring-1 ring-bordure"
          style={{ left: `${((gauche + (survol ?? 0) * pas + pas / 2) / L) * 100}%`, transform: "translateX(-50%)" }}
        >
          <div className="text-[14px] font-semibold">{fmt.format(actif.solde ? actif.a : actif.montant)}</div>
          <div className="text-noir70">{actif.libelle}</div>
        </div>
      )}
    </div>
  );
}

// Position de chaque barre : les soldes partent de zéro, les autres du cumul précédent
function positions(etapes: Etape[]) {
  let cumul = 0;
  return etapes.map((e) => {
    if (e.solde) {
      cumul = e.montant;
      return { ...e, de: 0, a: e.montant, role: "solde" as const };
    }
    const de = cumul;
    cumul += e.montant;
    return { ...e, de, a: cumul, role: e.montant >= 0 ? ("produit" as const) : ("charge" as const) };
  });
}

// Libellé sur deux lignes au plus
function decouper(libelle: string): string[] {
  const mots = libelle.split(" ");
  if (libelle.length <= 12 || mots.length === 1) return [libelle];
  const lignes = ["", ""];
  for (const m of mots) {
    if (lignes[0].length + m.length <= 13 && !lignes[1]) lignes[0] = `${lignes[0]} ${m}`.trim();
    else lignes[1] = `${lignes[1]} ${m}`.trim();
  }
  if (lignes[1].length > 14) lignes[1] = `${lignes[1].slice(0, 13)}…`;
  return lignes;
}
