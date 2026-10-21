"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { exigerAssocie } from "@/lib/auth";
import { exercicesDisponibles } from "@/lib/exercice";

// Connexion avec le compte Google Assemblage (même fournisseur que les autres applications internes).
// Doc : https://supabase.com/docs/guides/auth/social-login/auth-google
export async function seConnecter() {
  const h = await headers();
  const origine = h.get("origin") ?? `https://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${origine}/auth/callback`, queryParams: { prompt: "select_account" } },
  });
  if (error || !data.url) redirect("/connexion?erreur=connexion");
  redirect(data.url);
}

export async function seDeconnecter() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/connexion");
}

export async function choisirExercice(formData: FormData) {
  await exigerAssocie();
  const exercice = String(formData.get("exercice") ?? "");
  if (!exercicesDisponibles().includes(exercice)) return;
  (await cookies()).set("exercice", exercice, { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 60 * 60 * 24 * 180 });
  refresh();
}
