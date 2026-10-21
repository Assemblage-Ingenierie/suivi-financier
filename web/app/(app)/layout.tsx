import Image from "next/image";
import Link from "next/link";
import { exigerAssocie } from "@/lib/auth";
import { exerciceChoisi, exercicesDisponibles } from "@/lib/exercice";
import { qualite } from "@/lib/donnees";
import { seDeconnecter } from "../actions-session";
import { Navigation } from "./navigation";
import { SelecteurExercice } from "./selecteur-exercice";

export default async function MiseEnPage({ children }: LayoutProps<"/">) {
  const utilisateur = await exigerAssocie();
  const { exercice, dateArrete } = await exerciceChoisi();
  const bloquants = (await qualite(exercice, dateArrete)).filter((q) => q.gravite === "bloquant").length;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex h-[var(--ai-header-height)] shrink-0 items-center gap-6 border-b border-gris bg-gris-clair px-6">
        <Link href="/" className="shrink-0">
          <Image src="/marque/logo-rouge.png" alt="Assemblage ingénierie" width={128} height={40} priority />
        </Link>
        <span className="hidden text-[22px] font-bold text-violet sm:block">Suivi financier</span>
        <div className="ml-auto flex items-center gap-5">
          <SelecteurExercice exercice={exercice} exercices={exercicesDisponibles()} />
          <span className="hidden text-[13px] text-noir70 lg:block">{utilisateur.nom}</span>
          <form action={seDeconnecter}>
            <button type="submit" className="text-[13px] text-noir70 underline hover:text-violet">
              Déconnexion
            </button>
          </form>
        </div>
      </header>
      <div className="flex flex-1 flex-col md:flex-row md:bg-violet">
        {/* Menu fixe pendant le défilement */}
        <aside className="shrink-0 bg-violet md:sticky md:top-0 md:flex md:h-screen md:w-[var(--ai-sidebar-width)] md:flex-col">
          <Navigation alertes={bloquants} />
          <Image src="/marque/sigle-rouge.png" alt="" width={28} height={40} className="mt-auto mb-6 ml-6 hidden opacity-60 md:block" />
        </aside>
        <main className="min-w-0 flex-1 bg-white p-4 pb-16 md:p-8">{children}</main>
      </div>
    </div>
  );
}
