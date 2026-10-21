"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LIENS = [
  { href: "/", libelle: "Tableau de bord" },
  { href: "/affaires", libelle: "Affaires" },
  { href: "/resultat", libelle: "Compte de résultat" },
  { href: "/indicateurs", libelle: "Indicateurs" },
  { href: "/marges", libelle: "Marges par affaire" },
  { href: "/parametres", libelle: "Paramètres" },
  { href: "/qualite", libelle: "Qualité des données" },
  { href: "/historique", libelle: "Historique" },
];

export function Navigation({ alertes }: { alertes: number }) {
  const chemin = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto py-2 md:flex-col md:gap-0 md:py-4">
      {LIENS.map((l) => {
        const actif = l.href === "/" ? chemin === "/" : chemin.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={actif ? "page" : undefined}
            className={`flex items-center justify-between whitespace-nowrap border-l-[3px] px-5 py-2.5 text-[14px] md:py-3 ${
              actif
                ? "border-rouge bg-white/10 font-semibold text-white"
                : "border-transparent text-white/85 hover:bg-white/5 hover:text-white"
            }`}
          >
            {l.libelle}
            {l.href === "/qualite" && alertes > 0 && (
              <span className="ml-2 rounded-full bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold text-white" title="points bloquants">
                {alertes}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
