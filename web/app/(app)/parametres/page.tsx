import { bornes, exerciceChoisi } from "@/lib/exercice";
import { qualite, table } from "@/lib/donnees";
import { date, eur } from "@/lib/format";
import { EnTete } from "@/components/ui";
import { FormEtalement, FormHypothese, LigneParametre, type ParametreSaisi } from "./formulaires";
import { supprimerEtalement, supprimerHypothese } from "./actions";

type Hypothese = {
  id: number; libelle: string; mois_debut: string; mois_fin: string | null; salaires_mensuels: string;
  charges_mensuelles: string; montant_ponctuel: string; compte_ponctuel: string; commentaire: string | null;
};
type Etalement = { buyid: number; date_debut: string; date_fin: string; commentaire: string | null };
type Achat = { buyid: number; document_number: string; fournisseur_nom: string | null; libelle: string | null; total_ht: string };

// Regroupement des paramètres pour l'affichage
const SECTIONS: { titre: string; cles: (cle: string) => boolean }[] = [
  { titre: "Clôture de l'exercice", cles: (c) => /^(dotations|provision_conges|charges_sociales_conges|regularisation|produits_financiers|impots_taxes|autres_charges|ajustement|abondement)/.test(c) },
  { titre: "Intéressement", cles: (c) => /interessement|pass$|nb_beneficiaires/.test(c) },
  { titre: "Impôt sur les sociétés", cles: (c) => c.startsWith("is_") },
  { titre: "Trésorerie", cles: (c) => /solde_epargne|is_decaissements/.test(c) },
  { titre: "Projection et indicateurs", cles: () => true },
];

export default async function Parametres() {
  const { exercice, dateArrete, enCours } = await exerciceChoisi();
  const { debut, fin } = bornes(exercice);
  const [params, hypotheses, etalements, alertes] = await Promise.all([
    table<ParametreSaisi>("fin_parametres", "cle, libelle, valeur, unite, commentaire, compte_fec", (q) => q.eq("exercice", exercice).order("cle")),
    table<Hypothese>("fin_hypotheses_rh", "*", (q) => q.eq("exercice", exercice).order("mois_debut")),
    table<Etalement>("fin_etalements", "buyid, date_debut, date_fin, commentaire", (q) => q.order("date_debut", { ascending: false })),
    qualite(exercice, dateArrete),
  ]);
  const achats = etalements.length
    ? await table<Achat>("fin_raw_evoliz_achats", "buyid, document_number, fournisseur_nom, libelle, total_ht", (q) =>
        q.in("buyid", etalements.map((e) => e.buyid)),
      )
    : [];
  const aEtaler = alertes.filter((a) => a.categorie === "Charges à étaler");

  const restants = new Set(params.map((p) => p.cle));
  const sections = SECTIONS.map((s) => {
    const liste = params.filter((p) => restants.has(p.cle) && s.cles(p.cle));
    liste.forEach((p) => restants.delete(p.cle));
    return { ...s, liste };
  }).filter((s) => s.liste.length);

  return (
    <div className="mx-auto max-w-[1100px]">
      <EnTete titre="Paramètres" exercice={exercice} dateArrete={dateArrete} clos={!enCours}>
        <p className="encadre-info mt-4 text-[13px]">
          Ces valeurs complètent ce que les sources ne connaissent pas (écritures de clôture, accord d&apos;intéressement…). Les
          valeurs marquées « À saisir » ou « À valider » sont manquantes ou reprises de l&apos;exercice précédent :{" "}
          <strong>enregistrer vaut validation</strong>. Les taux se saisissent en pourcentage.
        </p>
      </EnTete>

      {sections.map((s) => (
        <section key={s.titre}>
          <h2>{s.titre}</h2>
          <div className="defilement">
            <table className="tableau">
              <thead>
                <tr>
                  <th className="w-[34%]">Paramètre</th>
                  <th>Valeur</th>
                  <th>Commentaire</th>
                </tr>
              </thead>
              <tbody>
                {s.liste.map((p) => (
                  <LigneParametre key={`${exercice}-${p.cle}-${p.valeur}-${p.commentaire}`} p={p} />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      <h2>Hypothèses RH</h2>
      <p className="legende mb-2">
        Recrutements, départs, augmentations ou primes à venir, ajoutés à la projection de la paie pour les mois restants
        (mois de paie non encore clôturés dans Payfit).
      </p>
      {hypotheses.length > 0 && (
        <div className="defilement mb-3">
          <table className="tableau">
            <thead>
              <tr>
                <th>Hypothèse</th>
                <th>Période</th>
                <th className="nombre">Salaires / mois</th>
                <th className="nombre">Charges / mois</th>
                <th className="nombre">Ponctuel</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {hypotheses.map((h) => (
                <tr key={h.id}>
                  <td>
                    {h.libelle}
                    {h.commentaire && <div className="legende">{h.commentaire}</div>}
                  </td>
                  <td className="whitespace-nowrap">
                    {date(h.mois_debut).slice(3)} → {h.mois_fin ? date(h.mois_fin).slice(3) : "fin d'exercice"}
                  </td>
                  <td className="nombre">{eur(h.salaires_mensuels)}</td>
                  <td className="nombre">{eur(h.charges_mensuelles)}</td>
                  <td className="nombre">
                    {eur(h.montant_ponctuel)}
                    {Number(h.montant_ponctuel) !== 0 && <div className="text-[11px] text-noir70">compte {h.compte_ponctuel}</div>}
                  </td>
                  <td>
                    <form action={supprimerHypothese}>
                      <input type="hidden" name="id" value={h.id} />
                      <button type="submit" className="text-[12px] text-noir70 underline hover:text-rouge">Supprimer</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <FormHypothese moisMin={debut.slice(0, 7)} moisMax={fin.slice(0, 7)} />

      <h2>Étalement des charges</h2>
      <p className="legende mb-2">
        Une facture qui couvre une période (prime d&apos;assurance, abonnement annuel) est répartie au prorata des jours. La période
        peut être saisie dans Evoliz ou ici ; elle est prise en compte au prochain recalcul (5 minutes au plus).
      </p>
      {aEtaler.length > 0 && (
        <>
          <h3>Achats signalés sans période</h3>
          <div className="defilement mb-3">
            <table className="tableau">
              <thead>
                <tr>
                  <th>Achat</th>
                  <th>Fournisseur</th>
                  <th className="nombre">Montant HT</th>
                  <th>Période couverte</th>
                </tr>
              </thead>
              <tbody>
                {aEtaler.map((a) => (
                  <tr key={a.reference}>
                    <td>{a.reference}</td>
                    <td>{a.libelle}</td>
                    <td className="nombre">{eur(a.montant)}</td>
                    <td>{a.reference && <FormEtalement numero={a.reference} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {etalements.length > 0 && (
        <>
          <h3>Périodes saisies</h3>
          <div className="defilement mb-3">
            <table className="tableau">
              <thead>
                <tr>
                  <th>Achat</th>
                  <th>Fournisseur</th>
                  <th className="nombre">Montant HT</th>
                  <th>Période</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {etalements.map((e) => {
                  const achat = achats.find((x) => x.buyid === e.buyid);
                  return (
                    <tr key={e.buyid}>
                      <td>{achat?.document_number ?? e.buyid}</td>
                      <td>{achat?.fournisseur_nom ?? "–"}</td>
                      <td className="nombre">{eur(achat?.total_ht)}</td>
                      <td className="whitespace-nowrap">{date(e.date_debut)} → {date(e.date_fin)}</td>
                      <td>
                        <form action={supprimerEtalement}>
                          <input type="hidden" name="buyid" value={e.buyid} />
                          <button type="submit" className="text-[12px] text-noir70 underline hover:text-rouge">Supprimer</button>
                        </form>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      <h3>Autre achat</h3>
      <FormEtalement />
    </div>
  );
}
