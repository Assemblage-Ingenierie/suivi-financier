// Synchronisation Airtable (lecture seule) : affaires, factures (rattachement facture -> affaire),
// temps passé agrégé. La table ST/CT n'est pas utilisée (décision du 20/10/2026) et la table
// Collaborateur n'est jamais lue (coût individuel, règle n°4).
// Doc : https://airtable.com/developers/web/api/get-base-schema
//       https://airtable.com/developers/web/api/list-records (100 par page, pagination par offset, 5 req/s)
import {
  exercice, fetchJson, jour, journaliser, marquerAbsents, nombre, Options, pause, secret, supprimerNonRevus,
  upsert,
} from './common.ts';

const BASE_ID = 'app7d0qSY8L7om0Ke';
const DEBUT_HISTORIQUE = '2024-07-01';

const CHAMPS_AFFAIRE = [
  'Affaire', 'Clef', 'Pôle', 'Etat interne', 'Contrat', 'Client', 'Marché PI', 'Frais GF', 'Frais Remboursable',
  'Type Frais', 'Date démarrage', 'Estim. date fin', 'Macro Affaire', 'Code MOA/Pays', 'Date de création',
];
// Facturation prévue (cahier des charges 7.1.4) : un montant et l'exercice auquel il s'applique (choix « 26/27 »…).
const CHAMP_PREVISION_MONTANT = 'Facturation prévue';
const CHAMP_PREVISION_EXERCICE = 'Exercice facturation prévue';
const CHAMPS_FACTURE = ['Facture n°', 'Total HT', 'Total TVA', 'Date facture', 'Annulé', 'Affaire liée', 'Client', "Date d'échéance"];
const CHAMPS_TEMPS = ['Jour', 'Temps travaillé', 'Unité', 'Affaire (Link)'];

const texte = (v: unknown) => (v == null ? null : Array.isArray(v) ? v.join(', ') : String(v));

export async function syncAirtable(_opts: Options) {
  const H = { Authorization: `Bearer ${secret('AIRTABLE_TOKEN')}` };

  const schema = await fetchJson(`https://api.airtable.com/v0/meta/bases/${BASE_ID}/tables`, { headers: H }, 'Airtable schéma');
  const champsExistants = new Map<string, Set<string>>(
    schema.tables.map((t: any) => [t.name, new Set(t.fields.map((f: any) => f.name))]),
  );

  async function lister(table: string, champs: string[], formule?: string) {
    const enregistrements: any[] = [];
    let offset: string | undefined;
    do {
      const qs = new URLSearchParams({ pageSize: '100' });
      champs.forEach((c) => qs.append('fields[]', c));
      if (formule) qs.set('filterByFormula', formule);
      if (offset) qs.set('offset', offset);
      const j = await fetchJson(`https://api.airtable.com/v0/${BASE_ID}/${encodeURIComponent(table)}?${qs}`, { headers: H }, `Airtable ${table}`);
      enregistrements.push(...j.records);
      offset = j.offset;
      await pause(220);
    } while (offset);
    return enregistrements;
  }

  // Ne demande que les champs qui existent encore (un champ renommé fait échouer toute la requête).
  function champsDisponibles(table: string, voulus: string[], ex: { avertir(m: string): void }, optionnels: string[] = []) {
    const existants = champsExistants.get(table);
    if (!existants) throw new Error(`table Airtable introuvable : ${table}`);
    const manquants = voulus.filter((c) => !existants.has(c));
    if (manquants.length) ex.avertir(`${table} : champs absents ${manquants.join(', ')}`);
    return [...voulus.filter((c) => existants.has(c)), ...optionnels.filter((c) => existants.has(c))];
  }

  await journaliser('airtable', 'affaires', {}, async (ex) => {
    const champsPrevision = [CHAMP_PREVISION_MONTANT, CHAMP_PREVISION_EXERCICE];
    const previsionDisponible = champsPrevision.every((c) => champsExistants.get('Affaire')?.has(c));
    const recs = await lister('Affaire', champsDisponibles('Affaire', CHAMPS_AFFAIRE, ex, champsPrevision));
    const n = await upsert('fin_raw_airtable_affaires', recs.map((r) => {
      const f = r.fields;
      return {
        record_id: r.id,
        clef: texte(f['Clef']),
        nom: texte(f['Affaire']),
        pole: texte(f['Pôle']),
        etat_interne: texte(f['Etat interne']),
        contrat: texte(f['Contrat']),
        client: texte(f['Client']),
        marche_pi: nombre(f['Marché PI']),
        frais_gf: nombre(f['Frais GF']),
        frais_remboursable: nombre(f['Frais Remboursable']),
        type_frais: texte(f['Type Frais']),
        date_demarrage: jour(f['Date démarrage']),
        date_fin_estimee: jour(f['Estim. date fin']),
        champs: f,
        vu_le: ex.debut,
        absent_depuis: null,
      };
    }), 'record_id');

    // Une ligne par affaire dont le montant ET l'exercice sont renseignés (0 est une valeur saisie : « rien de prévu »).
    const previsions: Record<string, unknown>[] = [];
    let sansExercice = 0;
    for (const r of recs) {
      const montant = nombre(r.fields[CHAMP_PREVISION_MONTANT]);
      if (montant === null) continue;
      const m = texte(r.fields[CHAMP_PREVISION_EXERCICE])?.match(/^(\d{2})\/(\d{2})$/);
      if (!m) { sansExercice++; continue; }
      previsions.push({
        affaire_record_id: r.id, exercice: `20${m[1]}-20${m[2]}`, montant,
        champ_source: `${CHAMP_PREVISION_MONTANT} (${m[0]})`, vu_le: ex.debut,
      });
    }
    await upsert('fin_raw_airtable_previsions', previsions, 'affaire_record_id,exercice');
    await supprimerNonRevus('fin_raw_airtable_previsions', ex.debut, { colonne: 'exercice', min: '0000', max: '9999' });
    if (!previsionDisponible) ex.avertir(`champs « ${CHAMP_PREVISION_MONTANT} » et « ${CHAMP_PREVISION_EXERCICE} » absents de la table Affaire`);
    else ex.avertir(`${previsions.length} prévisions de facturation lues`);
    if (sansExercice) ex.avertir(`${sansExercice} affaires ont une facturation prévue sans exercice : ignorées`);
    return { recus: recs.length, enregistres: n, absents: await marquerAbsents('fin_raw_airtable_affaires', ex.debut) };
  });

  await journaliser('airtable', 'factures', {}, async (ex) => {
    const recs = await lister('Facture', champsDisponibles('Facture', CHAMPS_FACTURE, ex));
    const n = await upsert('fin_raw_airtable_factures', recs.map((r) => {
      const f = r.fields;
      return {
        record_id: r.id,
        numero: texte(f['Facture n°'])?.trim() ?? null,
        date_facture: jour(f['Date facture']),
        total_ht: nombre(f['Total HT']),
        total_tva: nombre(f['Total TVA']),
        annule: f['Annulé'] === 'Annulé',
        affaire_ids: f['Affaire liée'] ?? null,
        champs: f,
        vu_le: ex.debut,
        absent_depuis: null,
      };
    }), 'record_id');
    return { recus: recs.length, enregistres: n, absents: await marquerAbsents('fin_raw_airtable_factures', ex.debut) };
  });

  // Temps passé : uniquement les exercices depuis juillet 2024, agrégés par affaire / mois / unité.
  await journaliser('airtable', 'temps', { depuis: DEBUT_HISTORIQUE }, async (ex) => {
    const exercices: string[] = [];
    for (let d = new Date(`${DEBUT_HISTORIQUE}T00:00:00Z`); d <= new Date(); d.setUTCFullYear(d.getUTCFullYear() + 1)) {
      exercices.push(exercice(d).court);
    }
    const formule = `OR(${exercices.map((e) => `{Exercice}='${e}'`).join(',')})`;
    const recs = await lister('Tps W', champsDisponibles('Tps W', CHAMPS_TEMPS, ex), formule);

    const agg = new Map<string, { affaire_record_id: string; mois: string; unite: string; temps: number; nb_saisies: number }>();
    let sansAffaire = 0, multiAffaires = 0, sansDate = 0;
    for (const r of recs) {
      const f = r.fields;
      const affaires: string[] = f['Affaire (Link)'] ?? [];
      const j = jour(f['Jour']);
      const t = nombre(f['Temps travaillé']);
      if (!affaires.length) { sansAffaire++; continue; }
      if (!j) { sansDate++; continue; }
      if (t === null) continue;
      if (affaires.length > 1) multiAffaires++;
      const mois = `${j.slice(0, 7)}-01`;
      const unite = texte(f['Unité']) ?? 'inconnue';
      const cle = `${affaires[0]}|${mois}|${unite}`;
      const a = agg.get(cle) ?? { affaire_record_id: affaires[0], mois, unite, temps: 0, nb_saisies: 0 };
      a.temps += t;
      a.nb_saisies++;
      agg.set(cle, a);
    }
    if (sansAffaire) ex.avertir(`${sansAffaire} saisies de temps sans affaire ignorées`);
    if (sansDate) ex.avertir(`${sansDate} saisies de temps sans date ignorées`);
    if (multiAffaires) ex.avertir(`${multiAffaires} saisies liées à plusieurs affaires : rattachées à la première`);

    const n = await upsert('fin_raw_airtable_temps', [...agg.values()].map((a) => ({
      ...a, temps: Math.round(a.temps * 1000) / 1000, vu_le: ex.debut,
    })), 'affaire_record_id,mois,unite');
    const supprimes = await supprimerNonRevus('fin_raw_airtable_temps', ex.debut, {
      colonne: 'mois', min: DEBUT_HISTORIQUE, max: '2999-12-31',
    });
    return { recus: recs.length, enregistres: n, absents: supprimes };
  });
}
