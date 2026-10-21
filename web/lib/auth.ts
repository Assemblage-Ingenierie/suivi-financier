import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Utilisateur = { email: string; nom: string; associe: boolean };

// Lit l'utilisateur à partir du jeton vérifié (getClaims), une seule fois par requête.
// Le rôle vient de app_metadata, que seul un administrateur peut modifier (jamais user_metadata).
export const lireUtilisateur = cache(async (): Promise<Utilisateur | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims) return null;
  const c = data.claims;
  const email = c.email ?? "";
  return {
    email,
    nom: (c.user_metadata?.full_name as string | undefined) ?? email,
    associe: c.app_metadata?.role === "associe",
  };
});

export async function exigerAssocie(): Promise<Utilisateur> {
  const u = await lireUtilisateur();
  if (!u) redirect("/connexion");
  if (!u.associe) redirect("/acces-refuse");
  return u;
}
