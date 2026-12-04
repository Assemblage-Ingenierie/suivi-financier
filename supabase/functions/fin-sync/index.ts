// Edge Function fin-sync : synchronise Evoliz, Payfit et Airtable vers les tables fin_raw_*.
//
// Appel : POST /functions/v1/fin-sync, en-tête `apikey` = clé secrète Supabase nommée « fin_sync »
// (stockée dans Vault pour pg_cron). verify_jwt est désactivé : l'autorisation est vérifiée ici.
// Corps JSON : { "source": "evoliz" | "payfit" | "airtable" | "toutes" | "alerte", ...options }
//   evoliz   : date_min, date_max (AAAA-MM-JJ), ressources (liste)
//   payfit   : mois (liste AAAA-MM) ou depuis (AAAA-MM)
//   alerte   : surveillance et e-mail récapitulatif ; test (booléen) force l'envoi
// La fonction répond immédiatement (202) et travaille en arrière-plan ; le résultat est dans fin_sync_log.
import { db, enregistrerAppels, Options, Source } from './common.ts';
import { alerter } from './alerte.ts';
import { syncAirtable } from './airtable.ts';
import { syncEvoliz } from './evoliz.ts';
import { syncPayfit } from './payfit.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const SYNCHROS: Record<Source, (o: Options) => Promise<void>> = {
  evoliz: syncEvoliz,
  payfit: syncPayfit,
  airtable: syncAirtable,
};

function egaliteConstante(a: string, b: string) {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

function autorise(req: Request) {
  const attendue = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')['fin_sync'];
  const recue = req.headers.get('apikey');
  return Boolean(attendue && recue && egaliteConstante(recue, attendue));
}

async function executer(source: Source, options: Options) {
  // Une exécution interrompue (limite de durée) reste « en_cours » : on la clôt au bout de 15 min.
  await db.from('fin_sync_log').update({ statut: 'erreur', fin: new Date().toISOString(), erreur: 'interrompue (limite de durée ou arrêt de la fonction)' })
    .eq('source', source).eq('statut', 'en_cours').lt('debut', new Date(Date.now() - 15 * 60_000).toISOString());
  const { count } = await db.from('fin_sync_log').select('id', { count: 'exact', head: true })
    .eq('source', source).eq('statut', 'en_cours');
  if (count) {
    console.log(`${source} : synchronisation déjà en cours, appel ignoré`);
    return;
  }
  try {
    await SYNCHROS[source](options);
  } catch (e) {
    // Erreur avant toute ressource (connexion, secret manquant) : journalisée à part.
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[${source}]`, message);
    await db.from('fin_sync_log').insert({
      source, ressource: 'connexion', statut: 'erreur', fin: new Date().toISOString(), erreur: message.slice(0, 2000), parametres: options,
    });
  } finally {
    await enregistrerAppels();
  }
}

addEventListener('beforeunload', (ev) => {
  console.log('fin-sync arrêtée :', (ev as CustomEvent).detail?.reason);
});

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('POST attendu', { status: 405 });
  if (!autorise(req)) return new Response('Non autorisé', { status: 401 });

  const corps = await req.json().catch(() => ({})) as Options;
  const demande = (corps.source as string) ?? 'toutes';
  if (demande === 'alerte') {
    EdgeRuntime.waitUntil(alerter(corps));
    return new Response(JSON.stringify({ accepte: true, sources: ['alerte'] }), {
      status: 202,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const sources = (demande === 'toutes' ? Object.keys(SYNCHROS) : [demande]) as Source[];
  if (!sources.every((s) => s in SYNCHROS)) return new Response(`Source inconnue : ${demande}`, { status: 400 });

  EdgeRuntime.waitUntil((async () => {
    for (const s of sources) await executer(s, corps);
  })());

  return new Response(JSON.stringify({ accepte: true, sources }), {
    status: 202,
    headers: { 'Content-Type': 'application/json' },
  });
});
