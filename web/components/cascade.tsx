"use client";

import { useEffect, useRef, useState } from "react";

// Cascade horizontale : du chiffre d'affaires au résultat net, une ligne par poste (libellés lisibles
// à toutes les largeurs). Couleurs par rôle : produits en bleu, charges en gris, soldes en violet
// (contraste >= 3:1 sur fond blanc, différences de luminosité lisibles par les daltoniens).
// Le tableau du compte de résultat, juste en dessous, sert de vue tabulaire.
export type Etape = { libelle: string; montant: number; solde?: boolean };

const COULEURS = { produit: "#3B6EA5", charge: "#7D8592", solde: "#30323E" };
const fmt = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const k = (v: number) => {
  const n = Math.round(v / 1000);
  return `${(n === 0 ? 0 : n).toLocaleString("fr-FR")} k€`;
};

const LIGNE = 30; // hauteur d'une ligne (px)
const BARRE = 18; // épaisseur d'une barre (px)

export function Cascade({ etapes }: { etapes: Etape[] }) {
  const conteneur = useRef<HTMLDivElement>(null);
  const [largeur, setLargeur] = useState(700);
  const [survol, setSurvol] = useState<number | null>(null);

  // Dessin en pixels réels : le texte garde sa taille quelle que soit la largeur de l'écran
  useEffect(() => {
    const el = conteneur.current;
    if (!el) return;
    const obs = new ResizeObserver(([e]) => setLargeur(Math.max(320, Math.floor(e.contentRect.width))));
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const barres = positions(etapes);
  const valeurs = barres.flatMap((b) => [b.de, b.a, 0]);
  const max = Math.max(...valeurs);
  const min = Math.min(...valeurs);
  const gaucheLibelles = largeur < 520 ? 130 : 190;
  const droite = 70; // place pour la valeur en bout de barre
  const zone = largeur - gaucheLibelles - droite;
  const x = (v: number) => gaucheLibelles + ((v - min) / (max - min || 1)) * zone;
  const haut = 22;
  const H = haut + barres.length * LIGNE + 4;

  // Graduations rondes
  const etendue = max - min || 1;
  const unite = Math.pow(10, Math.floor(Math.log10(etendue / 4)));
  const pasGrad = [1, 2, 5, 10].map((m) => m * unite).find((p) => etendue / p <= 5) ?? unite * 10;
  const graduations: number[] = [];
  for (let v = Math.ceil(min / pasGrad) * pasGrad; v <= max; v += pasGrad) graduations.push(v);

  const seuilLibelle = 0.05 * Math.max(Math.abs(max), Math.abs(min));

  return (
    <div ref={conteneur} className="relative">
      <div className="mb-2 flex flex-wrap gap-4 text-[12px] text-noir70">
        {(["produit", "charge", "solde"] as const).map((r) => (
          <span key={r} className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded-sm" style={{ background: COULEURS[r] }} />
            {r === "produit" ? "Produits" : r === "charge" ? "Charges" : "Soldes"}
          </span>
        ))}
      </div>
      <svg width={largeur} height={H} role="img" aria-label="Cascade du chiffre d'affaires au résultat net">
        {graduations.map((g) => (
          <g key={g}>
            <line x1={x(g)} x2={x(g)} y1={haut - 4} y2={H} stroke={g === 0 ? "#9aa0a8" : "#e6e8eb"} strokeWidth={1} />
            <text x={x(g)} y={12} textAnchor="middle" fontSize={11} fill="#4D4D4D">{k(g)}</text>
          </g>
        ))}
        {barres.map((b, i) => {
          const y = haut + i * LIGNE;
          const x1 = x(Math.min(b.de, b.a));
          const w = Math.max(2, Math.abs(x(b.a) - x(b.de)));
          const montant = b.solde ? b.a : b.montant;
          const afficher = b.solde || Math.abs(b.montant) >= seuilLibelle;
          return (
            <g
              key={b.libelle}
              tabIndex={0}
              onPointerEnter={() => setSurvol(i)}
              onPointerLeave={() => setSurvol(null)}
              onFocus={() => setSurvol(i)}
              onBlur={() => setSurvol(null)}
              className="outline-none"
            >
              <rect x={0} y={y} width={largeur} height={LIGNE} fill={survol === i ? "#f4f5f7" : "transparent"} />
              <text
                x={gaucheLibelles - 10}
                y={y + LIGNE / 2 + 4}
                textAnchor="end"
                fontSize={12.5}
                fontWeight={b.solde ? 600 : 400}
                fill={b.solde ? "#30323E" : "#4D4D4D"}
              >
                {b.libelle}
              </text>
              <rect x={x1} y={y + (LIGNE - BARRE) / 2} width={w} height={BARRE} rx={3} fill={COULEURS[b.role]} />
              {i < barres.length - 1 && !barres[i + 1].solde && (
                <line x1={x(b.a)} x2={x(b.a)} y1={y + (LIGNE + BARRE) / 2} y2={y + LIGNE + (LIGNE - BARRE) / 2} stroke="#b8bdc4" strokeWidth={1} />
              )}
              {(afficher || survol === i) && (
                <text
                  x={Math.max(x(b.de), x(b.a)) + 6}
                  y={y + LIGNE / 2 + 4}
                  fontSize={12}
                  fontWeight={b.solde ? 600 : 400}
                  fill="#1f2028"
                >
                  {survol === i ? fmt.format(montant) : k(montant)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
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
