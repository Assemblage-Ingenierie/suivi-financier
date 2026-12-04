// Surveillance quotidienne : recherche les anomalies de synchronisation et envoie un e-mail récapitulatif.
// Lancée chaque matin par pg_cron ({ "source": "alerte" }). Rien n'est envoyé s'il n'y a pas d'anomalie,
// sauf en mode test ({ "source": "alerte", "test": true }).
//
// Envoi par le SMTP de Google (smtp.gmail.com, port 465, connexion chiffrée) : les ports 25 et 587 sont
// bloqués dans les Edge Functions (https://supabase.com/docs/guides/functions/limits).
// Secrets Edge Function : GMAIL_USER (adresse d'envoi), GMAIL_APP_PASSWORD (mot de passe d'application
// Google), ALERT_RECIPIENTS (facultatif, adresses séparées par des virgules).
import nodemailer from 'npm:nodemailer@7.0.13';
import { compterAppel, db, enregistrerAppels, journaliser, Options, secret, Source } from './common.ts';

const SOURCES: Source[] = ['evoliz', 'payfit', 'airtable'];
const DESTINATAIRES_PAR_DEFAUT = 'clement@assemblage.net';
const LIEN_QUALITE = 'https://finance.assemblage.net/qualite';

type Ligne = { source: string; ressource: string; debut: string; fin: string | null; statut: string; erreur: string | null };

const heure = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));

async function rechercherAnomalies(): Promise<string[]> {
  const anomalies: string[] = [];
  const maintenant = Date.now();

  // Dernière exécution de chaque ressource sur les 7 derniers jours
  const { data, error } = await db
    .from('fin_sync_log')
    .select('source, ressource, debut, fin, statut, erreur')
    .in('source', SOURCES)
    .gte('debut', new Date(maintenant - 7 * 86_400_000).toISOString())
    .order('id', { ascending: false });
  if (error) throw new Error(`fin_sync_log : ${error.message}`);
  const lignes = (data ?? []) as Ligne[];

  const derniere = new Map<string, Ligne>();
  const dernierSucces = new Map<string, Ligne>();
  for (const l of lignes) {
    if (l.statut === 'succes' && !dernierSucces.has(l.source)) dernierSucces.set(l.source, l);
    const cle = `${l.source} / ${l.ressource}`;
    if (!derniere.has(cle)) derniere.set(cle, l);
  }

  for (const [cle, l] of derniere) {
    const erreur = (l.erreur ?? '').slice(0, 300);
    if (l.ressource === 'connexion') {
      // Échec avant toute ressource (clé d'API, réseau) : pertinent s'il est postérieur au dernier succès
      const succes = dernierSucces.get(l.source);
      if (!succes || l.debut > succes.debut) anomalies.push(`${l.source} : échec de connexion le ${heure(l.debut)}. ${erreur}`);
    } else if (l.statut === 'erreur') {
      anomalies.push(`${cle} : échec le ${heure(l.debut)}. ${erreur}`);
    } else if (l.statut === 'en_cours' && Date.parse(l.debut) < maintenant - 2 * 3_600_000) {
      anomalies.push(`${cle} : synchronisation bloquée depuis le ${heure(l.debut)}`);
    }
  }

  for (const s of SOURCES) {
    const succes = dernierSucces.get(s);
    if (!succes || Date.parse(succes.debut) < maintenant - 36 * 3_600_000) {
      anomalies.push(`${s} : aucune synchronisation réussie depuis 36 heures${succes ? ` (dernière le ${heure(succes.debut)})` : ''}`);
    }
  }

  // Recalcul des mouvements (toutes les 5 min après une synchronisation réussie)
  const derniereFin = [...dernierSucces.values()].map((l) => l.fin ?? l.debut).sort().at(-1);
  const { data: rafraichi } = await db.from('fin_rafraichissements').select('fait_le').eq('nom', 'mouvements').maybeSingle();
  if (derniereFin && (!rafraichi || Date.parse(rafraichi.fait_le) < Date.parse(derniereFin) - 30 * 60_000)) {
    anomalies.push(`recalcul des mouvements en retard (dernier : ${rafraichi ? heure(rafraichi.fait_le) : 'jamais'})`);
  }

  // Instantané mensuel du 1er
  const aujourdhui = new Date();
  if (aujourdhui.getUTCDate() >= 2) {
    const premier = `${aujourdhui.getUTCFullYear()}-${String(aujourdhui.getUTCMonth() + 1).padStart(2, '0')}-01`;
    const { count } = await db.from('fin_snapshots').select('id', { count: 'exact', head: true }).gte('date_instantane', premier);
    if (!count) anomalies.push(`instantané mensuel du ${premier.split('-').reverse().join('/')} non enregistré`);
  }

  return anomalies;
}

const echapper = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function envoyer(anomalies: string[], test: boolean) {
  const utilisateur = secret('GMAIL_USER');
  const destinataires = (Deno.env.get('ALERT_RECIPIENTS') || DESTINATAIRES_PAR_DEFAUT).split(',').map((a) => a.trim()).filter(Boolean);
  const transport = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: utilisateur, pass: secret('GMAIL_APP_PASSWORD') },
  });

  const sujet = test
    ? '[Suivi financier] Test de l\'alerte e-mail'
    : `[Suivi financier] ${anomalies.length} anomalie${anomalies.length > 1 ? 's' : ''} de synchronisation`;
  const intro = test
    ? `Message de test : l'envoi des alertes fonctionne. ${anomalies.length ? 'Anomalies actuelles :' : 'Aucune anomalie actuellement.'}`
    : `La surveillance du suivi financier a détecté ${anomalies.length > 1 ? 'des anomalies' : 'une anomalie'} :`;
  const pied = 'Ce message est envoyé chaque matin tant qu\'une anomalie persiste.';

  compterAppel('gmail');
  await transport.sendMail({
    from: `Suivi financier <${utilisateur}>`,
    to: destinataires.join(', '),
    subject: sujet,
    text: [intro, '', ...anomalies.map((a) => `- ${a}`), '', `Détail : ${LIEN_QUALITE}`, '', pied].join('\n'),
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2028">
<p>${echapper(intro)}</p>
${anomalies.length ? `<ul>${anomalies.map((a) => `<li>${echapper(a)}</li>`).join('')}</ul>` : ''}
<p><a href="${LIEN_QUALITE}" style="color:#30323e;font-weight:bold">Voir la qualité des données</a></p>
<p style="color:#4d4d4d;font-size:12px">${echapper(pied)}</p>
</div>`,
  });
  return destinataires.length;
}

export async function alerter(options: Options) {
  const test = options.test === true;
  await journaliser('alerte', 'email', { test }, async (ex) => {
    const anomalies = await rechercherAnomalies();
    if (!anomalies.length && !test) {
      ex.avertir('aucune anomalie : pas d\'envoi');
      return { recus: 0, enregistres: 0 };
    }
    const n = await envoyer(anomalies, test);
    ex.avertir(`${anomalies.length} anomalie(s), e-mail envoyé à ${n} destinataire(s)`);
    return { recus: anomalies.length, enregistres: n };
  });
  await enregistrerAppels();
}
