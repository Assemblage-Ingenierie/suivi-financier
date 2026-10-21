"use client";

import { useActionState, useMemo, useState } from "react";
import type { Affaire } from "@/lib/donnees";
import { date, dateHeure, eur } from "@/lib/format";
import { enregistrerDateFin, enregistrerPrevision, type Retour } from "./actions";

export function TableauAffaires({ affaires, modifiable, dateArrete }: {
  affaires: Affaire[]; modifiable: boolean; dateArrete: string;
}) {
  const [recherche, setRecherche] = useState("");
  const visibles = useMemo(() => {
    const r = recherche.trim().toLowerCase();
    if (!r) return affaires;
    return affaires.filter((a) => `${a.clef ?? ""} ${a.nom ?? ""} ${a.pole ?? ""}`.toLowerCase().includes(r));
  }, [affaires, recherche]);

  return (
    <>
      <input
        type="search"
        placeholder="Rechercher une affaire (clef, nom, pôle)…"
        value={recherche}
        onChange={(e) => setRecherche(e.target.value)}
        className="champ mb-3 w-full max-w-md"
      />
      <div className="defilement">
        <table className="tableau">
          <thead>
            <tr>
              <th>Affaire</th>
              <th>Pôle</th>
              <th>État</th>
              <th className="nombre">Marché PI</th>
              <th className="nombre">Facturé</th>
              <th className="nombre">Reste à facturer</th>
              <th>Date de fin estimée</th>
              <th>Reste à facturer prévu au 30/06</th>
              <th className="nombre">Projeté exercice</th>
              <th>Point d&apos;attention</th>
            </tr>
          </thead>
          <tbody>
            {visibles.map((a) => (
              <LigneAffaire key={a.record_id} affaire={a} modifiable={modifiable} dateArrete={dateArrete} />
            ))}
            {visibles.length === 0 && (
              <tr>
                <td colSpan={10} className="text-center text-noir70">Aucune affaire.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function LigneAffaire({ affaire: a, modifiable, dateArrete }: { affaire: Affaire; modifiable: boolean; dateArrete: string }) {
  const aCompleter = Boolean(a.anomalie?.includes("non projetée")) && a.etat_interne !== "AO";
  const dateDepassee = a.date_fin_estimee !== null && a.date_fin_estimee <= dateArrete;
  return (
    <tr>
      <td className="min-w-[200px]">
        <div className="font-semibold">{a.clef}</div>
        <div className="text-[12px] text-noir70">{a.nom}</div>
      </td>
      <td>{a.pole ?? "–"}</td>
      <td className="whitespace-nowrap">{a.etat_interne ?? "–"}</td>
      <td className="nombre">{eur(a.marche_pi)}</td>
      <td className="nombre">{eur(a.honoraires_factures)}</td>
      <td className="nombre font-semibold">{eur(a.reste_a_facturer)}</td>
      <td className={aCompleter && a.prevision_saisie === null ? "bg-rouge-clair" : ""}>
        {modifiable ? (
          <FormDateFin affaire={a} />
        ) : (
          date(a.date_fin_estimee)
        )}
        {dateDepassee && <div className="text-[11px] font-semibold text-rouge">dépassée</div>}
      </td>
      <td className={aCompleter ? "bg-rouge-clair" : ""}>
        {modifiable ? <FormPrevision affaire={a} /> : eur(a.prevision_saisie)}
        {a.prevision_saisie !== null && (
          <div className="mt-1 text-[11px] text-noir70">
            saisi {eur(a.prevision_saisie)} le {dateHeure(a.prevision_date)}
            {a.prevision_par && <> par {a.prevision_par.split("@")[0]}</>}
            {Number(a.prevision_restante) !== Number(a.prevision_saisie) && <> · restant après factures : {eur(a.prevision_restante)}</>}
          </div>
        )}
      </td>
      <td className="nombre">{eur(a.projete)}</td>
      <td className="min-w-[180px] text-[12px]">
        <div className="text-noir70">{a.methode}</div>
        {a.anomalie && <div className={aCompleter ? "font-semibold text-rouge" : ""}>{a.anomalie}</div>}
      </td>
    </tr>
  );
}

function Message({ etat }: { etat: Retour }) {
  if (!etat) return null;
  return <div className={`mt-1 text-[11px] ${etat.ok ? "text-vert" : "font-semibold text-rouge"}`}>{etat.message}</div>;
}

function FormDateFin({ affaire }: { affaire: Affaire }) {
  const [etat, action, enCours] = useActionState(enregistrerDateFin, null);
  return (
    <form action={action} className="flex items-center gap-1">
      <input type="hidden" name="record_id" value={affaire.record_id} />
      <input
        type="date"
        name="date_fin"
        required
        defaultValue={affaire.date_fin_estimee ?? ""}
        className="champ w-[135px]"
        aria-label={`Date de fin estimée de ${affaire.clef}`}
      />
      <button type="submit" className="bouton-secondaire px-2 py-1 text-[12px]" disabled={enCours}>
        {enCours ? "…" : "OK"}
      </button>
      <Message etat={etat} />
    </form>
  );
}

function FormPrevision({ affaire }: { affaire: Affaire }) {
  const [etat, action, enCours] = useActionState(enregistrerPrevision, null);
  return (
    <form action={action}>
      <input type="hidden" name="record_id" value={affaire.record_id} />
      <div className="flex items-center gap-1">
        <input
          type="text"
          inputMode="decimal"
          name="montant"
          placeholder="€ HT"
          defaultValue={affaire.prevision_saisie ?? ""}
          className="champ w-[110px] text-right"
          aria-label={`Reste à facturer prévu au 30 juin pour ${affaire.clef}`}
        />
        <button type="submit" className="bouton-secondaire px-2 py-1 text-[12px]" disabled={enCours}>
          {enCours ? "…" : "OK"}
        </button>
      </div>
      <Message etat={etat} />
    </form>
  );
}
