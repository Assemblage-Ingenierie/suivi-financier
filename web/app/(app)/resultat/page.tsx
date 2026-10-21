import { exerciceChoisi } from "@/lib/exercice";
import { resultat, resultatDetail, type LigneDetail } from "@/lib/donnees";
import { eur, num } from "@/lib/format";
import { EnTete } from "@/components/ui";
import { libelleAgregat, ordreAgregat } from "@/lib/libelles";
import { TableauResultat } from "../tableau-resultat";

export default async function CompteDeResultat() {
  const { exercice, dateArrete } = await exerciceChoisi();
  const [lignes, detail] = await Promise.all([resultat(exercice, dateArrete), resultatDetail(exercice, dateArrete)]);

  const groupes = new Map<string, LigneDetail[]>();
  for (const d of detail) groupes.set(d.agregat, [...(groupes.get(d.agregat) ?? []), d]);
  const total = (l: LigneDetail) => (num(l.realise) ?? 0) + (num(l.projete) ?? 0) + (num(l.parametre) ?? 0);
  const somme = (liste: LigneDetail[], f: (l: LigneDetail) => number) => liste.reduce((s, l) => s + f(l), 0);

  return (
    <div className="mx-auto max-w-[960px]">
      <EnTete titre="Compte de résultat" exercice={exercice} dateArrete={dateArrete} />
      <TableauResultat lignes={lignes} />

      <h2>Détail par compte</h2>
      <p className="legende mb-2">
        Hors intéressement et IS, calculés globalement. La méthode indique comment chaque compte est projeté jusqu&apos;au 30 juin.
      </p>
      <div className="defilement">
        <table className="tableau">
          <thead>
            <tr>
              <th>Compte</th>
              <th>Libellé</th>
              <th className="nombre">Réalisé</th>
              <th className="nombre">Projeté</th>
              <th className="nombre">Paramètre</th>
              <th className="nombre">Total</th>
              <th>Méthode de projection</th>
            </tr>
          </thead>
          {[...groupes.entries()].sort(([a], [b]) => ordreAgregat(a, b)).map(([agregat, comptes]) => (
            <tbody key={agregat}>
              <tr className="sous-total">
                <td colSpan={2} className="bg-rouge-clair">{libelleAgregat(agregat)}</td>
                <td className="nombre bg-rouge-clair">{eur(somme(comptes, (l) => num(l.realise) ?? 0))}</td>
                <td className="nombre bg-rouge-clair">{eur(somme(comptes, (l) => num(l.projete) ?? 0))}</td>
                <td className="nombre bg-rouge-clair">{eur(somme(comptes, (l) => num(l.parametre) ?? 0))}</td>
                <td className="nombre bg-rouge-clair">{eur(somme(comptes, total))}</td>
                <td className="bg-rouge-clair" />
              </tr>
              {comptes.map((c) => (
                <tr key={c.compte}>
                  <td>{c.compte}</td>
                  <td>{c.libelle}</td>
                  <td className="nombre">{eur(c.realise)}</td>
                  <td className="nombre">{eur(c.projete)}</td>
                  <td className="nombre">{eur(c.parametre)}</td>
                  <td className="nombre">{eur(total(c))}</td>
                  <td className="text-[12px] text-noir70">{c.methode}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
}
