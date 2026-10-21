import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Retour de Google : échange du code contre une session (flux PKCE).
// Doc : https://supabase.com/docs/guides/auth/social-login/auth-google (Next.js, app/auth/callback/route.ts)
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  let suite = searchParams.get("next") ?? "/";
  // Uniquement un chemin interne (pas d'adresse externe, pas de « //domaine »)
  if (!suite.startsWith("/") || suite.startsWith("//")) suite = "/";

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const hoteTransmis = request.headers.get("x-forwarded-host");
      if (process.env.NODE_ENV === "development" || !hoteTransmis) return NextResponse.redirect(`${origin}${suite}`);
      return NextResponse.redirect(`https://${hoteTransmis}${suite}`);
    }
  }
  return NextResponse.redirect(`${origin}/connexion?erreur=code`);
}
