import "server-only";
import { cache } from "react";
import { secret } from "@/lib/secrets";
import { createClient } from "@/lib/supabase/server";

// Airtable, base Assemblage : table « Affaire », champ date « Estim. date fin » (identifiants stables,
// insensibles aux renommages). Doc : https://airtable.com/developers/web/api/get-base-schema
export const BASE_ID = "app7d0qSY8L7om0Ke";
export const TABLE_AFFAIRE = "tblOT9d8lAnOS50wK";
export const CHAMP_DATE_FIN = "fld3D56ymGRvrjsQy";

export type EtatJeton = { ok: boolean; message: string };

// Chaque appel de l'application à Airtable est ajouté au compteur du jour (fin_compteur_api)
export async function compterAppelAirtable() {
  const supabase = await createClient();
  const { error } = await supabase.rpc("fin_compter_appels", { p_plateforme: "airtable", p_origine: "application", p_nb: 1 });
  if (error) console.error("fin_compter_appels :", error.message);
}

// Contrôle en lecture seule du jeton d'écriture : présent, accepté par Airtable, champ accessible.
// Le droit d'écriture lui-même n'est vérifiable qu'en écrivant (première date enregistrée).
export const verifierJetonEcriture = cache(async (): Promise<EtatJeton> => {
  let jeton: string;
  try {
    jeton = secret("AIRTABLE_TOKEN_ECRITURE");
  } catch {
    return { ok: false, message: "variable AIRTABLE_TOKEN_ECRITURE absente" };
  }
  try {
    await compterAppelAirtable();
    const r = await fetch(`https://api.airtable.com/v0/meta/bases/${BASE_ID}/tables`, {
      headers: { Authorization: `Bearer ${jeton}` },
      cache: "no-store",
    });
    if (!r.ok) return { ok: false, message: `jeton refusé par Airtable (erreur ${r.status})` };
    const { tables } = (await r.json()) as { tables?: { id: string; fields?: { id: string }[] }[] };
    const champ = tables?.find((t) => t.id === TABLE_AFFAIRE)?.fields?.find((f) => f.id === CHAMP_DATE_FIN);
    return champ
      ? { ok: true, message: "jeton valide, champ « Estim. date fin » accessible" }
      : { ok: false, message: "champ « Estim. date fin » introuvable avec ce jeton" };
  } catch {
    return { ok: false, message: "Airtable injoignable" };
  }
});
