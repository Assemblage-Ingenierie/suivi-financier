// Synchronisation Evoliz (lecture seule).
// Doc : https://www.evoliz.io/documentation (spec OpenAPI v1.59)
// - POST /api/login {public_key, secret_key} -> access_token (20 min)
// - GET /api/v1/companies/{companyid}/<ressource>?page=&per_page=100 -> {data, meta}
// - toujours period=custom&date_min&date_max, sinon Evoliz applique la période par défaut du compte
// - 100 requêtes/minute au total -> 650 ms entre deux appels
import {
  db, exercice, fetchJson, jour, journaliser, marquerAbsents, nombre, Options, pause, secret,
  supprimerNonRevus, upsert,
} from './common.ts';

const BASE = 'https://www.evoliz.io';
// Comptes de personnel : opérations bancaires agrégées, jamais stockées une à une (règle n°4).
const COMPTE_PERSONNEL = /^(42|641|645|647)/;
const normaliserCompte = (c: unknown) => (c == null ? null : String(c).replace(/\s+/g, ''));

class Evoliz {
  private constructor(private token: string, private api: string) {}

  static async connecter() {
    const r = await fetchJson(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ public_key: secret('EVOLIZ_PUBLIC_KEY'), secret_key: secret('EVOLIZ_SECRET_KEY') }),
    }, 'Evoliz login');
    if (!r?.access_token) throw new Error('Evoliz login : pas de jeton dans la réponse');
    // Identifiant société = première partie du numéro client affiché (ex. 12345-67890 -> 12345)
    const societe = secret('EVOLIZ_COMPANY_ID').split('-')[0].trim();
    return new Evoliz(r.access_token, `${BASE}/api/v1/companies/${societe}`);
  }

  // Lit toutes les pages. Le tri par défaut d'Evoliz (date puis numéro) n'est pas stable : un document peut
  // changer de page en cours de lecture. On trie donc par identifiant quand la doc le permet (sort_by),
  // on dédoublonne, et on compare au total annoncé par Evoliz (meta.total).
  async tout(ressource: string, cle: string, params: Record<string, string> = {}, triParId = true) {
    const parId = new Map<unknown, any>();
    let total: number | null = null, recus = 0;
    for (let page = 1; ; page++) {
      const qs = new URLSearchParams({ per_page: '100', page: String(page), ...params });
      if (triParId) { qs.set('sort_by', cle); qs.set('order', 'asc'); }
      const j = await fetchJson(`${this.api}/${ressource}?${qs}`, {
        headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json' },
      }, `Evoliz ${ressource}`);
      await pause(650);
      total ??= nombre(j?.meta?.total);
      for (const x of j?.data ?? []) { parId.set(x[cle], x); recus++; }
      if (!j?.meta || page >= (j.meta.last_page ?? 1)) break;
    }
    const data = [...parId.values()];
    const anomalies: string[] = [];
    if (recus !== data.length) anomalies.push(`${recus - data.length} doublons reçus de l'API (dédoublonnés)`);
    if (total !== null && total !== data.length) anomalies.push(`${data.length} documents distincts pour ${total} annoncés par Evoliz`);
    return { data, anomalies };
  }
}

const devise = (d: any) => d.document_currency?.code ?? d.default_currency?.code ?? 'EUR';

const factureVersLigne = (f: any, vu_le: string) => ({
  invoiceid: f.invoiceid,
  document_number: f.document_number,
  typedoc: f.typedoc ?? null,
  documentdate: f.documentdate,
  duedate: jour(f.duedate),
  statut: f.status ?? null,
  client_id: f.client?.clientid ?? null,
  client_code: f.client?.code ?? null,
  client_nom: f.client?.name ?? null,
  devise: devise(f),
  taux_conversion: nombre(f.document_currency?.conversion) ?? 1,
  total_ht: f.total?.vat_exclude ?? 0,
  total_tva: nombre(f.total?.vat),
  total_ttc: nombre(f.total?.vat_include),
  montant_regle: nombre(f.total?.paid),
  reste_a_regler: nombre(f.total?.net_to_pay),
  total_ht_devise: nombre(f.currency_total?.vat_exclude),
  raw: f,
  vu_le,
  absent_depuis: null,
});

export async function syncEvoliz(opts: Options) {
  const auj = new Date();
  const min = (opts.date_min as string) ?? exercice(auj, -1).debut;
  const max = (opts.date_max as string) ?? exercice(auj).fin;
  const demandees = (opts.ressources as string[] | undefined) ?? [
    'referentiel', 'banques', 'factures', 'avoirs', 'achats', 'avoirs_fournisseurs', 'paiements',
    'operations_bancaires',
  ];
  const fenetre = { period: 'custom', date_min: min, date_max: max };
  const params = { date_min: min, date_max: max };
  const ev = await Evoliz.connecter();

  const run = (nom: string, fn: Parameters<typeof journaliser>[3]) =>
    demandees.includes(nom) ? journaliser('evoliz', nom, params, fn) : Promise.resolve();

  await run('referentiel', async (ex) => {
    const types: [string, string][] = [
      ['classification_vente', 'sale-classifications'],
      ['classification_achat', 'purchase-classifications'],
      ['affectation_vente', 'sale-affectations'],
      ['affectation_achat', 'purchase-affectations'],
    ];
    let n = 0;
    for (const [type, ressource] of types) {
      const { data, anomalies } = await ev.tout(ressource, type.startsWith('classification') ? 'classificationid' : 'affectationid', {}, false);
      anomalies.forEach((a) => ex.avertir(`${ressource} : ${a}`));
      n += await upsert('fin_raw_evoliz_referentiel', data.map((x) => ({
        type,
        id: x.classificationid ?? x.affectationid,
        code: x.code ?? null,
        libelle: x.label ?? null,
        compte: normaliserCompte(x.account?.code ?? x.account),
        compte_tva: normaliserCompte(x.vataccount?.code),
        taux: nombre(x.rate),
        actif: x.enabled ?? null,
        raw: x,
        vu_le: ex.debut,
        absent_depuis: null,
      })), 'type,id');
    }
    return { recus: n, enregistres: n, absents: await marquerAbsents('fin_raw_evoliz_referentiel', ex.debut) };
  });

  await run('banques', async (ex) => {
    const { data, anomalies } = await ev.tout('banks', 'bankid', {}, false);
    anomalies.forEach((a) => ex.avertir(a));
    // Les coordonnées bancaires (IBAN, RIB, BIC) ne sont pas conservées.
    const lignes = data.map((b) => {
      const { iban: _i, rib: _r, bic: _b, ...raw } = b;
      return {
        bankid: b.bankid,
        libelle: b.label ?? null,
        nom_banque: b['bank-name'] ?? null,
        compte: normaliserCompte(b['account-code']),
        journal: b['journal-code'] ?? null,
        actif: b.enabled ?? null,
        solde: nombre(b.balance),
        date_solde: jour(b['balance-date']),
        raw,
        vu_le: ex.debut,
        absent_depuis: null,
      };
    });
    const n = await upsert('fin_raw_evoliz_banques', lignes, 'bankid');
    await upsert('fin_raw_evoliz_soldes_bancaires', lignes
      .filter((l) => l.date_solde && l.solde !== null)
      .map((l) => ({ bankid: l.bankid, date_solde: l.date_solde, solde: l.solde, releve_le: ex.debut })), 'bankid,date_solde');
    return { recus: data.length, enregistres: n, absents: await marquerAbsents('fin_raw_evoliz_banques', ex.debut) };
  });

  await run('factures', async (ex) => {
    const { data, anomalies } = await ev.tout('invoices', 'invoiceid', fenetre);
    anomalies.forEach((a) => ex.avertir(a));
    const n = await upsert('fin_raw_evoliz_factures', data.map((f) => factureVersLigne(f, ex.debut)), 'invoiceid');
    const absents = await marquerAbsents('fin_raw_evoliz_factures', ex.debut, { colonne: 'documentdate', min, max });
    return { recus: data.length, enregistres: n, absents };
  });

  await run('avoirs', async (ex) => {
    const { data, anomalies } = await ev.tout('credits', 'creditid', fenetre, false);
    anomalies.forEach((a) => ex.avertir(a));
    const n = await upsert('fin_raw_evoliz_avoirs', data.map((c) => ({
      creditid: c.creditid,
      document_number: c.document_number,
      documentdate: c.documentdate,
      facture_origine: c.invoice_ref ?? null,
      date_facture_origine: jour(c.invoice_ref_date),
      statut: c.status ?? null,
      client_id: c.client?.clientid ?? null,
      client_code: c.client?.code ?? null,
      client_nom: c.client?.name ?? null,
      devise: devise(c),
      taux_conversion: nombre(c.document_currency?.conversion) ?? 1,
      total_ht: c.total?.vat_exclude ?? 0,
      total_tva: nombre(c.total?.vat),
      total_ttc: nombre(c.total?.vat_include),
      montant_regle: nombre(c.total?.paid),
      reste_a_regler: nombre(c.total?.net_to_pay),
      raw: c,
      vu_le: ex.debut,
      absent_depuis: null,
    })), 'creditid');
    const absents = await marquerAbsents('fin_raw_evoliz_avoirs', ex.debut, { colonne: 'documentdate', min, max });
    return { recus: data.length, enregistres: n, absents };
  });

  await run('achats', async (ex) => {
    const { data, anomalies } = await ev.tout('buys', 'buyid', fenetre);
    anomalies.forEach((a) => ex.avertir(a));
    const n = await upsert('fin_raw_evoliz_achats', data.map((b) => ({
      buyid: b.buyid,
      document_number: b.document_number,
      documentdate: b.documentdate,
      duedate: jour(b.duedate),
      statut: b.status ?? null,
      fournisseur_id: b.supplier?.supplierid ?? null,
      fournisseur_nom: b.supplier?.name ?? null,
      libelle: b.label ?? null,
      total_ht: b.total?.vat_exclude ?? 0,
      total_tva: nombre(b.total?.vat),
      total_ttc: nombre(b.total?.vat_include),
      montant_regle: nombre(b.total?.paid),
      reste_a_regler: nombre(b.total?.net_to_pay),
      date_debut_periode: jour(b.startdate),
      date_fin_periode: jour(b.enddate),
      raw: b,
      vu_le: ex.debut,
      absent_depuis: null,
    })), 'buyid');
    const brouillons = data.filter((b) => b.status === 'filled').length;
    if (brouillons) ex.avertir(`${brouillons} achats en brouillon (exclus du réalisé)`);
    const absents = await marquerAbsents('fin_raw_evoliz_achats', ex.debut, { colonne: 'documentdate', min, max });
    return { recus: data.length, enregistres: n, absents };
  });

  await run('avoirs_fournisseurs', async (ex) => {
    const { data, anomalies } = await ev.tout('supplier-credits', 'supplier_creditid', fenetre, false);
    anomalies.forEach((a) => ex.avertir(a));
    const n = await upsert('fin_raw_evoliz_avoirs_fournisseurs', data.map((c) => ({
      supplier_creditid: c.supplier_creditid,
      document_number: c.document_number,
      documentdate: c.documentdate,
      statut: c.status ?? null,
      fournisseur_id: c.supplier?.supplierid ?? null,
      fournisseur_nom: c.supplier?.name ?? null,
      libelle: c.label ?? null,
      total_ht: c.total?.vat_exclude ?? 0,
      total_tva: nombre(c.total?.vat),
      total_ttc: nombre(c.total?.vat_include),
      raw: c,
      vu_le: ex.debut,
      absent_depuis: null,
    })), 'supplier_creditid');
    const absents = await marquerAbsents('fin_raw_evoliz_avoirs_fournisseurs', ex.debut, { colonne: 'documentdate', min, max });
    return { recus: data.length, enregistres: n, absents };
  });

  await run('paiements', async (ex) => {
    const { data, anomalies } = await ev.tout('payments', 'paymentid', fenetre);
    anomalies.forEach((a) => ex.avertir(a));
    const n = await upsert('fin_raw_evoliz_paiements', data.map((p) => {
      const d = p.document ?? {};
      return {
        paymentid: p.paymentid,
        paydate: p.paydate,
        type_document: d.invoiceid ? 'facture' : d.creditid ? 'avoir' : d.advanceid ? 'acompte' : null,
        document_id: d.invoiceid ?? d.creditid ?? d.advanceid ?? null,
        document_number: d.document_number ?? null,
        client_id: p.client?.clientid ?? null,
        client_nom: p.client?.name ?? null,
        montant: p.amount ?? 0,
        montant_devise: nombre(p.currency_amount),
        raw: p,
        vu_le: ex.debut,
        absent_depuis: null,
      };
    }), 'paymentid');
    const absents = await marquerAbsents('fin_raw_evoliz_paiements', ex.debut, { colonne: 'paydate', min, max });
    return { recus: data.length, enregistres: n, absents };
  });

  await run('operations_bancaires', async (ex) => {
    // Comptes des affectations (référentiel déjà synchronisé) pour repérer les opérations de personnel.
    const { data: refs, error } = await db.from('fin_raw_evoliz_referentiel')
      .select('type, id, code, compte').in('type', ['affectation_achat', 'affectation_vente']);
    if (error) throw new Error(`référentiel : ${error.message}`);
    const affectation = new Map(refs!.map((r) => [`${r.type === 'affectation_achat' ? 'purchase' : 'sale'}-affectation:${r.id}`, r]));

    const { data, anomalies } = await ev.tout('bank-items', 'bank_itemid', fenetre);
    anomalies.forEach((a) => ex.avertir(a));
    const lignes: Record<string, unknown>[] = [];
    const personnel = new Map<string, { date_operation: string; bank_id: number; affectation_code: string; compte: string; montant: number; nb_operations: number }>();
    for (const b of data) {
      const elements = (b.matched_elements ?? []) as { type: string; id: number }[];
      const perso = elements.map((e) => affectation.get(`${e.type}:${e.id}`))
        .find((r) => r && COMPTE_PERSONNEL.test(r.compte ?? ''));
      if (perso) {
        const cle = `${b.date}|${b.bank?.bankid}|${perso.code}`;
        const agg = personnel.get(cle) ?? {
          date_operation: b.date, bank_id: b.bank?.bankid, affectation_code: perso.code ?? String(perso.id),
          compte: perso.compte ?? '', montant: 0, nb_operations: 0,
        };
        agg.montant = Math.round((agg.montant + (b.amount ?? 0)) * 100) / 100;
        agg.nb_operations++;
        personnel.set(cle, agg);
        if (elements.length > 1) ex.avertir(`opération ${b.bank_itemid} : plusieurs éléments rapprochés, affectée en totalité à ${perso.code}`);
        continue;
      }
      lignes.push({
        bank_itemid: b.bank_itemid,
        bank_id: b.bank?.bankid,
        date_operation: b.date,
        montant: b.amount ?? 0,
        libelle: b.label ?? null,
        rapprochee: b.matched ?? null,
        elements: elements,
        raw: b,
        vu_le: ex.debut,
        absent_depuis: null,
      });
    }
    const n = await upsert('fin_raw_evoliz_operations_bancaires', lignes, 'bank_itemid');
    const np = await upsert('fin_raw_evoliz_operations_personnel',
      [...personnel.values()].map((p) => ({ ...p, vu_le: ex.debut })), 'date_operation,bank_id,affectation_code');
    await supprimerNonRevus('fin_raw_evoliz_operations_personnel', ex.debut, { colonne: 'date_operation', min, max });
    const absents = await marquerAbsents('fin_raw_evoliz_operations_bancaires', ex.debut, { colonne: 'date_operation', min, max });
    ex.avertir(`${data.length - lignes.length} opérations de personnel agrégées en ${np} lignes`);
    return { recus: data.length, enregistres: n + np, absents };
  });
}
