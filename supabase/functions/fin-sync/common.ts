// Outils communs aux synchronisations : client Supabase (clé secrète), journal fin_sync_log,
// upsert par lots, marquage des enregistrements disparus, appels HTTP avec reprise.
import { createClient } from 'npm:@supabase/supabase-js@2.117.2';

export type Source = 'evoliz' | 'payfit' | 'airtable';
// Sources du journal fin_sync_log : les synchronisations et la surveillance (alerte e-mail)
export type SourceJournal = Source | 'alerte';
export type Options = Record<string, unknown>;

function cleSecrete(): string {
  const cles = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (cles) {
    const k = JSON.parse(cles);
    if (k.default) return k.default;
  }
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  throw new Error('Clé secrète Supabase introuvable dans l\'environnement');
}

export const db = createClient(Deno.env.get('SUPABASE_URL')!, cleSecrete(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

export function secret(nom: string): string {
  const v = Deno.env.get(nom);
  if (!v) throw new Error(`Secret Edge Function manquant : ${nom}`);
  return v;
}

export const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Compteur des appels aux API externes, par plateforme : chaque requête envoyée compte, reprises comprises.
// Les totaux sont ajoutés à fin_compteur_api à la fin de chaque exécution (enregistrerAppels).
export type Plateforme = 'evoliz' | 'payfit' | 'airtable' | 'gmail';
const appels = new Map<Plateforme, number>();
const PLATEFORMES: [RegExp, Plateforme][] = [[/evoliz\.io$/, 'evoliz'], [/payfit\.com$/, 'payfit'], [/airtable\.com$/, 'airtable']];

export function compterAppel(plateforme: Plateforme) {
  appels.set(plateforme, (appels.get(plateforme) ?? 0) + 1);
}

export async function enregistrerAppels() {
  const lot = [...appels];
  appels.clear();
  for (const [plateforme, nb] of lot) {
    const { error } = await db.rpc('fin_compter_appels', { p_plateforme: plateforme, p_origine: 'synchronisation', p_nb: nb });
    if (error) console.error('fin_compter_appels :', error.message);
  }
}

// Appel HTTP JSON avec reprise sur 429 et 5xx. Le message d'erreur ne contient jamais d'en-tête.
export async function fetchJson(url: string, init: RequestInit, libelle: string, essais = 4): Promise<any> {
  const plateforme = PLATEFORMES.find(([motif]) => motif.test(new URL(url).hostname))?.[1];
  for (let i = 1; ; i++) {
    if (plateforme) compterAppel(plateforme);
    const res = await fetch(url, init);
    if ((res.status === 429 || res.status >= 500) && i < essais) {
      const attente = Number(res.headers.get('retry-after')) || 5 * i;
      await res.body?.cancel();
      await pause(attente * 1000);
      continue;
    }
    const texte = await res.text();
    if (!res.ok) throw new Error(`${libelle} : HTTP ${res.status} ${texte.slice(0, 300)}`);
    return texte ? JSON.parse(texte) : null;
  }
}

// Une exécution = une ligne de fin_sync_log pour une ressource.
export class Execution {
  readonly debut = new Date().toISOString();
  private id?: number;
  private avertissements: string[] = [];
  constructor(readonly source: SourceJournal, readonly ressource: string, readonly parametres: Options = {}) {}

  async demarrer() {
    const { data, error } = await db
      .from('fin_sync_log')
      .insert({ source: this.source, ressource: this.ressource, debut: this.debut, parametres: this.parametres })
      .select('id')
      .single();
    if (error) throw new Error(`fin_sync_log : ${error.message}`);
    this.id = data.id;
    return this;
  }

  avertir(message: string) {
    this.avertissements.push(message);
  }

  async terminer(r: { recus?: number; enregistres?: number; absents?: number }) {
    await db.from('fin_sync_log').update({
      fin: new Date().toISOString(),
      statut: 'succes',
      nb_recus: r.recus ?? null,
      nb_enregistres: r.enregistres ?? null,
      nb_absents: r.absents ?? null,
      avertissements: this.avertissements.length ? this.avertissements.slice(0, 50) : null,
    }).eq('id', this.id!);
  }

  async echouer(e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[${this.source}/${this.ressource}]`, message);
    await db.from('fin_sync_log').update({
      fin: new Date().toISOString(),
      statut: 'erreur',
      erreur: message.slice(0, 2000),
      avertissements: this.avertissements.length ? this.avertissements.slice(0, 50) : null,
    }).eq('id', this.id!);
  }
}

// Lance fn dans une exécution journalisée ; une erreur n'interrompt pas les ressources suivantes.
export async function journaliser(
  source: SourceJournal,
  ressource: string,
  parametres: Options,
  fn: (ex: Execution) => Promise<{ recus?: number; enregistres?: number; absents?: number }>,
) {
  const ex = await new Execution(source, ressource, parametres).demarrer();
  try {
    await ex.terminer(await fn(ex));
  } catch (e) {
    await ex.echouer(e);
  }
}

export async function upsert(table: string, lignes: Record<string, unknown>[], onConflict: string): Promise<number> {
  for (let i = 0; i < lignes.length; i += 500) {
    const { error } = await db.from(table).upsert(lignes.slice(i, i + 500), { onConflict });
    if (error) throw new Error(`${table} : ${error.message}`);
  }
  return lignes.length;
}

// Marque absent_depuis sur les lignes non revues pendant cette exécution, dans le périmètre donné.
export async function marquerAbsents(
  table: string,
  debut: string,
  perimetre?: { colonne: string; min: string; max: string },
): Promise<number> {
  let q = db.from(table).update({ absent_depuis: debut }, { count: 'exact' }).lt('vu_le', debut).is('absent_depuis', null);
  if (perimetre) q = q.gte(perimetre.colonne, perimetre.min).lte(perimetre.colonne, perimetre.max);
  const { error, count } = await q;
  if (error) throw new Error(`${table} (absents) : ${error.message}`);
  return count ?? 0;
}

// Supprime les lignes d'agrégat non revues (les agrégats sont recalculés à chaque exécution).
export async function supprimerNonRevus(
  table: string,
  debut: string,
  perimetre: { colonne: string; min: string; max: string },
  filtre?: { colonne: string; valeur: string },
): Promise<number> {
  let q = db.from(table).delete({ count: 'exact' }).lt('vu_le', debut)
    .gte(perimetre.colonne, perimetre.min).lte(perimetre.colonne, perimetre.max);
  if (filtre) q = q.eq(filtre.colonne, filtre.valeur);
  const { error, count } = await q;
  if (error) throw new Error(`${table} (nettoyage) : ${error.message}`);
  return count ?? 0;
}

// Bornes d'exercice (1er juillet - 30 juin) contenant la date d.
export function exercice(d: Date, decalage = 0) {
  const an = (d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1) + decalage;
  return { debut: `${an}-07-01`, fin: `${an + 1}-06-30`, court: `${String(an).slice(2)}/${String(an + 1).slice(2)}` };
}

export const jour = (v: unknown) => (typeof v === 'string' && v.length >= 10 ? v.slice(0, 10) : null);
export const nombre = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
