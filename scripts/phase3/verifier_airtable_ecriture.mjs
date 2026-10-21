// Vérifie que le jeton Airtable d'écriture (AIRTABLE_TOKEN_ECRITURE) est valide et voit le champ
// « Estim. date fin » de la table Affaire. Lecture seule : aucune donnée n'est modifiée.
// Doc : https://airtable.com/developers/web/api/get-base-schema
import { need } from '../phase0/env.mjs';

const r = await fetch('https://api.airtable.com/v0/meta/bases/app7d0qSY8L7om0Ke/tables', {
  headers: { Authorization: `Bearer ${need('AIRTABLE_TOKEN_ECRITURE')}` },
});
console.log('Statut :', r.status);
if (r.ok) {
  const { tables } = await r.json();
  const affaire = tables.find((t) => t.id === 'tblOT9d8lAnOS50wK');
  const champ = affaire?.fields.find((f) => f.id === 'fld3D56ymGRvrjsQy');
  console.log('Table Affaire :', affaire ? affaire.name : 'introuvable');
  console.log('Champ date de fin :', champ ? `${champ.name} (${champ.type})` : 'introuvable');
}
