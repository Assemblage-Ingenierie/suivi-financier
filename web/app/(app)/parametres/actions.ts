"use server";

import { refresh } from "next/cache";
import { exigerAssocie } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { aujourdhui, exerciceChoisi } from "@/lib/exercice";
import { date } from "@/lib/format";

export type Retour = { ok: boolean; message: string } | null;

// « 12 500,50 € » -> 12500.5 ; vide -> null ; texte invalide -> NaN
function nombre(v: FormDataEntryValue | null): number | null {
  const s = String(v ?? "").replace(/[\s  €%]/g, "").replace(",", ".");
  return s === "" ? null : Number(s);
}
const texte = (v: FormDataEntryValue | null, max = 500) => String(v ?? "").trim().slice(0, max) || null;
const mois = (v: FormDataEntryValue | null) => (/^\d{4}-\d{2}$/.test(String(v ?? "")) ? `${v}-01` : null);
const A_VALIDER = /^à saisir|reprise par défaut/i;

export async function enregistrerParametre(_avant: Retour, formData: FormData): Promise<Retour> {
  const utilisateur = await exigerAssocie();
  const { exercice } = await exerciceChoisi();
  const cle = String(formData.get("cle") ?? "");
  const unite = String(formData.get("unite") ?? "eur");
  let valeur = nombre(formData.get("valeur"));
  if (valeur !== null && !Number.isFinite(valeur)) return { ok: false, message: "Nombre invalide." };
  if (valeur !== null && unite === "taux") valeur = valeur / 100; // saisi en %, stocké en fraction

  // Enregistrer vaut validation : un commentaire « à saisir » ou « repris par défaut » laissé tel quel est remplacé.
  let commentaire = texte(formData.get("commentaire"));
  const initial = String(formData.get("commentaire_initial") ?? "");
  if (valeur !== null && commentaire === (initial || null) && A_VALIDER.test(initial)) {
    commentaire = `Validé le ${date(aujourdhui())} par ${utilisateur.email.split("@")[0]}`;
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fin_parametres")
    .update({ valeur, commentaire })
    .eq("exercice", exercice)
    .eq("cle", cle)
    .select("cle");
  if (error) return { ok: false, message: error.message };
  if (!data?.length) return { ok: false, message: "Paramètre introuvable." };
  refresh();
  return { ok: true, message: "Enregistré." };
}

export async function ajouterHypothese(_avant: Retour, formData: FormData): Promise<Retour> {
  await exigerAssocie();
  const { exercice } = await exerciceChoisi();
  const libelle = texte(formData.get("libelle"), 200);
  const debut = mois(formData.get("mois_debut"));
  const fin = formData.get("mois_fin") ? mois(formData.get("mois_fin")) : null;
  const montants = ["salaires_mensuels", "charges_mensuelles", "montant_ponctuel"].map((c) => nombre(formData.get(c)) ?? 0);
  if (!libelle || !debut) return { ok: false, message: "Libellé et mois de début obligatoires." };
  if (formData.get("mois_fin") && !fin) return { ok: false, message: "Mois de fin invalide." };
  if (fin && fin < debut) return { ok: false, message: "Le mois de fin précède le mois de début." };
  if (montants.some((m) => !Number.isFinite(m))) return { ok: false, message: "Montant invalide." };

  const supabase = await createClient();
  const { error } = await supabase.from("fin_hypotheses_rh").insert({
    exercice, libelle, mois_debut: debut, mois_fin: fin,
    salaires_mensuels: montants[0], charges_mensuelles: montants[1], montant_ponctuel: montants[2],
    compte_ponctuel: String(formData.get("compte_ponctuel") ?? "641300"),
    commentaire: texte(formData.get("commentaire")),
  });
  if (error) return { ok: false, message: error.message };
  refresh();
  return { ok: true, message: "Hypothèse ajoutée." };
}

export async function supprimerHypothese(formData: FormData) {
  await exigerAssocie();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id)) return;
  const supabase = await createClient();
  await supabase.from("fin_hypotheses_rh").delete().eq("id", id);
  refresh();
}

// Période de couverture d'une facture d'achat (prime annuelle, abonnement…) : la charge est étalée
// au prorata des jours. Prise en compte au prochain recalcul des mouvements (5 minutes au plus).
export async function enregistrerEtalement(_avant: Retour, formData: FormData): Promise<Retour> {
  await exigerAssocie();
  const numero = String(formData.get("document_number") ?? "").trim();
  const debut = String(formData.get("date_debut") ?? "");
  const fin = String(formData.get("date_fin") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(debut) || !/^\d{4}-\d{2}-\d{2}$/.test(fin) || fin < debut) {
    return { ok: false, message: "Dates invalides." };
  }
  const supabase = await createClient();
  const { data: achats, error: e1 } = await supabase
    .from("fin_raw_evoliz_achats")
    .select("buyid")
    .eq("document_number", numero)
    .is("absent_depuis", null);
  if (e1) return { ok: false, message: e1.message };
  if (!achats?.length) return { ok: false, message: `Aucun achat Evoliz numéro ${numero}.` };
  if (achats.length > 1) return { ok: false, message: `Plusieurs achats portent le numéro ${numero} : à traiter dans Evoliz.` };

  const { error } = await supabase.from("fin_etalements").upsert({
    buyid: achats[0].buyid, date_debut: debut, date_fin: fin, commentaire: texte(formData.get("commentaire")),
  });
  if (error) return { ok: false, message: error.message };
  refresh();
  return { ok: true, message: "Période enregistrée : prise en compte sous 5 minutes." };
}

export async function supprimerEtalement(formData: FormData) {
  await exigerAssocie();
  const buyid = Number(formData.get("buyid"));
  if (!Number.isInteger(buyid)) return;
  const supabase = await createClient();
  await supabase.from("fin_etalements").delete().eq("buyid", buyid);
  refresh();
}
