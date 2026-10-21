import Image from "next/image";
import { redirect } from "next/navigation";
import { lireUtilisateur } from "@/lib/auth";
import { seConnecter } from "../actions-session";

const ERREURS: Record<string, string> = {
  connexion: "La connexion à Google n'a pas pu démarrer. Réessayez.",
  code: "La connexion n'a pas abouti (lien expiré ou annulé). Réessayez.",
};

export default async function Connexion({ searchParams }: PageProps<"/connexion">) {
  const utilisateur = await lireUtilisateur();
  if (utilisateur?.associe) redirect("/");
  const { erreur } = await searchParams;
  const message = typeof erreur === "string" ? ERREURS[erreur] : undefined;

  return (
    <main className="flex min-h-screen items-center justify-center bg-gris-clair p-4">
      <div className="w-full max-w-sm bg-white p-8 shadow-sm">
        <Image src="/marque/logo-rouge.png" alt="Assemblage ingénierie" width={150} height={47} priority />
        <h1 className="mt-8">Suivi financier</h1>
        <p className="mb-6 text-noir70">Accès réservé aux associés.</p>
        {message && <p className="encadre-alerte mb-4">{message}</p>}
        <form action={seConnecter}>
          <button type="submit" className="bouton w-full justify-center py-2">
            Se connecter avec Google
          </button>
        </form>
      </div>
    </main>
  );
}
