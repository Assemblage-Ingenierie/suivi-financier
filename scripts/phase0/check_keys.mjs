// Vérifie que chaque clé de .env.local fonctionne (lecture seule) et affiche les droits accordés.
import { need } from './env.mjs';

const at = await fetch('https://api.airtable.com/v0/meta/bases/app7d0qSY8L7om0Ke/tables', {
  headers: { Authorization: `Bearer ${need('AIRTABLE_TOKEN')}` },
});
console.log('Airtable : HTTP', at.status);

const pk = need('PAYFIT_API_KEY');
const pf = await fetch('https://oauth.payfit.com/introspect', {
  method: 'POST',
  headers: { Authorization: `Bearer ${pk}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ token: pk }),
});
const pj = await pf.json().catch(() => ({}));
console.log('Payfit : HTTP', pf.status, '| active:', pj.active, '| scopes:', pj.scope);

const ev = await fetch('https://www.evoliz.io/api/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  body: JSON.stringify({ public_key: need('EVOLIZ_PUBLIC_KEY'), secret_key: need('EVOLIZ_SECRET_KEY') }),
});
const ej = await ev.json().catch(() => ({}));
console.log('Evoliz : HTTP', ev.status, '| jeton:', Boolean(ej.access_token), '| nb scopes:', ej.scopes?.length, '| admin:', ej.scopes?.includes('admin'));
