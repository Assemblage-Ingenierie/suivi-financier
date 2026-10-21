// Import d'un FEC (fichier des écritures comptables fourni par l'expert-comptable) dans fin_fec.
//
// Usage :   node scripts/import_fec.mjs "FEC 2025-2026.txt" 2025-2026
//
// Variables lues dans .env.local (jamais affichées) :
//   SUPABASE_URL              ex. https://hhkofvbptnrtwbazftlm.supabase.co
//   SUPABASE_FIN_IMPORT_KEY   clé secrète Supabase dédiée (sb_secret_…), nommée « fin_import »
//
// Règle n°4 : les écritures qui touchent un compte de personnel (42x, 641x, 645x, 647x) ou les per diem
// (625300) contiennent des montants individuels (salaires nets nominatifs, versements d'intéressement,
// per diem). Toutes les lignes de ces écritures sont agrégées par journal, date et compte, sans libellé
// ni tiers, AVANT l'envoi : aucune donnée individuelle ne quitte ce poste.
// L'import remplace intégralement les lignes de l'exercice indiqué (idempotent).
import { readFileSync } from 'node:fs';
import { need } from './phase0/env.mjs';

const args = process.argv.slice(2);
const essai = args.includes('--essai'); // calcule et affiche les contrôles sans rien envoyer
const [fichier, exercice] = args.filter((a) => a !== '--essai');
if (!fichier || !/^\d{4}-\d{4}$/.test(exercice ?? '')) {
  console.error('Usage : node scripts/import_fec.mjs <fichier FEC> <exercice AAAA-AAAA> [--essai]');
  process.exit(1);
}

// Lecture : UTF-8 si valide, sinon Latin-1 (les deux se rencontrent selon les logiciels comptables)
const octets = readFileSync(fichier);
let texte;
try { texte = new TextDecoder('utf-8', { fatal: true }).decode(octets); } catch { texte = new TextDecoder('latin1').decode(octets); }
texte = texte.replace(/^﻿/, '');
const lignesTexte = texte.split(/\r?\n/).filter((l) => l.trim());
const sep = lignesTexte[0].includes('\t') ? '\t' : '|';
const entetes = lignesTexte[0].split(sep).map((h) => h.trim());
const col = (nom) => {
  const i = entetes.findIndex((h) => h.toLowerCase() === nom.toLowerCase());
  if (i < 0) throw new Error(`Colonne FEC absente : ${nom}`);
  return i;
};
const C = Object.fromEntries(['JournalCode', 'JournalLib', 'EcritureNum', 'EcritureDate', 'CompteNum', 'CompteLib', 'CompAuxNum',
  'CompAuxLib', 'PieceRef', 'PieceDate', 'EcritureLib', 'Debit', 'Credit', 'EcritureLet', 'DateLet', 'ValidDate', 'Montantdevise',
  'Idevise'].map((n) => [n, col(n)]));

const montant = (s) => (s ? Math.round(parseFloat(s.replace(/\s/g, '').replace(',', '.')) * 100) / 100 : 0);
const date = (s) => (s && /^\d{8}$/.test(s.trim()) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null);
const vide = (s) => (s && s.trim() ? s.trim() : null);

const brutes = lignesTexte.slice(1).map((l) => l.split(sep));
const PERSONNEL = /^(42|641|645|647)|^625300$/;
const ecrituresPersonnel = new Set(
  brutes.filter((c) => PERSONNEL.test(c[C.CompteNum].trim())).map((c) => `${c[C.JournalCode]}|${c[C.EcritureNum]}`),
);

const sortie = [];
const agregats = new Map();
let totalD = 0, totalC = 0;
for (const c of brutes) {
  const d = montant(c[C.Debit]), cr = montant(c[C.Credit]);
  totalD += d; totalC += cr;
  // À-nouveaux (AD) : une seule écriture reprend tout le bilan ; seules ses lignes de personnel sont agrégées
  const aAgreger = c[C.JournalCode].trim() === 'AD'
    ? PERSONNEL.test(c[C.CompteNum].trim())
    : ecrituresPersonnel.has(`${c[C.JournalCode]}|${c[C.EcritureNum]}`);
  if (aAgreger) {
    const cle = `${c[C.JournalCode]}|${c[C.EcritureDate]}|${c[C.CompteNum].trim()}`;
    const a = agregats.get(cle) ?? {
      journal_code: c[C.JournalCode].trim(), journal_lib: vide(c[C.JournalLib]), ecriture_num: 'AGREGE',
      ecriture_date: date(c[C.EcritureDate]), compte_num: c[C.CompteNum].trim(), compte_lib: vide(c[C.CompteLib]),
      comp_aux_num: null, comp_aux_lib: null, piece_ref: null, piece_date: null,
      ecriture_lib: 'Écritures de personnel agrégées (journal, date, compte)', debit: 0, credit: 0,
      ecriture_let: null, date_let: null, valid_date: date(c[C.ValidDate]), montant_devise: null, idevise: null, agrege: true,
    };
    a.debit = Math.round((a.debit + d) * 100) / 100;
    a.credit = Math.round((a.credit + cr) * 100) / 100;
    agregats.set(cle, a);
    continue;
  }
  sortie.push({
    journal_code: c[C.JournalCode].trim(), journal_lib: vide(c[C.JournalLib]), ecriture_num: vide(c[C.EcritureNum]),
    ecriture_date: date(c[C.EcritureDate]), compte_num: c[C.CompteNum].trim(), compte_lib: vide(c[C.CompteLib]),
    comp_aux_num: vide(c[C.CompAuxNum]), comp_aux_lib: vide(c[C.CompAuxLib]), piece_ref: vide(c[C.PieceRef]),
    piece_date: date(c[C.PieceDate]), ecriture_lib: vide(c[C.EcritureLib]), debit: d, credit: cr,
    ecriture_let: vide(c[C.EcritureLet]), date_let: date(c[C.DateLet]), valid_date: date(c[C.ValidDate]),
    montant_devise: c[C.Montantdevise]?.trim() ? montant(c[C.Montantdevise]) : null, idevise: vide(c[C.Idevise]), agrege: false,
  });
}
const lignes = [...sortie, ...agregats.values()].map((l, i) => ({ exercice, ligne: i + 1, ...l }));

// Contrôles avant envoi
const resultat = lignes.filter((l) => /^[67]/.test(l.compte_num) && l.journal_code !== 'AD')
  .reduce((s, l) => s + l.credit - l.debit, 0);
console.log(`Fichier : ${brutes.length} lignes, débit ${totalD.toFixed(2)}, crédit ${totalC.toFixed(2)}`);
console.log(`Écritures de personnel agrégées : ${ecrituresPersonnel.size} écritures -> ${agregats.size} lignes`);
console.log(`Lignes à importer : ${lignes.length} | résultat (classes 6 et 7, hors à-nouveaux) : ${resultat.toFixed(2)}`);
if (Math.abs(totalD - totalC) > 0.01) { console.error('FEC déséquilibré : import annulé'); process.exit(1); }
const nominatives = lignes.filter((l) => PERSONNEL.test(l.compte_num) && !l.agrege).length;
if (nominatives) { console.error(`${nominatives} lignes de personnel non agrégées : import annulé`); process.exit(1); }
if (essai) { console.log('Mode essai : rien n\'a été envoyé.'); process.exit(0); }

// Remplacement de l'exercice
const URL_SB = need('SUPABASE_URL').replace(/\/$/, '');
const CLE = need('SUPABASE_FIN_IMPORT_KEY');
const H = { apikey: CLE, 'Content-Type': 'application/json' };
const del = await fetch(`${URL_SB}/rest/v1/fin_fec?exercice=eq.${exercice}`, { method: 'DELETE', headers: H });
if (!del.ok) { console.error('Suppression :', del.status, await del.text()); process.exit(1); }
for (let i = 0; i < lignes.length; i += 1000) {
  const r = await fetch(`${URL_SB}/rest/v1/fin_fec`, {
    method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify(lignes.slice(i, i + 1000)),
  });
  if (!r.ok) { console.error(`Lot ${i} :`, r.status, (await r.text()).slice(0, 300)); process.exit(1); }
}
console.log(`Import terminé : ${lignes.length} lignes pour l'exercice ${exercice}.`);
