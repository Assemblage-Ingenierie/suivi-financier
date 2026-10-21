import { exerciceChoisi } from "@/lib/exercice";
import { marges, table, type LigneMarge } from "@/lib/donnees";
import { eur, num, pct } from "@/lib/format";
import { EnTete } from "@/components/ui";

type Parametre = { cle: string; valeur: string | null; commentaire: string | null };

export default async function Marges() {
  const { exercice, dateArrete, enCours } = await exerciceChoisi();
  const [lignes, params] = await Promise.all([
    marges(exercice, dateArrete),
    table<Parametre>("fin_parametres", "cle, valeur, commentaire", (q) => q.eq("exercice", exercice).like("cle", "cout_journalier%")),
  ]);
  const tries = [...lignes].sort((a, b) => (num(b.honoraires) ?? 0) - (num(a.honoraires) ?? 0));

  const poles = new Map<string, LigneMarge[]>();
  for (const l of lignes) poles.set(l.pole ?? "Non renseigné", [...(poles.get(l.pole ?? "Non renseigné") ?? []), l]);
  const s = (liste: LigneMarge[], champ: "honoraires" | "jours" | "cout_temps" | "marge") =>
    liste.reduce((t, l) => t + (num(l[champ]) ?? 0), 0);
  const coutGlobal = params.find((p) => p.cle === "cout_journalier");

  return (
    <div className="mx-auto max-w-[1100px]">
      <EnTete titre="Marges par affaire" exercice={exercice} dateArrete={dateArrete} clos={!enCours}>
        <p className="encadre-info mt-4 text-[13px]">
          Marge = honoraires facturés sur l&apos;exercice − jours passés × coût journalier ({eur(coutGlobal?.valeur)} par jour
          {coutGlobal?.commentaire?.startsWith("À SAISIR") && <strong> : valeur à valider dans les paramètres</strong>}). Le temps vient
          d&apos;Airtable (Tps W) ; aucun coût individuel n&apos;est utilisé.
        </p>
      </EnTete>

      <h2>Par pôle</h2>
      <div className="defilement">
        <table className="tableau">
          <thead>
            <tr>
              <th>Pôle</th>
              <th className="nombre">Affaires</th>
              <th className="nombre">Honoraires</th>
              <th className="nombre">Jours</th>
              <th className="nombre">Coût du temps</th>
              <th className="nombre">Marge</th>
              <th className="nombre">Taux</th>
            </tr>
          </thead>
          <tbody>
            {[...poles.entries()].map(([pole, liste]) => (
              <tr key={pole}>
                <td>{pole}</td>
                <td className="nombre">{liste.length}</td>
                <td className="nombre">{eur(s(liste, "honoraires"))}</td>
                <td className="nombre">{Math.round(s(liste, "jours")).toLocaleString("fr-FR")}</td>
                <td className="nombre">{eur(s(liste, "cout_temps"))}</td>
                <td className="nombre">{eur(s(liste, "marge"))}</td>
                <td className="nombre">{s(liste, "honoraires") ? pct((s(liste, "marge") / s(liste, "honoraires")) * 100, 0) : "–"}</td>
              </tr>
            ))}
            <tr className="total">
              <td>Total</td>
              <td className="nombre">{lignes.length}</td>
              <td className="nombre">{eur(s(lignes, "honoraires"))}</td>
              <td className="nombre">{Math.round(s(lignes, "jours")).toLocaleString("fr-FR")}</td>
              <td className="nombre">{eur(s(lignes, "cout_temps"))}</td>
              <td className="nombre">{eur(s(lignes, "marge"))}</td>
              <td className="nombre">{s(lignes, "honoraires") ? pct((s(lignes, "marge") / s(lignes, "honoraires")) * 100, 0) : "–"}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2>Par affaire</h2>
      <div className="defilement">
        <table className="tableau">
          <thead>
            <tr>
              <th>Affaire</th>
              <th>Pôle</th>
              <th>État</th>
              <th className="nombre">Honoraires</th>
              <th className="nombre">Jours</th>
              <th className="nombre">Coût du temps</th>
              <th className="nombre">Marge</th>
              <th className="nombre">Taux</th>
              <th className="nombre">Reste à facturer</th>
            </tr>
          </thead>
          <tbody>
            {tries.map((l) => (
              <tr key={l.record_id}>
                <td>
                  <div className="font-semibold">{l.clef}</div>
                  <div className="text-[12px] text-noir70">{l.nom}</div>
                </td>
                <td>{l.pole ?? "–"}</td>
                <td>{l.etat_interne ?? "–"}</td>
                <td className="nombre">{eur(l.honoraires)}</td>
                <td className="nombre">{num(l.jours)?.toLocaleString("fr-FR", { maximumFractionDigits: 1 }) ?? "–"}</td>
                <td className="nombre">{eur(l.cout_temps)}</td>
                <td className="nombre">{eur(l.marge)}</td>
                <td className="nombre">{l.taux_marge === null ? "–" : pct(Number(l.taux_marge) * 100, 0)}</td>
                <td className="nombre">{eur(l.reste_a_facturer)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
