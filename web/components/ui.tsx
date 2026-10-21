import type { ReactNode } from "react";
import { date } from "@/lib/format";

export function EnTete({ titre, exercice, dateArrete, clos = false, children }: {
  titre: string; exercice: string; dateArrete: string; clos?: boolean; children?: ReactNode;
}) {
  return (
    <div className="mb-6">
      <h1>{titre}</h1>
      <p className="text-noir70">
        Exercice {exercice}
        {clos ? " (clos)" : ""} · données au {date(dateArrete)}
      </p>
      {children}
    </div>
  );
}

// Indicateur : libellé, valeur, précision. Un seul indicateur « principal » par page (grand format).
export function Tuile({ libelle, valeur, precision, principal = false }: {
  libelle: string; valeur: string; precision?: ReactNode; principal?: boolean;
}) {
  return (
    <div className={`bg-gris-clair p-4 ${principal ? "sm:col-span-2" : ""}`}>
      <div className="text-[13px] text-noir70">{libelle}</div>
      <div className={`font-semibold text-black ${principal ? "text-[48px] leading-tight" : "text-[24px]"}`}>{valeur}</div>
      {precision && <div className="mt-1 text-[12px] text-noir70">{precision}</div>}
    </div>
  );
}

// États : une pastille de couleur et un libellé (jamais la couleur seule). Rouge = bloquant, orange = à vérifier.
export function Gravite({ niveau }: { niveau: "bloquant" | "important" }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px]">
      <span className={`inline-block h-2 w-2 rounded-full ${niveau === "bloquant" ? "bg-rouge" : "bg-orange"}`} />
      {niveau === "bloquant" ? "Bloquant" : "À vérifier"}
    </span>
  );
}

// Étiquette discrète (« À compléter », « À valider ») : fond orange clair, texte foncé
export function Etiquette({ children }: { children: ReactNode }) {
  return (
    <span className="inline-block whitespace-nowrap rounded bg-orange-clair px-1.5 py-0.5 text-[11px] font-semibold text-orange">
      {children}
    </span>
  );
}
