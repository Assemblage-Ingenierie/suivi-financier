import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

// Accès aux données, toujours au nom de l'utilisateur connecté : la RLS de Supabase n'autorise
// que les associés. Les montants numeric arrivent sous forme de chaînes.
type N = string | null;

export type LigneResultat = {
  ordre: number; rubrique: string; realise: N; projete: N; parametres: N; calcule: N; total: N; commentaire: string | null;
};
export type LigneDetail = {
  compte: string; libelle: string; agregat: string; sous_agregat: string | null;
  realise: N; projete: N; parametre: N; methode: string | null;
};
export type Affaire = {
  record_id: string; clef: string | null; nom: string | null; pole: string | null; etat_interne: string | null;
  marche_pi: N; honoraires_factures: N; honoraires_factures_exercice: N; reste_a_facturer: N;
  date_fin_estimee: string | null; prevision_saisie: N; prevision_date: string | null; prevision_par: string | null;
  prevision_restante: N; projete: N; export: boolean | null; methode: string; anomalie: string | null;
};
export type LigneTresorerie = { ordre: number; composante: string; montant: N; commentaire: string | null };
export type PointMort = {
  chiffre_affaires: N; charges_fixes: N; charges_variables: N; taux_marge_cout_variable: N;
  point_mort: N; marge_securite: N; couverture_pct: N;
};
export type LigneCarnet = {
  pole: string | null; zone: string; nb_affaires: number; reste_a_facturer: N; projete_exercice: N; au_dela: N; non_projete: N;
};
export type LigneComparatif = {
  agregat: string; realise_n: N; realise_n1: N; ecart: N; ecart_pct: N; date_n1: string; fec_disponible: boolean;
};
export type LigneDso = { niveau: string; libelle: string; nb_factures: number; montant_encaisse: N; dso_jours: N };
export type LigneMarge = {
  record_id: string; clef: string | null; nom: string | null; pole: string | null; etat_interne: string | null;
  honoraires: N; jours: N; cout_journalier: N; cout_temps: N; marge: N; taux_marge: N; reste_a_facturer: N;
};
export type LigneQualite = {
  categorie: string; gravite: "bloquant" | "important"; reference: string | null; libelle: string | null; montant: N; detail: string | null;
};

async function rpc<T>(fonction: string, args: Record<string, unknown>): Promise<T[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fonction, args);
  if (error) throw new Error(`${fonction} : ${error.message}`);
  return (data ?? []) as T[];
}

const parExercice = (exercice: string, dateArrete: string) => ({ p_exercice: exercice, p_date_arrete: dateArrete });

// cache() : un seul appel par requête, même si la mise en page et la page demandent la même donnée
export const resultat = cache((ex: string, d: string) => rpc<LigneResultat>("fin_resultat", parExercice(ex, d)));
export const resultatDetail = cache((ex: string, d: string) => rpc<LigneDetail>("fin_resultat_detail", parExercice(ex, d)));
export const affaires = cache((ex: string, d: string) => rpc<Affaire>("fin_projection_affaires", parExercice(ex, d)));
export const tresorerie = cache((ex: string, d: string) => rpc<LigneTresorerie>("fin_tresorerie", parExercice(ex, d)));
export const pointMort = cache(async (ex: string, d: string) => (await rpc<PointMort>("fin_point_mort", parExercice(ex, d)))[0] ?? null);
export const carnet = cache((ex: string, d: string) => rpc<LigneCarnet>("fin_carnet_commandes", parExercice(ex, d)));
export const comparatifN1 = cache((ex: string, d: string) => rpc<LigneComparatif>("fin_comparatif_n1", parExercice(ex, d)));
export const dso = cache((d: string) => rpc<LigneDso>("fin_dso", { p_date_arrete: d }));
export const marges = cache((ex: string, d: string) => rpc<LigneMarge>("fin_marge_affaires", parExercice(ex, d)));
export const qualite = cache((ex: string, d: string) => rpc<LigneQualite>("fin_qualite", parExercice(ex, d)));

type Requete = ReturnType<ReturnType<Awaited<ReturnType<typeof createClient>>["from"]>["select"]>;

// Lecture d'une table (filtres facultatifs : eq, in, order, limit…)
export async function table<T>(nom: string, colonnes: string, filtre?: (q: Requete) => Requete): Promise<T[]> {
  const supabase = await createClient();
  let q: Requete = supabase.from(nom).select(colonnes);
  if (filtre) q = filtre(q);
  const { data, error } = await q;
  if (error) throw new Error(`${nom} : ${error.message}`);
  return (data ?? []) as T[];
}

// Ligne du compte de résultat par numéro d'ordre (10 = CA, 130 = résultat net, 201 = intéressement…)
export const ligne = (lignes: LigneResultat[], ordre: number) => lignes.find((l) => l.ordre === ordre);
