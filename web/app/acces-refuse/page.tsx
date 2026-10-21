import Image from "next/image";
import { lireUtilisateur } from "@/lib/auth";
import { seDeconnecter } from "../actions-session";

export default async function AccesRefuse() {
  const utilisateur = await lireUtilisateur();
  return (
    <main className="flex min-h-screen items-center justify-center bg-gris-clair p-4">
      <div className="w-full max-w-md bg-white p-8 shadow-sm">
        <Image src="/marque/logo-rouge.png" alt="Assemblage ingénierie" width={150} height={47} />
        <h1 className="mt-8">Accès réservé</h1>
        <p className="mb-4">
          Le suivi financier est réservé aux associés.
          {utilisateur && <> Le compte <strong>{utilisateur.email}</strong> n&apos;a pas ce rôle.</>}
        </p>
        <p className="legende mb-6">
          Si vous venez de recevoir le rôle, déconnectez-vous puis reconnectez-vous pour qu&apos;il soit pris en compte.
        </p>
        <form action={seDeconnecter}>
          <button type="submit" className="bouton-secondaire">Se déconnecter</button>
        </form>
      </div>
    </main>
  );
}
