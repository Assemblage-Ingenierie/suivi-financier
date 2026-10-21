// Phase 0 : test de la clé Payfit (lecture seule).
// Docs : https://developers.payfit.io/docs/authentication-via-api-key
//        https://developers.payfit.io/reference/get_companyaccountingv2
// Règle n°4 : la réponse contient une ligne par salarié ; on agrège par compte EN MÉMOIRE
// et on n'écrit / n'affiche que les agrégats (aucun nom, aucun contractId).
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { need, OUT } from './env.mjs';

const key = need('PAYFIT_API_KEY');
const H = { Authorization: `Bearer ${key}` };
const months = process.argv.slice(2).length ? process.argv.slice(2) : ['202606'];

const intro = await fetch('https://oauth.payfit.com/introspect', {
  method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: key }),
});
const ij = await intro.json();
console.log('introspect HTTP', intro.status, '| active:', ij.active, '| scopes:', ij.scope, '| champs:', Object.keys(ij).join(','));
const companyId = ij.company_id;
if (!companyId) process.exit(1);

const API = `https://partner-api.payfit.com/companies/${companyId}`;
const co = await fetch(API, { headers: H });
const cj = await co.json();
console.log('company HTTP', co.status, '| pays:', cj.country, '| nbActiveContracts:', cj.nbActiveContracts);

mkdirSync(OUT, { recursive: true });
const result = {};
for (const m of months) {
  const st = await fetch(`${API}/payroll-status?date=${m}`, { headers: H });
  const sj = await st.json();
  const r = await fetch(`${API}/accounting-v2?date=${m}`, { headers: H });
  const body = await r.json();
  if (!r.ok || !Array.isArray(body)) { console.log(m, 'accounting HTTP', r.status, JSON.stringify(body).slice(0, 300)); continue; }
  const agg = {};
  let withName = 0;
  for (const l of body) {
    if (l.employeeFullName) withName++;
    const a = (agg[l.accountId] ??= { accountName: l.accountName, debit: 0, credit: 0, lignes: 0 });
    a.debit += l.debit ?? 0; a.credit += l.credit ?? 0; a.lignes++;
  }
  const dates = [...new Set(body.map(l => l.operationDate))];
  console.log(`\n${m} | statut paie: ${sj.status} | ${body.length} lignes (${withName} nominatives) | dates: ${dates.join(',')} | champs: ${Object.keys(body[0] ?? {}).join(',')}`);
  for (const [acc, a] of Object.entries(agg).sort()) {
    console.log(`  ${acc.padEnd(9)} ${a.accountName.slice(0, 40).padEnd(40)} D ${a.debit.toFixed(2).padStart(10)}  C ${a.credit.toFixed(2).padStart(10)}  (${a.lignes} l.)`);
  }
  result[m] = { status: sj.status, agg };
}
writeFileSync(path.join(OUT, 'payfit_agregats.json'), JSON.stringify(result, null, 1));
