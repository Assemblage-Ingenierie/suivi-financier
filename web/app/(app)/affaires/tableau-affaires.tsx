"use client";

import { startTransition, useActionState, useMemo, useState } from "react";
import type { Affaire } from "@/lib/donnees";
import { dateHeure, eur } from "@/lib/format";
import { Etiquette } from "@/components/ui";
import { SelecteurDate } from "@/components/selecteur-date";
import { enregistrerDateFin, enregistrerPrevision, type Retour } from "./actions";

// La date de fin appartient à l'affaire (Airtable) : toujours modifiable. La prévision est propre à
// l'exercice : modifiable seulement pour l'exercice en cours.
export function TableauAffaires({ affaires, previsionModifiable, dateArrete, etiquettes = true }: {
  affaires: Affaire[]; previsionModifiable: boolean; dateArrete: string; etiquettes?: boolean;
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
              <th className="nombre">Reste à facturer</th>
              <th>Date de fin estimée</th>
              <th>Prévu d&apos;ici le 30/06 (€ HT)</th>
              <th className="nombre">Projeté sur l&apos;exercice</th>
              <th>Pôle</th>
              <th>État</th>
              <th className="nombre">Marché PI</th>
              <th className="nombre">Facturé</th>
            </tr>
          </thead>
          <tbody>
            {visibles.map((a) => (
              <LigneAffaire key={a.record_id} affaire={a} previsionModifiable={previsionModifiable} dateArrete={dateArrete} etiquette={etiquettes} />
            ))}
            {visibles.length === 0 && (
              <tr>
                <td colSpan={9} className="text-center text-noir70">Aucune affaire.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function LigneAffaire({ affaire: a, previsionModifiable, dateArrete, etiquette }: {
  affaire: Affaire; previsionModifiable: boolean; dateArrete: string; etiquette: boolean;
}) {
  const aCompleter = Boolean(a.anomalie?.includes("non projetée")) && a.etat_interne !== "AO";
  const dateDepassee = a.date_fin_estimee !== null && a.date_fin_estimee <= dateArrete;
  return (
    <tr>
      <td className="min-w-[220px]">
        <div className="flex items-center gap-2">
          <span className="font-semibold">{a.clef}</span>
          {aCompleter && etiquette && <Etiquette>À compléter</Etiquette>}
        </div>
        <div className="text-[12px] text-noir70">{a.nom}</div>
        {a.anomalie && !aCompleter && <div className="mt-0.5 text-[12px] text-orange">{a.anomalie}</div>}
      </td>
      <td className="nombre font-semibold">{eur(a.reste_a_facturer)}</td>
      <td>
        <FormDateFin affaire={a} aRemplir={aCompleter} />
        {dateDepassee && <div className="mt-0.5 text-[11px] font-semibold text-orange">date dépassée</div>}
      </td>
      <td>
        {previsionModifiable ? <FormPrevision affaire={a} aRemplir={aCompleter} /> : eur(a.prevision_saisie)}
        {a.prevision_saisie !== null && (
          <div className="mt-1 text-[11px] text-noir70">
            saisi le {dateHeure(a.prevision_date)}
            {a.prevision_par && <> par {a.prevision_par.split("@")[0]}</>}
            {Number(a.prevision_restante) !== Number(a.prevision_saisie) && <> · restant après factures : {eur(a.prevision_restante)}</>}
          </div>
        )}
      </td>
      <td className="nombre">
        {eur(a.projete)}
        <div className="max-w-[150px] whitespace-normal text-[11px] font-normal text-noir70">{a.methode}</div>
      </td>
      <td>{a.pole ?? "–"}</td>
      <td className="whitespace-nowrap">{a.etat_interne ?? "–"}</td>
      <td className="nombre">{eur(a.marche_pi)}</td>
      <td className="nombre">{eur(a.honoraires_factures)}</td>
    </tr>
  );
}

function Message({ etat }: { etat: Retour }) {
  if (!etat) return null;
  return <div className={`mt-1 text-[11px] font-semibold ${etat.ok ? "text-vert" : "text-rouge"}`}>{etat.message}</div>;
}

// Date de fin : calendrier ; la date choisie est enregistrée aussitôt dans Airtable
function FormDateFin({ affaire, aRemplir }: { affaire: Affaire; aRemplir: boolean }) {
  const [etat, action, enCours] = useActionState(enregistrerDateFin, null);
  const [valeur, setValeur] = useState(affaire.date_fin_estimee);
  function choisir(iso: string) {
    setValeur(iso);
    const donnees = new FormData();
    donnees.set("record_id", affaire.record_id);
    donnees.set("date_fin", iso);
    startTransition(() => action(donnees));
  }
  return (
    <div>
      <SelecteurDate
        valeur={valeur}
        onChoisir={choisir}
        aRemplir={aRemplir}
        enCours={enCours}
        libelle={`Date de fin estimée de ${affaire.clef}`}
      />
      <Message etat={etat} />
    </div>
  );
}

function FormPrevision({ affaire, aRemplir }: { affaire: Affaire; aRemplir: boolean }) {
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
          className={`champ w-[110px] text-right ${aRemplir ? "champ-a-remplir" : ""}`}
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
