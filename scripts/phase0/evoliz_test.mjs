// Phase 0 : test de l'API Evoliz (lecture seule, GET uniquement après le login).
// Doc : https://www.evoliz.io/documentation (spec https://www.evoliz.io/api-docs/api-docs.yaml, v1.59)
// - POST /api/login {public_key, secret_key} -> access_token (20 min)
// - pagination : page / per_page (max 100), réponse {data, links, meta}
// - toujours passer period=custom + date_min/date_max (sinon période par défaut du compte)
// - limite globale 100 requêtes/minute -> pause entre les appels
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { need, OUT } from './env.mjs';

const BASE = 'https://www.evoliz.io';
const sleep = ms => new Promise(r => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

const login = await fetch(`${BASE}/api/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  body: JSON.stringify({ public_key: need('EVOLIZ_PUBLIC_KEY'), secret_key: need('EVOLIZ_SECRET_KEY') }),
});
const lj = await login.json();
console.log('login HTTP', login.status, '| expires_at:', lj.expires_at, '| scopes:', JSON.stringify(lj.scopes));
if (!lj.access_token) { console.log(JSON.stringify(lj).slice(0, 300)); process.exit(1); }
const H = { Authorization: `Bearer ${lj.access_token}`, Accept: 'application/json' };

// Identifiant société : la doc indique un entier (« première partie » du n° client affiché).
const rawCid = need('EVOLIZ_COMPANY_ID');
const cid = rawCid.split('-')[0];
console.log('company id : format', rawCid.replace(/\d/g, '9'), '-> partie utilisée', cid.replace(/\d/g, '9'));
const API = `${BASE}/api/v1/companies/${cid}`;

async function getAll(resource, params = {}) {
  const out = [];
  for (let page = 1; ; page++) {
    const qs = new URLSearchParams({ per_page: '100', page: String(page), ...params });
    const r = await fetch(`${API}/${resource}?${qs}`, { headers: H });
    await sleep(700);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { console.log(`  ${resource} HTTP ${r.status}`, JSON.stringify(j).slice(0, 300)); return null; }
    out.push(...(j.data ?? []));
    if (!j.meta || page >= j.meta.last_page) {
      if (page === 1) console.log(`  ${resource}: meta=${JSON.stringify(j.meta ?? null)?.slice(0, 200)}`);
      return Object.assign(out, { meta: j.meta });
    }
  }
}
const save = (name, data) => writeFileSync(path.join(OUT, `evoliz_${name}.json`), JSON.stringify(data, null, 1));
const EX = { period: 'custom', date_min: '2025-07-01', date_max: '2026-06-30' };

// 1. Référentiels
for (const res of ['sale-classifications', 'purchase-classifications', 'sale-affectations', 'purchase-affectations', 'banks']) {
  const d = await getAll(res);
  if (!d) continue;
  save(res, d);
  console.log(`\n## ${res} : ${d.length}` + (d.meta?.['balance-total'] !== undefined ? ` | balance-total ${d.meta['balance-total']}` : ''));
  for (const x of d) {
    if (res === 'banks') console.log(`  ${x.bankid} ${x.label} | compte ${x['account-code']} | journal ${x['journal-code']} | solde ${x.balance} au ${x['balance-date']} | actif ${x.enabled}`);
    else console.log(`  ${x.classificationid ?? x.affectationid} ${String(x.code).padEnd(12)} ${String(x.label).slice(0, 40).padEnd(40)} -> ${x.account?.code ?? '?'}${x.vataccount ? ' / TVA ' + x.vataccount.code : ''}${x.rate !== undefined ? ' / taux ' + x.rate : ''}${x.enabled === false ? ' (inactif)' : ''}`);
  }
}

// 2. Documents de l'exercice 2025-2026
for (const res of ['invoices', 'credits', 'buys', 'supplier-credits', 'payments', 'bank-items']) {
  const d = await getAll(res, EX);
  if (!d) continue;
  save(`${res}_2025-2026`, d);
  console.log(`\n## ${res} 2025-2026 : ${d.length} documents | champs : ${Object.keys(d[0] ?? {}).join(',')}`);
}
