import Link from "next/link";
import { exerciceChoisi } from "@/lib/exercice";
import { affaires, carnet, comparatifN1, ligne, pointMort, qualite, resultat, tresorerie } from "@/lib/donnees";
import { date, eur, keur, num, pct } from "@/lib/format";
import { EnTete, Tuile } from "@/components/ui";
import { libelleAgregat, ordreAgregat } from "@/lib/libelles";
import { Cascade, type Etape } from "@/components/cascade";
import { TableauResultat } from "./tableau-resultat";

export default async function TableauDeBord() {
  const { exercice, dateArrete } = await exerciceChoisi();
  const [lignes, treso, pm, carnetLignes, n1, aff, alertes] = await Promise.all([
    resultat(exercice, dateArrete),
    tresorerie(exercice, dateArrete),
    pointMort(exercice, dateArrete),
    carnet(exercice, dateArrete),
    comparatifN1(exercice, dateArrete),
    affaires(exercice, dateArrete),
    qualite(exercice, dateArrete),
  ]);

  const v = (ordre: number) => num(ligne(lignes, ordre)?.total) ?? 0;
  const ca = ligne(lignes, 10);
  const tresoFin = treso.find((t) => t.ordre === 100);
  const aCompleter = aff.filter((a) => a.anomalie?.includes("non projetée") && a.etat_interne !== "AO");
  const nonProjete = aCompleter.reduce((s, a) => s + (num(a.reste_a_facturer) ?? 0), 0);
  const bloquants = alertes.filter((q) => q.gravite === "bloquant").length;
  const resteAFacturer = carnetLignes.reduce((s, c) => s + (num(c.reste_a_facturer) ?? 0), 0);

  const etapes: Etape[] = [
    { libelle: "Chiffre d'affaires", montant: v(10), solde: true },
    { libelle: "Autres produits", montant: v(20) },
    { libelle: "Achats et charges externes", montant: -v(30) },
    { libelle: "Impôts et taxes", montant: -v(40) },
    { libelle: "Salaires", montant: -v(50) },
    { libelle: "Intéressement", montant: -v(55) },
    { libelle: "Charges sociales", montant: -v(60) },
    { libelle: "Dotations", montant: -v(70) },
    { libelle: "Autres charges", montant: -v(75) },
    { libelle: "Résultat d'exploitation", montant: v(80), solde: true },
    { libelle: "Résultat financier", montant: v(90) },
    { libelle: "Résultat exceptionnel", montant: v(110) },
    { libelle: "Impôt sur les sociétés", montant: -v(120) },
    { libelle: "Résultat net", montant: v(130), solde: true },
  ].filter((e) => e.solde || Math.abs(e.montant) >= 1);

  return (
    <div className="mx-auto max-w-[960px]">
      <EnTete titre="Tableau de bord" exercice={exercice} dateArrete={dateArrete} />

      {(aCompleter.length > 0 || bloquants > 0) && (
        <div className="encadre-alerte mb-6">
          <strong>Prévision incomplète.</strong>{" "}
          {aCompleter.length > 0 && (
            <>
              {keur(nonProjete)} de reste à facturer sur {aCompleter.length} affaire(s) active(s) ne sont pas projetés
              (pas de date de fin ni de prévision) : le résultat projeté est sous-estimé d&apos;autant.{" "}
              <Link href="/affaires" className="font-semibold text-rouge underline">Compléter les affaires</Link>
              {bloquants > 0 && " · "}
            </>
          )}
          {bloquants > 0 && (
            <Link href="/qualite" className="font-semibold text-rouge underline">
              {bloquants} point(s) bloquant(s) dans la qualité des données
            </Link>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tuile
          principal
          libelle="Résultat net prévisionnel au 30 juin"
          valeur={eur(v(130))}
          precision={<>après intéressement et IS · réalisé à date : {eur(ligne(lignes, 130)?.realise)} (avant intéressement et IS)</>}
        />
        <Tuile
          libelle="Chiffre d'affaires prévisionnel"
          valeur={keur(ca?.total)}
          precision={<>réalisé {keur(ca?.realise)} · projeté {keur(ca?.projete)}</>}
        />
        <Tuile libelle="Intéressement de l'exercice" valeur={eur(v(201))} precision="enveloppe calculée sur le résultat projeté" />
        <Tuile
          libelle="Trésorerie au 30 juin"
          valeur={keur(tresoFin?.montant)}
          precision={<Link href="/indicateurs" className="underline">détail des flux</Link>}
        />
        <Tuile
          libelle="Point mort"
          valeur={keur(pm?.point_mort)}
          precision={<>couverture {pct(pm?.couverture_pct, 0)} · marge de sécurité {keur(pm?.marge_securite)}</>}
        />
        <Tuile
          libelle="Reste à facturer (carnet)"
          valeur={keur(resteAFacturer)}
          precision={<>dont non projeté {keur(nonProjete)}</>}
        />
        <Tuile
          libelle="Impôt sur les sociétés"
          valeur={eur(v(120))}
          precision={ligne(lignes, 120)?.commentaire ?? undefined}
        />
      </div>

      <h2>Du chiffre d&apos;affaires au résultat net</h2>
      <Cascade etapes={etapes} />

      <h2>Compte de résultat prévisionnel</h2>
      <TableauResultat lignes={lignes} />

      {n1.length > 0 && (
        <>
          <h2>Comparaison avec l&apos;exercice précédent</h2>
          {n1[0].fec_disponible ? (
            <>
              <p className="legende mb-2">
                Réalisé à date comparé au réalisé de la même période N-1 (jusqu&apos;au {date(n1[0].date_n1)}), hors écritures de clôture.
              </p>
              <div className="defilement">
                <table className="tableau">
                  <thead>
                    <tr>
                      <th>Agrégat</th>
                      <th className="nombre">{exercice}</th>
                      <th className="nombre">N-1</th>
                      <th className="nombre">Écart</th>
                      <th className="nombre">Écart %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...n1].sort((a, b) => ordreAgregat(a.agregat, b.agregat)).map((l) => (
                      <tr key={l.agregat}>
                        <td>{libelleAgregat(l.agregat)}</td>
                        <td className="nombre">{eur(l.realise_n)}</td>
                        <td className="nombre">{eur(l.realise_n1)}</td>
                        <td className="nombre">{eur(l.ecart)}</td>
                        <td className="nombre">{pct(l.ecart_pct)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="encadre-info">Le FEC de l&apos;exercice précédent n&apos;est pas importé : comparaison indisponible.</p>
          )}
        </>
      )}
    </div>
  );
}
