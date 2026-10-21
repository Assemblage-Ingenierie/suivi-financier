import { exerciceChoisi } from "@/lib/exercice";
import { carnet, dso, pointMort, tresorerie } from "@/lib/donnees";
import { eur, jours, keur, num, pct } from "@/lib/format";
import { EnTete, Tuile } from "@/components/ui";

export default async function Indicateurs() {
  const { exercice, dateArrete, enCours } = await exerciceChoisi();
  const [treso, pm, carnetLignes, delais] = await Promise.all([
    tresorerie(exercice, dateArrete),
    pointMort(exercice, dateArrete),
    carnet(exercice, dateArrete),
    dso(dateArrete),
  ]);

  const dsoGlobal = delais.find((d) => d.niveau === "global");
  const dsoZones = delais.filter((d) => d.niveau === "zone");
  const dsoClients = delais.filter((d) => d.niveau === "client").sort((a, b) => (num(b.montant_encaisse) ?? 0) - (num(a.montant_encaisse) ?? 0));
  const totalCarnet = (champ: "reste_a_facturer" | "projete_exercice" | "au_dela" | "non_projete") =>
    carnetLignes.reduce((s, c) => s + (num(c[champ]) ?? 0), 0);

  return (
    <div className="mx-auto max-w-[1100px]">
      <EnTete titre="Indicateurs" exercice={exercice} dateArrete={dateArrete} clos={!enCours} />

      <h2>Trésorerie prévisionnelle</h2>
      <div className="defilement">
        <table className="tableau">
          <thead>
            <tr>
              <th>Composante</th>
              <th className="nombre">Montant</th>
              <th>Commentaire</th>
            </tr>
          </thead>
          <tbody>
            {treso.map((t) => (
              <tr key={t.ordre} className={t.ordre === 100 ? "total" : ""}>
                <td>{t.composante}</td>
                <td className="nombre">{eur(t.montant)}</td>
                <td className="text-[12px] text-noir70">{t.commentaire?.replace(/[;\s]+$/, "")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Point mort</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Tuile libelle="Point mort (chiffre d'affaires)" valeur={keur(pm?.point_mort)} />
        <Tuile libelle="Chiffre d'affaires prévisionnel" valeur={keur(pm?.chiffre_affaires)} precision={<>couverture {pct(pm?.couverture_pct, 0)}</>} />
        <Tuile libelle="Marge de sécurité" valeur={keur(pm?.marge_securite)} />
      </div>
      <p className="legende mt-2">
        Charges fixes {eur(pm?.charges_fixes)} ; charges variables {eur(pm?.charges_variables)} (taux de marge sur coût variable{" "}
        {pct((num(pm?.taux_marge_cout_variable) ?? 0) * 100)}). Le point mort est le chiffre d&apos;affaires qui couvre exactement les charges.
      </p>

      <h2>Carnet de commandes</h2>
      <div className="defilement">
        <table className="tableau">
          <thead>
            <tr>
              <th>Pôle</th>
              <th>Zone</th>
              <th className="nombre">Affaires</th>
              <th className="nombre">Reste à facturer</th>
              <th className="nombre">Projeté sur l&apos;exercice</th>
              <th className="nombre">Au-delà du 30/06</th>
              <th className="nombre">Non projeté</th>
            </tr>
          </thead>
          <tbody>
            {carnetLignes.map((c) => (
              <tr key={`${c.pole}-${c.zone}`}>
                <td>{c.pole ?? "Non renseigné"}</td>
                <td>{c.zone}</td>
                <td className="nombre">{c.nb_affaires}</td>
                <td className="nombre">{eur(c.reste_a_facturer)}</td>
                <td className="nombre">{eur(c.projete_exercice)}</td>
                <td className="nombre">{eur(c.au_dela)}</td>
                <td className="nombre">{eur(c.non_projete)}</td>
              </tr>
            ))}
            <tr className="total">
              <td colSpan={2}>Total</td>
              <td className="nombre">{carnetLignes.reduce((s, c) => s + Number(c.nb_affaires), 0)}</td>
              <td className="nombre">{eur(totalCarnet("reste_a_facturer"))}</td>
              <td className="nombre">{eur(totalCarnet("projete_exercice"))}</td>
              <td className="nombre">{eur(totalCarnet("au_dela"))}</td>
              <td className="nombre">{eur(totalCarnet("non_projete"))}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2>Délai de paiement clients (DSO)</h2>
      <p className="legende mb-2">Délai moyen entre la facture et son encaissement, pondéré par les montants, sur les 12 derniers mois.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Tuile libelle="Tous clients" valeur={jours(dsoGlobal?.dso_jours)} precision={<>{dsoGlobal?.nb_factures ?? 0} factures encaissées</>} />
        {dsoZones.map((z) => (
          <Tuile key={z.libelle} libelle={z.libelle} valeur={jours(z.dso_jours)} precision={<>{z.nb_factures} factures</>} />
        ))}
      </div>
      <h3>Par client</h3>
      <div className="defilement">
        <table className="tableau">
          <thead>
            <tr>
              <th>Client</th>
              <th className="nombre">Factures</th>
              <th className="nombre">Montant encaissé</th>
              <th className="nombre">Délai moyen</th>
            </tr>
          </thead>
          <tbody>
            {dsoClients.map((c) => (
              <tr key={c.libelle}>
                <td>{c.libelle}</td>
                <td className="nombre">{c.nb_factures}</td>
                <td className="nombre">{eur(c.montant_encaisse)}</td>
                <td className="nombre">{jours(c.dso_jours)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
