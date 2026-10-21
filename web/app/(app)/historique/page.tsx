import { exerciceChoisi } from "@/lib/exercice";
import { ligne, resultat, table } from "@/lib/donnees";
import { date, dateHeure, eur, keur, num, pct } from "@/lib/format";
import { EnTete } from "@/components/ui";

type Plaquette = {
  exercice: string; date_cloture: string; ca_ht: string | null; salaires: string | null; charges_sociales: string | null;
  achats_charges_externes: string | null; resultat_exploitation: string | null; impot_societes: string | null;
  interessement_provision: string | null; resultat_net: string | null;
};
// Contenu d'un instantané (fin_creer_snapshot) : compte de résultat, trésorerie et carnet à la date
type Instantane = {
  id: number; exercice: string; date_instantane: string; cree_le: string;
  resultat: { resultat?: { ordre: number; total: number }[]; tresorerie?: { ordre: number; montant: number }[] };
};

export default async function Historique() {
  const { exercice, dateArrete, enCours } = await exerciceChoisi();
  const [plaquettes, instantanes, courant] = await Promise.all([
    table<Plaquette>("fin_historique", "*", (q) => q.order("exercice")),
    table<Instantane>("fin_snapshots", "id, exercice, date_instantane, cree_le, resultat", (q) =>
      q.eq("exercice", exercice).order("date_instantane"),
    ),
    resultat(exercice, dateArrete),
  ]);

  // Ligne de l'exercice affiché : prévision, à comparer aux plaquettes
  const prevision = enCours && !plaquettes.some((p) => p.exercice === exercice);
  const lignes = [
    ...plaquettes.map((p) => ({ ...p, prevision: false })),
    ...(prevision
      ? [{
          exercice, date_cloture: "", prevision: true,
          ca_ht: ligne(courant, 10)?.total ?? null, salaires: ligne(courant, 50)?.total ?? null,
          charges_sociales: ligne(courant, 60)?.total ?? null, achats_charges_externes: ligne(courant, 30)?.total ?? null,
          resultat_exploitation: ligne(courant, 80)?.total ?? null, impot_societes: ligne(courant, 120)?.total ?? null,
          interessement_provision: ligne(courant, 201)?.total ?? null, resultat_net: ligne(courant, 130)?.total ?? null,
        }]
      : []),
  ];
  const marge = (l: (typeof lignes)[number]) =>
    num(l.ca_ht) ? pct(((num(l.resultat_net) ?? 0) / (num(l.ca_ht) ?? 1)) * 100) : "–";

  return (
    <div className="mx-auto max-w-[1100px]">
      <EnTete titre="Historique" exercice={exercice} dateArrete={dateArrete} clos={!enCours} />

      <h2>Exercices clos (plaquettes)</h2>
      <div className="defilement">
        <table className="tableau">
          <thead>
            <tr>
              <th>Exercice</th>
              <th className="nombre">Chiffre d&apos;affaires</th>
              <th className="nombre">Achats et ch. externes</th>
              <th className="nombre">Salaires</th>
              <th className="nombre">Charges sociales</th>
              <th className="nombre">Résultat d&apos;exploitation</th>
              <th className="nombre">IS</th>
              <th className="nombre">Intéressement</th>
              <th className="nombre">Résultat net</th>
              <th className="nombre">Marge nette</th>
            </tr>
          </thead>
          <tbody>
            {lignes.map((l) => (
              <tr key={l.exercice} className={l.prevision ? "total" : ""}>
                <td className="whitespace-nowrap">
                  {l.exercice}
                  {l.prevision && <div className="text-[11px] font-normal">prévision au {date(dateArrete)}</div>}
                </td>
                <td className="nombre">{keur(l.ca_ht)}</td>
                <td className="nombre">{keur(l.achats_charges_externes)}</td>
                <td className="nombre">{keur(l.salaires)}</td>
                <td className="nombre">{keur(l.charges_sociales)}</td>
                <td className="nombre">{keur(l.resultat_exploitation)}</td>
                <td className="nombre">{keur(l.impot_societes)}</td>
                <td className="nombre">{keur(l.interessement_provision)}</td>
                <td className="nombre">{keur(l.resultat_net)}</td>
                <td className="nombre">{marge(l)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="legende mt-2">« – » : donnée absente de la plaquette de l&apos;exercice.</p>

      <h2>Évolution de la prévision {exercice}</h2>
      {instantanes.length === 0 ? (
        <p className="encadre-info">
          Aucun instantané enregistré pour cet exercice. Un instantané de la prévision sera enregistré chaque mois (mise en place à
          la phase suivante), pour suivre son évolution.
        </p>
      ) : (
        <div className="defilement">
          <table className="tableau">
            <thead>
              <tr>
                <th>Date</th>
                <th className="nombre">Chiffre d&apos;affaires</th>
                <th className="nombre">Résultat net</th>
                <th className="nombre">Intéressement</th>
                <th className="nombre">Trésorerie au 30/06</th>
                <th>Enregistré le</th>
              </tr>
            </thead>
            <tbody>
              {instantanes.map((s) => {
                const v = (ordre: number) => s.resultat.resultat?.find((r) => r.ordre === ordre)?.total ?? null;
                const tresoFin = s.resultat.tresorerie?.find((t) => t.ordre === 100)?.montant ?? null;
                return (
                  <tr key={s.id}>
                    <td>{date(s.date_instantane)}</td>
                    <td className="nombre">{eur(v(10))}</td>
                    <td className="nombre">{eur(v(130))}</td>
                    <td className="nombre">{eur(v(201))}</td>
                    <td className="nombre">{eur(tresoFin)}</td>
                    <td>{dateHeure(s.cree_le)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
