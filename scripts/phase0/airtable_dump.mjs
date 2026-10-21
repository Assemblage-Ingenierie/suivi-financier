// Phase 0 : télécharge les enregistrements des tables utiles (lecture seule) dans out/.
// Doc : https://airtable.com/developers/web/api/list-records (pageSize max 100, pagination par "offset", 5 req/s)
// La table Collaborateur n'est PAS téléchargée : elle contient un coût individuel (règle n°4).
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { need, OUT } from './env.mjs';

const BASE = 'app7d0qSY8L7om0Ke';
const TABLES = {
  Affaire: ['Affaire', 'Clef', 'Pôle', 'Etat interne', 'Contrat', 'Marché PI', 'CA global', 'RAF AI', 'Total devis',
    'Total devis accepté', 'Date démarrage', 'Estim. date fin', 'Type Frais', 'Frais Remboursable', 'Frais GF',
    'Facture liée', 'Devis lié', 'ST/CT', 'Client', 'Macro Affaire', 'Code MOA/Pays', 'Délai paiement moyen', '25/26 CA', '26/27 CA'],
  Devis: ['Devis n°', 'Objet', 'Client', 'Date devis', 'Total HT', 'Total TVA', 'Etat', 'Date Etat', 'Affaire liée',
    'Facture liée', 'Total facturé', 'RAF Devis', 'Exclure devis', 'N° devis externe', 'Clef'],
  Facture: ['Facture n°', 'Objet', 'Total HT', 'Total TVA', 'Date facture', 'Annulé', 'Client', 'Code client', 'Affaire liée',
    'Clef', 'Pôle', 'Exercice', 'Pays', ' Total réglé', 'Date d\'échéance', 'Paiement', 'Date Paiement', 'Devis lié', 'N° facture externe'],
  Paiement: ['Facture n°', 'Date paiement', 'Client', 'Mode de paiement', 'Total réglé', 'Facture liée'],
  'ST/CT': ['Affaire', 'Entité', 'Rôle CT/ST', 'Montant €', 'Montant autre devise ', 'Date de lettrage', 'Statut de la facture ',
    'Condition de facturation', 'Affaire mère', 'Exercice', 'Numéro du versement', 'Affaire 2'],
  // Tps W : seulement les champs nécessaires à un agrégat par affaire / mois (pas de nom ni matricule).
  'Tps W': ['Jour', 'Code projet', 'Nom du projet', 'Temps travaillé', 'Unité', 'Exercice', 'Affaire (Link)', 'Pôle', 'MM/AA'],
};

const token = need('AIRTABLE_TOKEN');
const sleep = ms => new Promise(r => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

for (const [table, fields] of Object.entries(TABLES)) {
  const records = [];
  let offset;
  do {
    const qs = new URLSearchParams({ pageSize: '100' });
    fields.forEach(f => qs.append('fields[]', f));
    if (offset) qs.set('offset', offset);
    const res = await fetch(`https://api.airtable.com/v0/${BASE}/${encodeURIComponent(table)}?${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = await res.json();
    if (!res.ok) { console.log(table, res.status, JSON.stringify(json)); break; }
    records.push(...json.records);
    offset = json.offset;
    await sleep(220);
  } while (offset);
  writeFileSync(path.join(OUT, `airtable_${table.replace(/\W+/g, '_')}.json`), JSON.stringify(records, null, 1));
  console.log(`${table}: ${records.length} enregistrements`);
}
