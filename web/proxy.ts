import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  // Toutes les pages, sauf les fichiers statiques et les images
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|marque/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
