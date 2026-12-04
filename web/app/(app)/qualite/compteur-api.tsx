import { table } from "@/lib/donnees";
import { aujourdhui } from "@/lib/exercice";

type Comptage = { jour: string; plateforme: string; origine: string; nb_appels: number };

const PLATEFORMES: { cle: string; nom: string; usage: string }[] = [
  { cle: "evoliz", nom: "Evoliz", usage: "synchronisation nocturne (factures, achats, banque, paiements)" },
  { cle: "payfit", nom: "Payfit", usage: "synchronisation nocturne (journal de paie)" },
  { cle: "airtable", nom: "Airtable", usage: "synchronisation nocturne, contrôle du jeton, dates de fin saisies" },
  { cle: "gmail", nom: "Gmail", usage: "e-mails d'alerte (seulement en cas d'anomalie)" },
];

const nombre = (n: number) => Math.round(n).toLocaleString("fr-FR");

// Appels aux API externes : du jour, des 7 derniers jours, du mois en cours et projection à fin de mois
export async function CompteurApi() {
  const jour = aujourdhui();
  const debutMois = `${jour.slice(0, 7)}-01`;
  const il7Jours = new Date(Date.parse(jour) - 6 * 86_400_000).toISOString().slice(0, 10);
  const depuis = il7Jours < debutMois ? il7Jours : debutMois;
  const lignes = await table<Comptage>("fin_compteur_api", "jour, plateforme, origine, nb_appels", (q) => q.gte("jour", depuis));

  const [a, m] = jour.split("-").map(Number);
  const joursMois = new Date(a, m, 0).getDate();
  const joursEcoules = Number(jour.slice(8, 10));
  const somme = (cle: string, filtre: (l: Comptage) => boolean) =>
    lignes.filter((l) => l.plateforme === cle && filtre(l)).reduce((s, l) => s + l.nb_appels, 0);

  return (
    <>
      <h2>Appels aux API externes</h2>
      <p className="legende mb-2">
        Chaque requête envoyée est comptée, reprises comprises. La projection prolonge le rythme du mois en cours jusqu&apos;à sa
        fin ; à comparer au quota de chaque forfait.
      </p>
      <div className="defilement">
        <table className="tableau">
          <thead>
            <tr>
              <th>Plateforme</th>
              <th className="nombre">Aujourd&apos;hui</th>
              <th className="nombre">7 derniers jours</th>
              <th className="nombre">Mois en cours</th>
              <th className="nombre">Projection fin de mois</th>
              <th>Utilisation</th>
            </tr>
          </thead>
          <tbody>
            {PLATEFORMES.map((p) => {
              const mois = somme(p.cle, (l) => l.jour >= debutMois);
              return (
                <tr key={p.cle}>
                  <td className="font-semibold">{p.nom}</td>
                  <td className="nombre">{nombre(somme(p.cle, (l) => l.jour === jour))}</td>
                  <td className="nombre">{nombre(somme(p.cle, (l) => l.jour >= il7Jours))}</td>
                  <td className="nombre">{nombre(mois)}</td>
                  <td className="nombre font-semibold">{nombre((mois / joursEcoules) * joursMois)}</td>
                  <td className="text-[12px] text-noir70">{p.usage}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {lignes.length === 0 && <p className="legende mt-2">Compteur actif depuis le 04/12/2026 : premiers chiffres après la synchronisation de la nuit.</p>}
    </>
  );
}
