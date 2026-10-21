// Phase 0 : liste les tables et champs réels de la base Airtable (lecture seule).
// Doc : https://airtable.com/developers/web/api/get-base-schema
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { need, OUT } from './env.mjs';

const BASE = 'app7d0qSY8L7om0Ke';
const res = await fetch(`https://api.airtable.com/v0/meta/bases/${BASE}/tables`, {
  headers: { Authorization: `Bearer ${need('AIRTABLE_TOKEN')}` },
});
console.log('HTTP', res.status);
const json = await res.json();
if (!res.ok) { console.log(JSON.stringify(json)); process.exit(1); }

mkdirSync(OUT, { recursive: true });
writeFileSync(path.join(OUT, 'airtable_schema.json'), JSON.stringify(json, null, 2));

for (const t of json.tables) {
  console.log(`\n## ${t.name} (${t.id}) — ${t.fields.length} champs`);
  for (const f of t.fields) {
    let extra = '';
    if (f.options?.linkedTableId) extra = ` -> ${json.tables.find(x => x.id === f.options.linkedTableId)?.name}`;
    else if (f.options?.choices) extra = ` [${f.options.choices.map(c => c.name).join(' | ')}]`;
    else if (f.options?.result?.type) extra = ` (=> ${f.options.result.type})`;
    console.log(`- ${f.name} : ${f.type}${extra}`);
  }
}
