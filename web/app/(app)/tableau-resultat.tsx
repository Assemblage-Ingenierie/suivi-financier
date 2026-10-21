import type { LigneResultat } from "@/lib/donnees";
import { eur } from "@/lib/format";

// Soldes intermédiaires en gras, sous-lignes « dont » en retrait, résultat net en ligne de total.
const SOLDES = new Set([80, 100, 130]);

export function TableauResultat({ lignes }: { lignes: LigneResultat[] }) {
  return (
    <div className="defilement">
      <table className="tableau">
        <thead>
          <tr>
            <th>Rubrique</th>
            <th className="nombre">Réalisé</th>
            <th className="nombre">Projeté</th>
            <th className="nombre">Paramètres</th>
            <th className="nombre">Calculé</th>
            <th className="nombre">Total</th>
          </tr>
        </thead>
        <tbody>
          {lignes.map((l) => {
            const detail = l.rubrique.startsWith("  ") || [91, 92, 111, 112].includes(l.ordre);
            const classe = l.ordre === 130 ? "total" : SOLDES.has(l.ordre) ? "sous-total" : detail ? "detail" : "";
            return (
              <tr key={l.ordre} className={classe} title={l.commentaire ?? undefined}>
                <td>
                  {l.rubrique.trim()}
                  {l.commentaire && <div className="legende not-italic">{l.commentaire}</div>}
                </td>
                <td className="nombre">{eur(l.realise)}</td>
                <td className="nombre">{eur(l.projete)}</td>
                <td className="nombre">{eur(l.parametres)}</td>
                <td className="nombre">{eur(l.calcule)}</td>
                <td className="nombre font-semibold">{eur(l.total)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="legende mt-2">
        Réalisé : écritures des sources à la date d&apos;arrêté. Projeté : prévision jusqu&apos;au 30 juin (affaires, charges récurrentes,
        paie). Paramètres : saisies de clôture. Calculé : intéressement et IS, calculés ensemble par itérations.
      </p>
    </div>
  );
}
