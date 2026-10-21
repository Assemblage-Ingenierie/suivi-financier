import "server-only";
import path from "node:path";
import { loadEnvConfig } from "@next/env";

// Secrets serveur (jamais en NEXT_PUBLIC_). En production : variables d'environnement Vercel.
// En développement : le .env.local à la racine du dépôt, partagé avec les scripts d'import.
export function secret(nom: string): string {
  if (!process.env[nom] && process.env.NODE_ENV === "development") {
    loadEnvConfig(path.resolve(process.cwd(), ".."), true, { info: () => {}, error: console.error });
  }
  const valeur = process.env[nom];
  if (!valeur) throw new Error(`Variable d'environnement manquante : ${nom}`);
  return valeur;
}
