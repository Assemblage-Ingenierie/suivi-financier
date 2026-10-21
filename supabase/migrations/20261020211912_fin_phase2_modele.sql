-- =====================================================================
-- Outil de suivi financier : phase 2, modèle de calcul
--
-- fin_v_mouvements          : tous les mouvements sources, rattachés à un compte, retenus ou exclus (avec la raison)
-- fin_v_realise_mensuel     : réalisé retenu par mois et par compte (étalement des charges à étaler)
-- fin_v_documents_affaires  : rattachement factures / avoirs Evoliz -> affaire Airtable (par le numéro de facture)
-- fin_projection_affaires() : reste à facturer et projection par affaire jusqu'à la fin de l'exercice
-- fin_resultat_detail()     : réalisé / projeté / paramètres par compte
-- fin_resultat()            : compte de résultat prévisionnel, intéressement et IS (point fixe)
--
-- Toutes les vues sont security_invoker et toutes les fonctions security invoker : la RLS des
-- tables fin_ s'applique (lecture réservée aux associés).
-- Convention de signe : montant > 0 = charge pour un compte de charge, produit pour un compte de produit.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Mouvements
-- ---------------------------------------------------------------------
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

comment on view public.fin_v_mouvements is 'Tous les mouvements des sources, rattachés à un compte FEC. traitement = retenu ou raison de l''exclusion.';

-- ---------------------------------------------------------------------
-- Réalisé mensuel retenu (avec étalement prorata temporis des charges à étaler dont la période est connue)
-- ---------------------------------------------------------------------
create or replace view public.fin_v_realise_mensuel with (security_invoker = true) as
with m as (
  select v.*, mc.a_etaler and v.debut_periode is not null and v.fin_periode is not null as etale
  from public.fin_v_mouvements v
  join public.fin_mapping_comptes mc on mc.compte = v.compte
  where v.traitement = 'retenu'
),
lignes as (
  select compte, agregat, sous_agregat, origine, mois, montant from m where not etale
  union all
  select m.compte, m.agregat, m.sous_agregat, m.origine, g.mois::date,
         m.montant * (least(m.fin_periode, (g.mois + interval '1 month - 1 day')::date) - greatest(m.debut_periode, g.mois::date) + 1)::numeric
           / (m.fin_periode - m.debut_periode + 1)
  from m
  cross join lateral generate_series(date_trunc('month', m.debut_periode), date_trunc('month', m.fin_periode), interval '1 month') g(mois)
  where m.etale
)
select public.fin_exercice(mois) as exercice, mois, compte, agregat, sous_agregat, origine, round(sum(montant), 2) as montant
from lignes group by mois, compte, agregat, sous_agregat, origine;

-- ---------------------------------------------------------------------
-- Rattachement des documents de vente aux affaires (clé : numéro de facture ; avoir -> facture d'origine)
-- ---------------------------------------------------------------------
create or replace view public.fin_v_documents_affaires with (security_invoker = true) as
select 'facture'::text as type_document, f.invoiceid as document_id, f.document_number, a.affaire_ids[1] as affaire_record_id
from public.fin_raw_evoliz_factures f
left join public.fin_raw_airtable_factures a on a.numero_norm = upper(btrim(f.document_number)) and a.absent_depuis is null
where f.absent_depuis is null
union all
select 'avoir', c.creditid, c.document_number, a.affaire_ids[1]
from public.fin_raw_evoliz_avoirs c
left join public.fin_raw_airtable_factures a on a.numero_norm = upper(btrim(c.facture_origine)) and a.absent_depuis is null
where c.absent_depuis is null;

-- ---------------------------------------------------------------------
-- Valeur d'un paramètre
-- ---------------------------------------------------------------------
create or replace function public.fin_parametre(p_exercice text, p_cle text)
returns numeric
language sql
stable
set search_path = ''
as $$
  select valeur from public.fin_parametres where exercice = p_exercice and cle = p_cle
$$;

-- ---------------------------------------------------------------------
-- Projection par affaire (cahier des charges 7.1.3 et 7.1.4)
-- ---------------------------------------------------------------------
create or replace function public.fin_projection_affaires(p_exercice text, p_date_arrete date default current_date)
returns table (
  record_id text, clef text, nom text, pole text, etat_interne text, marche_pi numeric,
  honoraires_factures numeric, honoraires_factures_exercice numeric, reste_a_facturer numeric,
  date_fin_estimee date, prevision_exercice numeric, projete numeric, export boolean, methode text, anomalie text)
language sql
stable
set search_path = ''
as $$
  with bornes as (
    select left(p_exercice, 4)::int as an,
           make_date(left(p_exercice, 4)::int, 7, 1) as debut,
           make_date(left(p_exercice, 4)::int + 1, 6, 30) as fin
  ),
  arrete as (select least(p_date_arrete, b.fin) as d, b.debut, b.fin from bornes b),
  honoraires as (
    select da.affaire_record_id,
           sum(m.montant) as total,
           sum(m.montant) filter (where m.date_mouvement >= (select debut from arrete)) as exercice,
           sum(m.montant) filter (where m.compte = '706901') as export_ht
    from public.fin_v_mouvements m
    join public.fin_v_documents_affaires da on da.type_document = m.type_document and da.document_id = m.document_id
    where m.origine = 'evoliz_ventes' and m.traitement = 'retenu' and m.sous_agregat = 'honoraires'
      and m.date_mouvement <= (select d from arrete) and da.affaire_record_id is not null
    group by 1
  ),
  base as (
    select a.record_id, a.clef, a.nom, a.pole, a.etat_interne, a.marche_pi, a.date_fin_estimee,
           coalesce(h.total, 0) as fact, coalesce(h.exercice, 0) as fact_ex,
           case when coalesce(h.total, 0) = 0 then null else h.export_ht / h.total > 0.5 end as export,
           greatest(coalesce(a.marche_pi, 0) - coalesce(h.total, 0), 0) as raf,
           p.montant as prevision,
           a.etat_interne in ('Etude', 'Chantier', 'En Cours', 'Livré') as active,
           coalesce(a.marche_pi, 0) - coalesce(h.total, 0) < -1 as depasse
    from public.fin_raw_airtable_affaires a
    left join honoraires h on h.affaire_record_id = a.record_id
    left join public.fin_raw_airtable_previsions p on p.affaire_record_id = a.record_id and p.exercice = p_exercice
    where a.absent_depuis is null
  )
  select b.record_id, b.clef, b.nom, b.pole, b.etat_interne, b.marche_pi, b.fact, b.fact_ex, b.raf,
         b.date_fin_estimee, b.prevision,
         round(case
           when not b.active or b.raf = 0 then 0
           when b.prevision is not null then least(greatest(b.prevision - b.fact_ex, 0), b.raf)
           when b.date_fin_estimee > ar.d then
             b.raf * (least(ar.fin, b.date_fin_estimee) - ar.d)::numeric / (b.date_fin_estimee - ar.d)
           else 0 end, 2) as projete,
         b.export,
         case when not b.active or b.raf = 0 then 'non projetée'
              when b.prevision is not null then 'prévision saisie'
              when b.date_fin_estimee > ar.d then 'linéaire jusqu''à la date de fin'
              else 'non projetée' end as methode,
         case when b.etat_interne = 'AO' and b.raf > 0 then 'appel d''offres : non signé, exclu'
              when b.etat_interne is null and b.raf > 0 then 'état interne non renseigné'
              when b.active and b.raf > 0 and b.prevision is null and b.date_fin_estimee is null then 'sans date de fin ni prévision : non projetée'
              when b.active and b.raf > 0 and b.prevision is null and b.date_fin_estimee <= ar.d then 'date de fin dépassée : non projetée'
              when b.depasse then 'honoraires facturés supérieurs au Marché PI'
         end as anomalie
  from base b cross join arrete ar
$$;

-- ---------------------------------------------------------------------
-- Résultat par compte : réalisé, projeté, paramètres (cahier des charges 7.1 et 7.2)
-- ---------------------------------------------------------------------
create or replace function public.fin_resultat_detail(p_exercice text, p_date_arrete date default current_date)
returns table (compte text, libelle text, agregat text, sous_agregat text, realise numeric, projete numeric, parametre numeric, methode text)
language sql
stable
set search_path = ''
as $$
  with
  bornes as (
    select make_date(left(p_exercice, 4)::int, 7, 1) as debut, make_date(left(p_exercice, 4)::int + 1, 6, 30) as fin
  ),
  arrete as (
    select least(p_date_arrete, b.fin) as d, b.debut, b.fin,
           -- dernier mois clos : mois précédant celui de l'arrêté (ou juin si l'exercice est terminé)
           case when p_date_arrete >= b.fin then date_trunc('month', b.fin)::date
                else (date_trunc('month', p_date_arrete) - interval '1 month')::date end as dernier_clos
    from bornes b
  ),
  mois_ex as (
    select g::date as mois from arrete, generate_series(arrete.debut, arrete.fin, interval '1 month') g
  ),
  nb as (
    select count(*) filter (where m.mois <= a.dernier_clos) as clos, count(*) filter (where m.mois > a.dernier_clos) as restants
    from mois_ex m, arrete a
  ),
  realise as (
    select r.compte, sum(r.montant) filter (where r.mois <= date_trunc('month', a.d)) as a_date,
           sum(r.montant) filter (where r.mois <= a.dernier_clos) as clos,
           sum(r.montant) filter (where r.mois > date_trunc('month', a.d)) as impute_futur
    from public.fin_v_realise_mensuel r, arrete a
    where r.exercice = p_exercice
    group by r.compte
  ),
  -- Comptes récurrents (source Evoliz) : moyenne des 3 derniers mois clos x mois restants
  recurrents as (
    select mc.compte,
           case when n.clos >= 3 then
             coalesce((select sum(r.montant) from public.fin_v_realise_mensuel r, arrete a
                       where r.compte = mc.compte and r.exercice = p_exercice
                         and r.mois > (a.dernier_clos - interval '3 months') and r.mois <= a.dernier_clos), 0) / 3 * n.restants
           else
             -- Moins de 3 mois clos : montant N-1 du FEC (hors à-nouveaux) proratisé
             (select sum(f.debit - f.credit) from public.fin_fec f
              where f.exercice = (left(p_exercice, 4)::int - 1) || '-' || left(p_exercice, 4)
                and f.compte_num = mc.compte and f.journal_code <> 'AD') * n.restants / 12
           end as projection,
           n.clos >= 3 as sur_moyenne
    from public.fin_mapping_comptes mc, nb n
    where mc.recurrent and mc.source_verite = 'evoliz'
  ),
  -- Paie : mois de référence = dernier mois de paie terminé sans primes significatives
  paie_ref as (
    select m.mois
    from public.fin_raw_payfit_mois m, arrete a
    where m.statut_paie = 'completed' and m.mois <= a.d
      and coalesce((select sum(debit - credit) from public.fin_raw_payfit_journal j where j.mois = m.mois and j.compte = '6413000'), 0)
          <= coalesce(public.fin_parametre(p_exercice, 'seuil_mois_primes'), 0.10)
             * coalesce((select sum(debit - credit) from public.fin_raw_payfit_journal j where j.mois = m.mois and j.compte = '6411000'), 0)
    order by m.mois desc limit 1
  ),
  paie_restante as (
    -- mois de l'exercice postérieurs au dernier mois de paie terminé (un mois passé absent de Payfit n'est pas projeté)
    select me.mois from mois_ex me
    where me.mois > coalesce((select max(pm.mois) from public.fin_raw_payfit_mois pm, arrete a
                              where pm.statut_paie = 'completed' and pm.mois <= a.d), (select debut from arrete) - 1)
  ),
  paie_proj as (
    select ms.compte_fec as compte,
           sum(j.debit - j.credit) * (select count(*) from paie_restante) as projection
    from public.fin_raw_payfit_journal j
    join public.fin_mapping_sources ms on ms.source = 'payfit' and ms.code = j.compte and ms.traitement = 'retenu'
    where j.mois = (select mois from paie_ref) and ms.compte_fec <> '641300'
    group by ms.compte_fec
  ),
  hypotheses as (
    select '641100'::text as compte, sum(h.salaires_mensuels * (select count(*) from paie_restante pr
             where pr.mois >= h.mois_debut and (h.mois_fin is null or pr.mois <= h.mois_fin))) as montant
    from public.fin_hypotheses_rh h where h.exercice = p_exercice
    union all
    select '645100', sum(h.charges_mensuelles * (select count(*) from paie_restante pr
             where pr.mois >= h.mois_debut and (h.mois_fin is null or pr.mois <= h.mois_fin)))
    from public.fin_hypotheses_rh h where h.exercice = p_exercice
    union all
    select h.compte_ponctuel, sum(h.montant_ponctuel)
    from public.fin_hypotheses_rh h
    where h.exercice = p_exercice and h.montant_ponctuel <> 0 and h.mois_debut in (select mois from paie_restante)
    group by h.compte_ponctuel
  ),
  -- Chiffre d'affaires projeté par affaire, et sous-traitance projetée au ratio
  affaires as (
    select sum(projete) filter (where coalesce(export, false)) as export, sum(projete) filter (where not coalesce(export, false)) as france
    from public.fin_projection_affaires(p_exercice, p_date_arrete)
  ),
  projections as (
    select compte, sum(projection) as projection, string_agg(distinct methode, ' ; ') as methode
    from (
      select r.compte, r.projection, case when r.sur_moyenne then 'moyenne des 3 derniers mois clos' else 'N-1 (FEC) proratisé' end as methode
      from recurrents r
      union all select p.compte, p.projection, 'mois de paie de référence x mois restants' from paie_proj p
      union all select h.compte, h.montant, 'hypothèses RH' from hypotheses h where h.montant <> 0
      union all select '706901', a.export, 'reste à facturer projeté (affaires export)' from affaires a
      union all select '706020', a.france, 'reste à facturer projeté (affaires France)' from affaires a
      union all select '604000', (coalesce(a.export, 0) + coalesce(a.france, 0)) * coalesce(public.fin_parametre(p_exercice, 'ratio_sous_traitance'), 0),
                       'ratio sous-traitance x honoraires projetés' from affaires a
      union all select r.compte, r.impute_futur, 'charge étalée imputée aux mois suivants' from realise r
                where r.impute_futur <> 0 and r.compte not in (select compte from recurrents)
    ) x
    group by compte
  ),
  -- Paramètres de clôture (lignes avec compte) ; l'abondement prévisionnel complète le réalisé
  parametres as (
    select p.compte_fec as compte,
           sum(case when p.cle = 'abondement_previsionnel'
                    then greatest(p.valeur - coalesce((select r.a_date from realise r where r.compte = '647100'), 0), 0)
                    else p.valeur end) as montant
    from public.fin_parametres p
    where p.exercice = p_exercice and p.compte_fec is not null and p.valeur is not null
    group by p.compte_fec
  ),
  -- Intéressement : écart entre le versement réel (banque, AS-34) et la provision de l'exercice précédent
  interessement as (
    select '641420'::text as compte,
           case when sum(m.montant) > 0 then sum(m.montant) - coalesce(public.fin_parametre(p_exercice, 'interessement_provision_n1'), 0) else 0 end as ecart
    from public.fin_v_mouvements m, arrete a
    where m.exercice = p_exercice and m.compte = '641420' and m.traitement = 'exclu_calcule' and m.date_mouvement <= a.d
  ),
  comptes as (
    select compte from realise union select compte from projections union select compte from parametres union select '641420'
  )
  select c.compte, mc.libelle, mc.agregat, mc.sous_agregat,
         round(coalesce(r.a_date, 0) + coalesce(case when c.compte = '641420' then i.ecart end, 0), 2) as realise,
         round(coalesce(case when mc.recurrent and mc.source_verite = 'evoliz'
                             then pr.projection + coalesce(r.clos, 0) - coalesce(r.a_date, 0)  -- le mois en cours est remplacé par la moyenne
                             else pr.projection end, 0), 2) as projete,
         round(coalesce(pa.montant, 0), 2) as parametre,
         pr.methode
  from comptes c
  join public.fin_mapping_comptes mc on mc.compte = c.compte
  left join realise r on r.compte = c.compte
  left join projections pr on pr.compte = c.compte
  left join parametres pa on pa.compte = c.compte
  left join interessement i on i.compte = c.compte
$$;

-- ---------------------------------------------------------------------
-- Compte de résultat prévisionnel avec intéressement et IS (cahier des charges 7.3 à 7.5)
-- ---------------------------------------------------------------------
create or replace function public.fin_resultat(p_exercice text, p_date_arrete date default current_date)
returns table (ordre integer, rubrique text, realise numeric, projete numeric, parametres numeric, calcule numeric, total numeric, commentaire text)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_detail jsonb;
  v_rai numeric; v_i numeric := 0; v_i_brut numeric := 0; v_r numeric; v_is numeric; v_base numeric; v_is_theorique numeric;
  v_masse numeric; v_plafond_global numeric; v_plafond_indiv numeric; v_iter int := 0; v_ecart numeric;
  s1 numeric := coalesce(public.fin_parametre(p_exercice, 'interessement_seuil_1'), 50000);
  s2 numeric := coalesce(public.fin_parametre(p_exercice, 'interessement_seuil_2'), 100000);
  t1 numeric := coalesce(public.fin_parametre(p_exercice, 'interessement_taux_1'), 0.05);
  t2 numeric := coalesce(public.fin_parametre(p_exercice, 'interessement_taux_2'), 0.10);
  is_seuil numeric := coalesce(public.fin_parametre(p_exercice, 'is_seuil_taux_reduit'), 42500);
  is_red numeric := coalesce(public.fin_parametre(p_exercice, 'is_taux_reduit'), 0.15);
  is_norm numeric := coalesce(public.fin_parametre(p_exercice, 'is_taux_normal'), 0.25);
  is_corr numeric := coalesce(public.fin_parametre(p_exercice, 'is_correction'), 0);
begin
  -- Détail par compte, calculé une seule fois (pas de table temporaire : la fonction reste en lecture seule)
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into v_detail
  from public.fin_resultat_detail(p_exercice, p_date_arrete) x;

  -- Résultat avant IS et avant intéressement de l'exercice (l'écart sur l'intéressement N-1 est inclus)
  select coalesce(sum(case when d.agregat in ('chiffre_affaires', 'autres_produits', 'produits_financiers', 'produits_exceptionnels') then 1 else -1 end
                      * (d.realise + d.projete + d.parametre)), 0)
    into v_rai
  from jsonb_to_recordset(v_detail) as d(compte text, agregat text, sous_agregat text, realise numeric, projete numeric, parametre numeric)
  where d.agregat <> 'impot_societes';

  select coalesce(sum(d.realise + d.projete + d.parametre), 0) into v_masse
  from jsonb_to_recordset(v_detail) as d(compte text, agregat text, sous_agregat text, realise numeric, projete numeric, parametre numeric)
  where d.agregat = 'salaires' and coalesce(d.sous_agregat, '') <> 'interessement';

  select coalesce(sum(d.realise), 0) into v_ecart
  from jsonb_to_recordset(v_detail) as d(compte text, realise numeric) where d.compte = '641420';

  v_plafond_global := coalesce(public.fin_parametre(p_exercice, 'plafond_interessement_masse_salariale'), 0.20) * v_masse;
  v_plafond_indiv := coalesce(public.fin_parametre(p_exercice, 'plafond_interessement_individuel_pass'), 0.75)
                     * coalesce(public.fin_parametre(p_exercice, 'pass'), 0)
                     * coalesce(public.fin_parametre(p_exercice, 'nb_beneficiaires_interessement'), 0);

  -- Point fixe (cahier des charges 7.3) : I = f(R), R = résultat net + I = RAI - IS(RAI - I)
  loop
    v_iter := v_iter + 1;
    v_base := v_rai - v_i;
    v_is_theorique := case when v_base <= 0 then 0 else least(v_base, is_seuil) * is_red + greatest(v_base - is_seuil, 0) * is_norm end;
    v_is := case when v_base <= 0 then 0 else greatest(v_is_theorique + is_corr, 0) end;
    v_r := v_rai - v_is;
    v_i_brut := case when v_r < s1 then 0 when v_r <= s2 then (v_r - s1) * t1 else (s2 - s1) * t1 + (v_r - s2) * t2 end;
    v_i_brut := least(v_i_brut, v_plafond_global, case when v_plafond_indiv > 0 then v_plafond_indiv else v_i_brut end);
    exit when abs(v_i_brut - v_i) < 0.005 or v_iter >= 100;
    v_i := v_i_brut;
  end loop;
  v_i := round(v_i_brut, 2);
  v_base := v_rai - v_i;
  v_is_theorique := case when v_base <= 0 then 0 else least(v_base, is_seuil) * is_red + greatest(v_base - is_seuil, 0) * is_norm end;
  v_is := round(case when v_base <= 0 then 0 else greatest(v_is_theorique + is_corr, 0) end, 2);
  v_r := v_rai - v_is;

  return query
  with a as (
    select * from jsonb_to_recordset(v_detail)
      as d(compte text, agregat text, sous_agregat text, realise numeric, projete numeric, parametre numeric)
  ),
  l(ordre, rubrique, signe, filtre) as (values
    (10, 'Chiffre d''affaires', 1, 'chiffre_affaires'),
    (11, '  dont honoraires', 1, 'honoraires'),
    (12, '  dont refacturations de frais', 1, 'refacturations'),
    (13, '  dont export (706901)', 1, 'export'),
    (14, '  dont France', 1, 'france'),
    (20, 'Autres produits d''exploitation', 1, 'autres_produits'),
    (30, 'Achats et charges externes', -1, 'achats_charges_externes'),
    (31, '  dont sous-traitance et cotraitance', -1, 'sous_traitance'),
    (40, 'Impôts et taxes', -1, 'impots_taxes'),
    (50, 'Salaires et traitements (hors intéressement)', -1, 'salaires_hors_int'),
    (55, 'Intéressement', -1, 'interessement'),
    (60, 'Charges sociales', -1, 'charges_sociales'),
    (70, 'Dotations aux amortissements', -1, 'dotations'),
    (75, 'Autres charges', -1, 'autres_charges'),
    (91, 'Produits financiers', 1, 'produits_financiers'),
    (92, 'Charges financières', -1, 'charges_financieres'),
    (111, 'Produits exceptionnels', 1, 'produits_exceptionnels'),
    (112, 'Charges exceptionnelles', -1, 'charges_exceptionnelles')
  ),
  v as (
    select l.ordre, l.rubrique, l.signe,
           coalesce(sum(a.realise), 0) as realise, coalesce(sum(a.projete), 0) as projete, coalesce(sum(a.parametre), 0) as parametres,
           case when l.ordre = 55 then v_i else 0::numeric end as calcule
    from l left join a on case l.filtre
        when 'honoraires' then a.sous_agregat = 'honoraires'
        when 'refacturations' then a.sous_agregat = 'refacturations'
        when 'export' then a.compte = '706901'
        when 'france' then a.agregat = 'chiffre_affaires' and a.compte <> '706901'
        when 'sous_traitance' then a.sous_agregat = 'sous_traitance'
        when 'salaires_hors_int' then a.agregat = 'salaires' and coalesce(a.sous_agregat, '') <> 'interessement'
        when 'interessement' then a.sous_agregat = 'interessement'
        else a.agregat = l.filtre end
    group by l.ordre, l.rubrique, l.signe
  ),
  -- Soldes intermédiaires, colonne par colonne (les lignes « dont » ne sont pas additionnées)
  s(ordre, rubrique, membres) as (values
    (80, 'Résultat d''exploitation', array[10, 20, 30, 40, 50, 55, 60, 70, 75]),
    (90, 'Résultat financier', array[91, 92]),
    (100, 'Résultat courant avant impôt', array[10, 20, 30, 40, 50, 55, 60, 70, 75, 91, 92]),
    (110, 'Résultat exceptionnel', array[111, 112]),
    (130, 'Résultat net', array[10, 20, 30, 40, 50, 55, 60, 70, 75, 91, 92, 111, 112])
  ),
  soldes as (
    select s.ordre, s.rubrique,
           sum(v.signe * v.realise) as realise, sum(v.signe * v.projete) as projete,
           sum(v.signe * v.parametres) as parametres,
           sum(v.signe * v.calcule) - case when s.ordre = 130 then v_is else 0 end as calcule
    from s join v on v.ordre = any (s.membres)
    group by s.ordre, s.rubrique
  )
  select x.ordre, x.rubrique, round(x.realise, 2), round(x.projete, 2), round(x.parametres, 2), round(x.calcule, 2),
         round(x.realise + x.projete + x.parametres + x.calcule, 2), x.commentaire
  from (
    select v.ordre, v.rubrique, v.realise, v.projete, v.parametres, v.calcule,
           case when v.ordre = 55 then 'Réalisé : écart entre l''intéressement N-1 versé et sa provision ; calculé : intéressement de l''exercice' end as commentaire
    from v
    union all select so.ordre, so.rubrique, so.realise, so.projete, so.parametres, so.calcule,
                     case when so.ordre = 130 then 'Le réalisé est avant intéressement de l''exercice et avant IS' end
    from soldes so
    union all select 120, 'Impôt sur les sociétés', 0, 0, 0, v_is,
                     'IS théorique ' || round(v_is_theorique, 2) || ' + correction ' || round(is_corr, 2) || ' sur une base de ' || round(v_rai - v_i, 2)
    union all select 200, 'Base R de l''intéressement (résultat net + intéressement)', 0, 0, 0, v_r,
                     'Point fixe atteint en ' || v_iter || ' itération(s)'
    union all select 201, 'Intéressement de l''exercice (enveloppe)', 0, 0, 0, v_i,
                     case when v_i_brut >= v_plafond_global - 0.01 then 'ALERTE : plafond de 20 % de la masse salariale atteint'
                          when v_plafond_indiv > 0 and v_i_brut >= v_plafond_indiv - 0.01 then 'ALERTE : plafond individuel atteint'
                          else 'Plafonds non atteints (global ' || round(v_plafond_global) || ' €, individuels ' || round(v_plafond_indiv) || ' €)' end
    union all select 202, 'Écart sur l''intéressement N-1 (versé - provisionné), inclus dans la charge', 0, 0, 0, v_ecart, null
  ) x
  order by x.ordre;
end
$$;

comment on function public.fin_resultat(text, date) is 'Compte de résultat prévisionnel de l''exercice à la date d''arrêté : réalisé, projeté jusqu''au 30 juin, paramètres de clôture, intéressement et IS calculés par point fixe.';
