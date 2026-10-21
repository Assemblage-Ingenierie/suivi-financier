// Synchronisation Payfit : journal de paie comptable, agrégé par mois et par compte.
// Doc : https://developers.payfit.io/docs/authentication-via-api-key
//       https://developers.payfit.io/reference/get_companypayrollstatus
//       https://developers.payfit.io/reference/get_companyaccountingv2
// Règle n°4 : l'API renvoie une ligne par salarié ; l'agrégation se fait en mémoire et seuls
// les totaux par compte sont écrits. employeeFullName, contractId et analyticCodes ne sont jamais stockés.
import { db, fetchJson, journaliser, Options, pause, secret, upsert } from './common.ts';

const DEBUT_HISTORIQUE = '2024-07';

function moisEntre(depuis: string, jusqua: string): string[] {
  const res: string[] = [];
  let [a, m] = depuis.split('-').map(Number);
  const [af, mf] = jusqua.split('-').map(Number);
  while (a < af || (a === af && m <= mf)) {
    res.push(`${a}-${String(m).padStart(2, '0')}`);
    if (++m > 12) { m = 1; a++; }
  }
  return res;
}

export async function syncPayfit(opts: Options) {
  const cle = secret('PAYFIT_API_KEY');
  const H = { Authorization: `Bearer ${cle}` };
  const auj = new Date();
  const moisCourant = `${auj.getUTCFullYear()}-${String(auj.getUTCMonth() + 1).padStart(2, '0')}`;

  // Mois à synchroniser : ceux demandés, sinon tous les mois depuis juillet 2024 dont la paie
  // n'est pas encore enregistrée comme terminée, plus les deux derniers mois (corrections).
  let mois = opts.mois as string[] | undefined;
  if (!mois) {
    const tous = moisEntre((opts.depuis as string) ?? DEBUT_HISTORIQUE, moisCourant);
    const { data, error } = await db.from('fin_raw_payfit_mois').select('mois, statut_paie');
    if (error) throw new Error(`fin_raw_payfit_mois : ${error.message}`);
    const faits = new Set((data ?? []).filter((r) => r.statut_paie === 'completed' || r.statut_paie === 'indisponible')
      .map((r) => String(r.mois).slice(0, 7)));
    mois = tous.filter((m, i) => !faits.has(m) || i >= tous.length - 2);
  }

  await journaliser('payfit', 'journal_paie', { mois }, async (ex) => {
    const intro = await fetchJson('https://oauth.payfit.com/introspect', {
      method: 'POST',
      headers: { ...H, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: cle }),
    }, 'Payfit introspect');
    if (!intro?.active || !intro.company_id) throw new Error('Payfit : clé inactive ou company_id absent');
    const api = `https://partner-api.payfit.com/companies/${intro.company_id}`;

    let recus = 0, enregistres = 0;
    for (const m of mois!) {
      const date = m.replace('-', '');
      const premier = `${m}-01`;
      let statut: string, fin: string | null = null;
      try {
        const s = await fetchJson(`${api}/payroll-status?date=${date}`, { headers: H }, `Payfit payroll-status ${m}`);
        statut = s?.status ?? 'inconnu';
        fin = s?.executionEndDate ?? null;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        ex.avertir(`${m} : statut de paie indisponible (${msg.slice(0, 120)})`);
        statut = / HTTP (400|404) /.test(msg) ? 'indisponible' : 'erreur';
      }
      if (statut !== 'completed') {
        await upsert('fin_raw_payfit_mois', [{ mois: premier, statut_paie: statut, fin_paie: fin, nb_lignes_source: null, synchronise_le: ex.debut }], 'mois');
        continue;
      }

      let lignes: any[];
      try {
        lignes = await fetchJson(`${api}/accounting-v2?date=${date}`, { headers: H }, `Payfit accounting-v2 ${m}`);
        if (!Array.isArray(lignes)) throw new Error('réponse inattendue');
      } catch (e) {
        // 400/404 : mois hors de l'historique Payfit (24 mois) -> pas de nouvel essai. Sinon : réessayé la nuit suivante.
        const msg = e instanceof Error ? e.message : String(e);
        const definitif = / HTTP (400|404) /.test(msg);
        ex.avertir(`${m} : journal indisponible (${msg.slice(0, 160)})`);
        await upsert('fin_raw_payfit_mois', [{ mois: premier, statut_paie: definitif ? 'indisponible' : 'erreur', fin_paie: fin, nb_lignes_source: null, synchronise_le: ex.debut }], 'mois');
        continue;
      }
      const agg = new Map<string, { libelle: string; debit: number; credit: number; nb_lignes: number; date_ecriture: string | null }>();
      for (const l of lignes) {
        const a = agg.get(l.accountId) ?? { libelle: l.accountName, debit: 0, credit: 0, nb_lignes: 0, date_ecriture: l.operationDate ?? null };
        a.debit += l.debit ?? 0;
        a.credit += l.credit ?? 0;
        a.nb_lignes++;
        agg.set(l.accountId, a);
      }
      recus += lignes.length;

      await upsert('fin_raw_payfit_mois', [{ mois: premier, statut_paie: statut, fin_paie: fin, nb_lignes_source: lignes.length, synchronise_le: ex.debut }], 'mois');
      enregistres += await upsert('fin_raw_payfit_journal', [...agg].map(([compte, a]) => ({
        mois: premier,
        compte,
        libelle: a.libelle,
        debit: Math.round(a.debit * 100) / 100,
        credit: Math.round(a.credit * 100) / 100,
        nb_lignes: a.nb_lignes,
        date_ecriture: a.date_ecriture,
        vu_le: ex.debut,
      })), 'mois,compte');
      // Comptes disparus du journal de ce mois (paie recalculée) : supprimés.
      const { error } = await db.from('fin_raw_payfit_journal').delete().eq('mois', premier).lt('vu_le', ex.debut);
      if (error) throw new Error(`fin_raw_payfit_journal (nettoyage ${m}) : ${error.message}`);
      await pause(100);
    }
    return { recus, enregistres };
  });
}
