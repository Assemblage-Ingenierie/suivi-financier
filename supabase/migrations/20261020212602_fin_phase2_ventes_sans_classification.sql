-- Lignes de vente sans classification Evoliz (fréquentes avant 2024) : comptées en honoraires France
-- par défaut, pour que le reste à facturer des affaires anciennes soit juste. Elles sont signalées
-- dans le panneau qualité.
insert into public.fin_mapping_sources (source, code, libelle, compte_source, compte_fec, traitement, commentaire) values
  ('evoliz_classification_vente', '(sans classification)', 'Ligne de facture sans classification', null, '706020', 'retenu',
   'Comptée par défaut en honoraires France (706020). Signalée dans le panneau qualité.');

create or replace view public.fin_v_mouvements with (security_invoker = true) as
with
ventes as (
  select 'facture'::text as type_document, f.invoiceid as document_id, f.document_number, f.documentdate as date_mouvement,
         f.client_nom as tiers, f.total_ht as doc_ht, f.raw
  from public.fin_raw_evoliz_factures f where f.absent_depuis is null
  union all
  select 'avoir', c.creditid, c.document_number, c.documentdate, c.client_nom, c.total_ht, c.raw
  from public.fin_raw_evoliz_avoirs c where c.absent_depuis is null
),
ventes_lignes as (
  select v.type_document, v.document_id, v.document_number, v.date_mouvement, v.tiers, i.value as item,
         (i.value->'total'->>'vat_exclude')::numeric as ht
  from ventes v
  cross join lateral jsonb_array_elements(
    case jsonb_typeof(v.raw->'items') when 'array' then v.raw->'items' when 'object' then jsonb_build_array(v.raw->'items') else '[]'::jsonb end) i
  where coalesce(i.value->>'type', '') not in ('text', 'sub_total')
),
m_ventes as (
  select 'evoliz_ventes'::text as origine, l.type_document, l.document_id, l.document_number, l.date_mouvement, l.tiers,
         coalesce(r.code, '(sans classification)') as code_source, ms.compte_fec as compte,
         coalesce(ms.traitement, 'non_mappe') as traitement, l.ht as montant,
         left(coalesce(l.item->>'designation_clean', ''), 160) as libelle, null::date as debut_periode, null::date as fin_periode
  from ventes_lignes l
  left join public.fin_raw_evoliz_referentiel r
    on r.type = 'classification_vente' and r.id = (l.item->'sale_classification'->>'id')::bigint
  left join public.fin_mapping_sources ms on ms.source = 'evoliz_classification_vente' and ms.code = coalesce(r.code, '(sans classification)')
  union all
  -- Remise globale du document : écart entre le total HT du document et la somme de ses lignes -> 709620
  select 'evoliz_ventes', v.type_document, v.document_id, v.document_number, v.date_mouvement, v.tiers,
         'remise', '709620', 'retenu', v.doc_ht - s.lignes, 'Remise globale du document', null, null
  from ventes v
  join (select type_document, document_id, sum(ht) as lignes from ventes_lignes group by 1, 2) s using (type_document, document_id)
  where abs(v.doc_ht - s.lignes) >= 0.01
),
achats as (
  select 'achat'::text as type_document, a.buyid as document_id, a.document_number, a.documentdate as date_mouvement,
         a.fournisseur_nom as tiers, a.libelle as doc_libelle, a.raw, a.brouillon, a.total_ht as doc_ht, a.total_tva as doc_tva,
         1 as signe, coalesce(e.date_debut, a.date_debut_periode) as debut_periode, coalesce(e.date_fin, a.date_fin_periode) as fin_periode
  from public.fin_raw_evoliz_achats a
  left join public.fin_etalements e on e.buyid = a.buyid
  where a.absent_depuis is null
  union all
  select 'avoir_fournisseur', c.supplier_creditid, c.document_number, c.documentdate, c.fournisseur_nom, c.libelle, c.raw,
         false, c.total_ht, c.total_tva, -1, null, null
  from public.fin_raw_evoliz_avoirs_fournisseurs c where c.absent_depuis is null
),
achats_lignes as (
  select a.*, r.code as code_classif, ms.compte_fec, ms.traitement,
         (i.value->'total'->>'vat_exclude')::numeric as ht,
         -- commission Edenred = TVA / 20 % (la valeur faciale des titres n'est pas soumise à TVA)
         least((i.value->'total'->>'vat_exclude')::numeric,
               coalesce((i.value->'total'->>'vat')::numeric,
                        a.doc_tva * (i.value->'total'->>'vat_exclude')::numeric / nullif(a.doc_ht, 0), 0) / 0.2) as commission_tr
  from achats a
  cross join lateral jsonb_array_elements(
    case jsonb_typeof(a.raw->'items') when 'array' then a.raw->'items' when 'object' then jsonb_build_array(a.raw->'items') else '[]'::jsonb end) i
  left join public.fin_raw_evoliz_referentiel r
    on r.type = 'classification_achat' and r.id = (i.value->'purchase_classification'->>'id')::bigint
  left join public.fin_mapping_sources ms on ms.source = 'evoliz_classification_achat' and ms.code = r.code
),
m_achats as (
  select 'evoliz_achats'::text, type_document, document_id, document_number, date_mouvement, tiers,
         coalesce(code_classif, '(sans classification)'), compte_fec,
         case when brouillon then 'exclu_brouillon'
              when traitement is null then 'non_mappe'
              when traitement = 'tickets_restaurant' then 'retenu'
              else traitement end,
         signe * case when traitement = 'tickets_restaurant' then commission_tr else ht end,
         left(coalesce(doc_libelle, ''), 160), debut_periode, fin_periode
  from achats_lignes
  union all
  -- Valeur faciale des titres-restaurant (compte de tiers 437900) : hors charges, déjà comptée dans Payfit (645900)
  select 'evoliz_achats', type_document, document_id, document_number, date_mouvement, tiers,
         code_classif, '437900', case when brouillon then 'exclu_brouillon' else 'exclu_bilan' end,
         signe * (ht - commission_tr), 'Valeur faciale des titres-restaurant', null, null
  from achats_lignes
  where traitement = 'tickets_restaurant' and abs(ht - commission_tr) >= 0.01
),
m_banque as (
  select 'evoliz_banque'::text, 'operation_bancaire'::text, o.bank_itemid, null::text, o.date_operation, o.libelle,
         r.code, ms.compte_fec,
         case when jsonb_array_length(o.elements) > 1 then 'a_verifier' else coalesce(ms.traitement, 'non_mappe') end,
         case when ms.compte_fec like '6%' then -o.montant else o.montant end,
         left(coalesce(o.libelle, ''), 160), null::date, null::date
  from public.fin_raw_evoliz_operations_bancaires o
  cross join lateral jsonb_array_elements(o.elements) e
  join public.fin_raw_evoliz_referentiel r
    on r.type = case e.value->>'type' when 'purchase-affectation' then 'affectation_achat' when 'sale-affectation' then 'affectation_vente' end
   and r.id = (e.value->>'id')::bigint
  left join public.fin_mapping_sources ms on ms.source = 'evoliz_' || r.type and ms.code = r.code
  where o.absent_depuis is null and e.value->>'type' in ('purchase-affectation', 'sale-affectation')
  union all
  -- Opérations de personnel (paie, per diem, intéressement, abondement) : agrégées par jour et par affectation
  select 'evoliz_banque', 'operations_personnel', null, null, p.date_operation, 'Opérations de personnel (agrégées)',
         p.affectation_code, ms.compte_fec, coalesce(ms.traitement, 'non_mappe'),
         case when ms.compte_fec like '6%' then -p.montant else p.montant end,
         p.nb_operations || ' opération(s)', null, null
  from public.fin_raw_evoliz_operations_personnel p
  left join public.fin_mapping_sources ms
    on ms.source = case when p.affectation_code like 'AE-%' then 'evoliz_affectation_vente' else 'evoliz_affectation_achat' end
   and ms.code = p.affectation_code
),
m_payfit as (
  select 'payfit'::text, 'journal_paie'::text, null::bigint, to_char(j.mois, 'YYYY-MM'),
         coalesce(j.date_ecriture, (j.mois + interval '1 month - 1 day')::date), 'Journal de paie',
         j.compte, ms.compte_fec, coalesce(ms.traitement, 'non_mappe'), j.debit - j.credit, j.libelle, null::date, null::date
  from public.fin_raw_payfit_journal j
  left join public.fin_mapping_sources ms on ms.source = 'payfit' and ms.code = j.compte
  where j.compte like '6%'
),
tous as (
  select * from m_ventes union all select * from m_achats union all select * from m_banque union all select * from m_payfit
)
select t.origine, t.type_document, t.document_id, t.document_number, t.date_mouvement,
       public.fin_exercice(t.date_mouvement) as exercice, date_trunc('month', t.date_mouvement)::date as mois,
       t.tiers, t.code_source, t.compte, mc.agregat, mc.sous_agregat,
       -- Règle n°7 : un mouvement retenu sur un compte dont la source de vérité est autre est exclu (et signalé)
       case when t.traitement <> 'retenu' then t.traitement
            when mc.compte is null then 'compte_inconnu'
            when mc.source_verite <> case t.origine when 'payfit' then 'payfit' else 'evoliz' end then 'exclu_source'
            else 'retenu' end as traitement,
       round(t.montant, 2) as montant, t.libelle, t.debut_periode, t.fin_periode
from tous t
left join public.fin_mapping_comptes mc on mc.compte = t.compte;
