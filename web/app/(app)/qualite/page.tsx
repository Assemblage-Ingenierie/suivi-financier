import Link from "next/link";
import { exerciceChoisi } from "@/lib/exercice";
import { qualite, table, type LigneQualite } from "@/lib/donnees";
import { dateHeure, eur } from "@/lib/format";
import { EnTete, Gravite } from "@/components/ui";
import { verifierJetonEcriture } from "@/lib/airtable";
import { CompteurApi } from "./compteur-api";

type Sync = {
  id: number; source: string; ressource: string; debut: string; fin: string | null; statut: string;
  nb_recus: number | null; nb_enregistres: number | null; avertissements: string[] | null; erreur: string | null;
};
type Rafraichissement = { nom: string; fait_le: string; nb_lignes: number | null };

// Où corriger chaque catégorie
const OU_CORRIGER: Record<string, { texte: string; lien?: string }> = {
  Affaires: { texte: "Compléter la date de fin ou le reste à facturer prévu", lien: "/affaires" },
  Paramètres: { texte: "Saisir ou valider la valeur", lien: "/parametres" },
  "Charges à étaler": { texte: "Saisir la période couverte", lien: "/parametres" },
  Ventes: { texte: "Corriger dans Evoliz ou dans la table Facture d'Airtable" },
  Achats: { texte: "Corriger dans Evoliz" },
  "Mouvements écartés": { texte: "Correspondance à ajouter dans le référentiel (à me signaler)" },
  Synchronisation: { texte: "Vérifier les clés d'API et le journal ci-dessous" },
};

const ancre = (categorie: string) =>
  categorie.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");

export default async function Qualite() {
  const { exercice, dateArrete, enCours } = await exerciceChoisi();
  const [alertes, journal, rafraichissements, jeton] = await Promise.all([
    qualite(exercice, dateArrete),
    table<Sync>("fin_sync_log", "id, source, ressource, debut, fin, statut, nb_recus, nb_enregistres, avertissements, erreur", (q) =>
      q.order("id", { ascending: false }).limit(200),
    ),
    table<Rafraichissement>("fin_rafraichissements", "nom, fait_le, nb_lignes"),
    verifierJetonEcriture(),
  ]);

  const categories = new Map<string, LigneQualite[]>();
  for (const a of [...alertes].sort((x, y) => (x.gravite === y.gravite ? 0 : x.gravite === "bloquant" ? -1 : 1))) {
    categories.set(a.categorie, [...(categories.get(a.categorie) ?? []), a]);
  }
  // Dernière exécution de chaque ressource
  const dernieres = new Map<string, Sync>();
  for (const s of journal) if (!dernieres.has(`${s.source}/${s.ressource}`)) dernieres.set(`${s.source}/${s.ressource}`, s);
  const mouvements = rafraichissements.find((r) => r.nom === "mouvements");

  return (
    <div className="mx-auto max-w-[1100px]">
      <EnTete titre="Qualité des données" exercice={exercice} dateArrete={dateArrete} clos={!enCours}>
        <p className="mt-2 text-[13px]">
          {alertes.filter((a) => a.gravite === "bloquant").length} point(s) bloquant(s) · {alertes.filter((a) => a.gravite === "important").length} point(s)
          à vérifier. Un point bloquant fausse la prévision ; un point à vérifier peut la fausser.
        </p>
      </EnTete>

      {alertes.length === 0 && <p className="encadre-info">Aucun point d&apos;attention.</p>}

      {/* Synthèse : une ligne par catégorie, le détail se déplie */}
      <div className="defilement">
        <table className="tableau">
          <thead>
            <tr>
              <th>Catégorie</th>
              <th className="nombre">Bloquants</th>
              <th className="nombre">À vérifier</th>
              <th className="nombre">Montant concerné</th>
              <th>Où corriger</th>
            </tr>
          </thead>
          <tbody>
            {[...categories.entries()].map(([categorie, lignes]) => (
              <tr key={categorie}>
                <td className="font-semibold">
                  <a href={`#${ancre(categorie)}`} className="lien font-semibold">{categorie}</a>
                </td>
                <td className="nombre">{lignes.filter((l) => l.gravite === "bloquant").length || "–"}</td>
                <td className="nombre">{lignes.filter((l) => l.gravite === "important").length || "–"}</td>
                <td className="nombre">{eur(lignes.reduce((t, l) => t + Math.abs(Number(l.montant ?? 0)), 0))}</td>
                <td className="text-[12px]">
                  {OU_CORRIGER[categorie]?.lien ? (
                    <Link href={OU_CORRIGER[categorie].lien!} className="lien font-normal">{OU_CORRIGER[categorie].texte}</Link>
                  ) : (
                    OU_CORRIGER[categorie]?.texte
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {[...categories.entries()].map(([categorie, lignes]) => (
        <details key={categorie} id={ancre(categorie)} className="mt-6" open={lignes.length <= 10}>
          <summary className="cursor-pointer text-[18px] font-semibold text-violet">
            {categorie} ({lignes.length})
          </summary>
          <div className="defilement mt-3">
            <table className="tableau">
              <thead>
                <tr>
                  <th>Gravité</th>
                  <th>Référence</th>
                  <th>Libellé</th>
                  <th className="nombre">Montant</th>
                  <th>Détail</th>
                </tr>
              </thead>
              <tbody>
                {lignes.map((l, i) => (
                  <tr key={`${l.reference}-${i}`}>
                    <td><Gravite niveau={l.gravite} /></td>
                    <td className="whitespace-nowrap">{l.reference}</td>
                    <td>{l.libelle}</td>
                    <td className="nombre">{eur(l.montant)}</td>
                    <td className="text-[12px]">{l.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ))}

      <h2>Synchronisations</h2>
      <p className="mb-2 flex items-center gap-2 text-[13px]">
        <span className={`inline-block h-2 w-2 rounded-full ${jeton.ok ? "bg-vert" : "bg-rouge"}`} />
        Écriture des dates de fin dans Airtable : {jeton.message}
      </p>
      <p className="legende mb-2">
        Evoliz, Payfit et Airtable sont lus chaque nuit (2 h – 2 h 30). Dernier recalcul des mouvements :{" "}
        {dateHeure(mouvements?.fait_le)} ({mouvements?.nb_lignes ?? 0} mouvements).
      </p>
      <div className="defilement">
        <table className="tableau">
          <thead>
            <tr>
              <th>Source</th>
              <th>Données</th>
              <th>Dernière exécution</th>
              <th>Statut</th>
              <th className="nombre">Reçus</th>
              <th>Avertissements / erreur</th>
            </tr>
          </thead>
          <tbody>
            {[...dernieres.values()].sort((a, b) => a.source.localeCompare(b.source) || a.ressource.localeCompare(b.ressource)).map((s) => (
              <tr key={s.id}>
                <td>{s.source}</td>
                <td>{s.ressource}</td>
                <td className="whitespace-nowrap">{dateHeure(s.debut)}</td>
                <td>{s.statut === "erreur" ? <Gravite niveau="bloquant" /> : s.statut}</td>
                <td className="nombre">{s.nb_recus ?? "–"}</td>
                <td className="text-[12px]">{s.erreur ?? s.avertissements?.join(" ; ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <CompteurApi />
    </div>
  );
}
