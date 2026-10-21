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
            className={`whitespace-nowrap border-l-[3px] px-5 py-2.5 text-[14px] text-white hover:bg-white/10 md:py-3 ${
              actif ? "border-rouge bg-white/10 font-semibold" : "border-transparent"
            }`}
          >
            {l.libelle}
            {l.href === "/qualite" && alertes > 0 && (
              <span className="ml-2 rounded-full bg-rouge px-1.5 py-0.5 text-[11px] font-semibold">{alertes}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
