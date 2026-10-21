import "server-only";
import { cookies } from "next/headers";

// Exercice comptable : du 1er juillet au 30 juin, noté « 2026-2027 ».
export const PREMIER_EXERCICE = "2025-2026"; // premier exercice avec FEC et rejeu validé

export function aujourdhui(): string {
  // Date du jour à Paris, au format AAAA-MM-JJ
  return new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(new Date());
}

export function exerciceDe(date: string): string {
  const [a, m] = date.split("-").map(Number);
  const debut = m >= 7 ? a : a - 1;
  return `${debut}-${debut + 1}`;
}

export function bornes(exercice: string) {
  const a = Number(exercice.slice(0, 4));
  return { debut: `${a}-07-01`, fin: `${a + 1}-06-30` };
}

export function exercicesDisponibles(): string[] {
  const courant = Number(exerciceDe(aujourdhui()).slice(0, 4));
  const liste: string[] = [];
  for (let a = Number(PREMIER_EXERCICE.slice(0, 4)); a <= courant; a++) liste.push(`${a}-${a + 1}`);
  return liste.reverse();
}

// Exercice affiché : choix mémorisé dans un cookie, sinon l'exercice en cours.
export async function exerciceChoisi(): Promise<{ exercice: string; dateArrete: string; enCours: boolean }> {
  const choix = (await cookies()).get("exercice")?.value;
  const exercice = choix && exercicesDisponibles().includes(choix) ? choix : exerciceDe(aujourdhui());
  const jour = aujourdhui();
  const { fin } = bornes(exercice);
  return { exercice, dateArrete: jour < fin ? jour : fin, enCours: jour <= fin };
}
