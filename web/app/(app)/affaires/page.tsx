import Link from "next/link";
import { aujourdhui, bornes, exerciceChoisi, exerciceDe } from "@/lib/exercice";
import { affaires } from "@/lib/donnees";
import { date, keur, num } from "@/lib/format";
import { EnTete } from "@/components/ui";
import { choisirExercice } from "../../actions-session";
import { TableauAffaires } from "./tableau-affaires";

const ACTIVES = ["Etude", "Chantier", "En Cours", "Livré"];
const VUES = {
  "a-completer": "À compléter",
  actives: "Affaires actives",
  toutes: "Toutes les affaires",
} as const;
type Vue = keyof typeof VUES;

export default async function Affaires({ searchParams }: PageProps<"/affaires">) {
  const { exercice, dateArrete, enCours } = await exerciceChoisi();
  const { vue: vueDemandee } = await searchParams;
  const exerciceCourant = exerciceDe(aujourdhui());
  const vue: Vue = typeof vueDemandee === "string" && vueDemandee in VUES ? (vueDemandee as Vue) : "a-completer";

  const toutes = (await affaires(exercice, dateArrete)).sort(
    (a, b) => (num(b.reste_a_facturer) ?? 0) - (num(a.reste_a_facturer) ?? 0),
  );
  const aCompleter = toutes.filter((a) => a.anomalie?.includes("non projetée") && a.etat_interne !== "AO");
  const actives = toutes.filter(
    (a) => ACTIVES.includes(a.etat_interne ?? "") && ((num(a.reste_a_facturer) ?? 0) > 0 || (num(a.honoraires_factures_exercice) ?? 0) !== 0),
  );
  const lignes = vue === "a-completer" ? aCompleter : vue === "actives" ? actives : toutes;
  const effectifs = { "a-completer": aCompleter.length, actives: actives.length, toutes: toutes.length };
  const somme = (liste: typeof toutes, champ: "reste_a_facturer" | "projete") =>
    liste.reduce((s, a) => s + (num(a[champ]) ?? 0), 0);

  return (
    <div className="mx-auto max-w-[1280px]">
      <EnTete titre="Affaires" exercice={exercice} dateArrete={dateArrete} clos={!enCours}>
        <div className="encadre-info mt-4 text-[13px]">
          <p>
            Le chiffre d&apos;affaires restant de chaque affaire est projeté jusqu&apos;au {date(bornes(exercice).fin)} :
          </p>
          <ul className="ml-5 list-disc">
            <li>
              <strong>si un « reste à facturer prévu » est saisi</strong>, c&apos;est ce montant qui est retenu ; chaque facture émise
              ensuite vient automatiquement en déduction ;
            </li>
            <li>
              <strong>sinon</strong>, le reste à facturer (Marché PI moins le facturé) est réparti au prorata du temps jusqu&apos;à la
              <strong> date de fin estimée</strong> (enregistrée dans Airtable) ;
            </li>
            <li>sans l&apos;un ni l&apos;autre, l&apos;affaire n&apos;est <strong>pas projetée</strong> : c&apos;est la liste « À compléter ».</li>
          </ul>
        </div>
      </EnTete>

      {!enCours && (
        <div className="encadre-alerte mb-4 flex flex-wrap items-center gap-x-6 gap-y-2">
          <div className="min-w-[260px] flex-1">
            <div className="font-semibold text-violet">Vous consultez l&apos;exercice clos {exercice}</div>
            <div className="text-[13px] text-noir70">
              Les dates de fin restent modifiables. Les prévisions de facturation se saisissent sur l&apos;exercice en cours.
            </div>
          </div>
          <form action={choisirExercice}>
            <input type="hidden" name="exercice" value={exerciceCourant} />
            <button type="submit" className="bouton">Passer à l&apos;exercice {exerciceCourant}</button>
          </form>
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-2">
        {(Object.keys(VUES) as Vue[]).map((v) => (
          <Link
            key={v}
            href={`/affaires?vue=${v}`}
            className={`rounded px-3 py-1.5 text-[13px] ${v === vue ? "bg-violet font-semibold text-white" : "bg-gris-clair"}`}
          >
            {VUES[v]} ({effectifs[v]})
          </Link>
        ))}
      </div>

      <p className="mb-3 text-[13px] text-noir70">
        {lignes.length} affaire(s) · reste à facturer {keur(somme(lignes, "reste_a_facturer"))} · projeté sur l&apos;exercice{" "}
        {keur(somme(lignes, "projete"))}
      </p>

      <TableauAffaires affaires={lignes} previsionModifiable={enCours} dateArrete={dateArrete} etiquettes={vue !== "a-completer"} />
    </div>
  );
}
