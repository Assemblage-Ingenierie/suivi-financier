"use client";

import { useActionState } from "react";
import { Etiquette } from "@/components/ui";
import { ajouterHypothese, enregistrerEtalement, enregistrerParametre, type Retour } from "./actions";

function Message({ etat }: { etat: Retour }) {
  if (!etat) return null;
  return <span className={`text-[11px] font-semibold ${etat.ok ? "text-vert" : "text-rouge"}`}>{etat.message}</span>;
}

export type ParametreSaisi = {
  cle: string; libelle: string; valeur: string | null; unite: string; commentaire: string | null; compte_fec: string | null;
};

// Une ligne par paramètre : valeur (taux saisis en %) et commentaire, enregistrés ensemble.
export function LigneParametre({ p }: { p: ParametreSaisi }) {
  const [etat, action, enCours] = useActionState(enregistrerParametre, null);
  const valeur = p.valeur === null ? "" : p.unite === "taux" ? String(Math.round(Number(p.valeur) * 1e6) / 1e4) : String(Number(p.valeur));
  const aValider = p.valeur === null || /^à saisir|reprise par défaut/i.test(p.commentaire ?? "");
  return (
    <tr>
      <td>
        <div className="flex flex-wrap items-center gap-2">
          {p.libelle}
          {aValider && <Etiquette>{p.valeur === null ? "À saisir" : "À valider"}</Etiquette>}
        </div>
        {p.compte_fec && <div className="text-[11px] text-noir70" title={p.cle}>compte {p.compte_fec}</div>}
      </td>
      <td colSpan={2}>
        <form action={action} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="cle" value={p.cle} />
          <input type="hidden" name="unite" value={p.unite} />
          <input type="hidden" name="commentaire_initial" value={p.commentaire ?? ""} />
          <span className="flex items-center gap-1">
            <input
              name="valeur"
              defaultValue={valeur}
              inputMode="decimal"
              className="champ w-[110px] text-right"
              aria-label={`Valeur de ${p.libelle}`}
            />
            <span className="w-6 text-[12px] text-noir70">{p.unite === "eur" ? "€" : p.unite === "taux" ? "%" : ""}</span>
          </span>
          <input
            name="commentaire"
            defaultValue={p.commentaire ?? ""}
            className="champ min-w-[220px] flex-1"
            aria-label={`Commentaire de ${p.libelle}`}
          />
          <button type="submit" className="bouton-secondaire px-2 py-1 text-[12px]" disabled={enCours}>
            {enCours ? "…" : "Enregistrer"}
          </button>
          <Message etat={etat} />
        </form>
      </td>
    </tr>
  );
}

export function FormHypothese({ moisMin, moisMax }: { moisMin: string; moisMax: string }) {
  const [etat, action, enCours] = useActionState(ajouterHypothese, null);
  return (
    <form action={action} className="grid grid-cols-1 gap-2 bg-gris-clair p-3 text-[13px] sm:grid-cols-4">
      <label className="sm:col-span-2">
        Libellé
        <input name="libelle" required placeholder="ex. recrutement ingénieur structure" className="champ w-full" />
      </label>
      <label>
        Mois de début
        <input type="month" name="mois_debut" required min={moisMin} max={moisMax} className="champ w-full" />
      </label>
      <label>
        Mois de fin (facultatif)
        <input type="month" name="mois_fin" min={moisMin} max={moisMax} className="champ w-full" />
      </label>
      <label>
        Salaires bruts par mois (€)
        <input name="salaires_mensuels" inputMode="decimal" placeholder="0" className="champ w-full text-right" />
      </label>
      <label>
        Charges patronales par mois (€)
        <input name="charges_mensuelles" inputMode="decimal" placeholder="0" className="champ w-full text-right" />
      </label>
      <label>
        Montant ponctuel (€)
        <input name="montant_ponctuel" inputMode="decimal" placeholder="0" className="champ w-full text-right" />
      </label>
      <label>
        Compte du montant ponctuel
        <select name="compte_ponctuel" defaultValue="641300" className="champ w-full">
          <option value="641300">641300 · primes et gratifications</option>
          <option value="641100">641100 · salaires</option>
          <option value="645100">645100 · cotisations URSSAF</option>
        </select>
      </label>
      <label className="sm:col-span-3">
        Commentaire
        <input name="commentaire" className="champ w-full" />
      </label>
      <div className="flex items-end gap-2">
        <button type="submit" className="bouton" disabled={enCours}>{enCours ? "…" : "Ajouter"}</button>
        <Message etat={etat} />
      </div>
    </form>
  );
}

export function FormEtalement({ numero }: { numero?: string }) {
  const [etat, action, enCours] = useActionState(enregistrerEtalement, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2 text-[13px]">
      {numero ? (
        <input type="hidden" name="document_number" value={numero} />
      ) : (
        <input name="document_number" required placeholder="N° d'achat Evoliz" className="champ w-[150px]" />
      )}
      <label className="flex items-center gap-1">
        du <input type="date" name="date_debut" required className="champ" />
      </label>
      <label className="flex items-center gap-1">
        au <input type="date" name="date_fin" required className="champ" />
      </label>
      <button type="submit" className="bouton-secondaire px-2 py-1 text-[12px]" disabled={enCours}>
        {enCours ? "…" : "Étaler"}
      </button>
      <Message etat={etat} />
    </form>
  );
}
