"use server";

import { refresh } from "next/cache";
import { exigerAssocie } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { exerciceChoisi } from "@/lib/exercice";
import { secret } from "@/lib/secrets";

export type Retour = { ok: boolean; message: string } | null;

// Airtable, base Assemblage : table « Affaire », champ date « Estim. date fin » (identifiants stables,
// insensibles aux renommages). Doc : https://airtable.com/developers/web/api/update-record
const BASE_ID = "app7d0qSY8L7om0Ke";
const TABLE_AFFAIRE = "tblOT9d8lAnOS50wK";
const CHAMP_DATE_FIN = "fld3D56ymGRvrjsQy";
const RECORD_ID = /^rec[A-Za-z0-9]{14}$/;

async function affaireConnue(recordId: string) {
  if (!RECORD_ID.test(recordId)) return false;
  const supabase = await createClient();
  const { data } = await supabase.from("fin_raw_airtable_affaires").select("record_id").eq("record_id", recordId).maybeSingle();
  return Boolean(data);
}

// Date de fin estimée : écrite dans Airtable (source de vérité), puis recopiée dans la base pour que
// la projection soit à jour sans attendre la synchronisation de la nuit.
export async function enregistrerDateFin(_avant: Retour, formData: FormData): Promise<Retour> {
  await exigerAssocie();
  const recordId = String(formData.get("record_id") ?? "");
  const dateFin = String(formData.get("date_fin") ?? "");
  if (!(await affaireConnue(recordId))) return { ok: false, message: "Affaire inconnue." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateFin) || Number.isNaN(Date.parse(dateFin))) {
    return { ok: false, message: "Date invalide." };
  }

  const reponse = await fetch(`https://api.airtable.com/v0/${BASE_ID}/${TABLE_AFFAIRE}/${recordId}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${secret("AIRTABLE_TOKEN_ECRITURE")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields: { [CHAMP_DATE_FIN]: dateFin } }),
    cache: "no-store",
  });
  if (!reponse.ok) {
    const detail = await reponse.text().catch(() => "");
    console.error("Airtable", reponse.status, detail.slice(0, 300));
    return { ok: false, message: `Airtable a refusé la modification (erreur ${reponse.status}).` };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("fin_raw_airtable_affaires").update({ date_fin_estimee: dateFin }).eq("record_id", recordId);
  if (error) return { ok: false, message: "Enregistré dans Airtable ; la base sera mise à jour cette nuit." };
  refresh();
  return { ok: true, message: "Date enregistrée dans Airtable." };
}

// « Reste à facturer prévu au 30 juin » : journal des saisies (la plus récente fait foi). Les factures
// émises après la saisie viennent automatiquement en déduction. Montant vide = revenir à la règle
// de la date de fin.
export async function enregistrerPrevision(_avant: Retour, formData: FormData): Promise<Retour> {
  await exigerAssocie();
  const { exercice, enCours } = await exerciceChoisi();
  if (!enCours) return { ok: false, message: "Exercice clos : prévision non modifiable." };
  const recordId = String(formData.get("record_id") ?? "");
  if (!(await affaireConnue(recordId))) return { ok: false, message: "Affaire inconnue." };

  const saisie = String(formData.get("montant") ?? "").replace(/[\s  €]/g, "").replace(",", ".");
  const montant = saisie === "" ? null : Number(saisie);
  if (montant !== null && (!Number.isFinite(montant) || montant < 0)) {
    return { ok: false, message: "Montant invalide (nombre positif, en euros HT)." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("fin_previsions_affaires").insert({
    affaire_record_id: recordId,
    exercice,
    montant_restant: montant === null ? null : Math.round(montant * 100) / 100,
    commentaire: String(formData.get("commentaire") ?? "").slice(0, 500) || null,
  });
  if (error) return { ok: false, message: `Enregistrement impossible : ${error.message}` };
  refresh();
  return { ok: true, message: montant === null ? "Prévision effacée : retour à la règle de la date de fin." : "Prévision enregistrée." };
}
