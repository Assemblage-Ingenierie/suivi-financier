create or replace function public.fin_projection_affaires(p_exercice text, p_date_arrete date default current_date)
returns table (
  record_id text, clef text, nom text, pole text, etat_interne text, marche_pi numeric,
  honoraires_factures numeric, honoraires_factures_exercice numeric, reste_a_facturer numeric,
  date_fin_estimee date, prevision_saisie numeric, prevision_date timestamptz, prevision_par text,
  prevision_restante numeric, projete numeric, export boolean, methode text, anomalie text)
language sql
stable
set search_path = ''
as $$
  with bornes as (
    select make_date(left(p_exercice, 4)::int, 7, 1) as debut, make_date(left(p_exercice, 4)::int + 1, 6, 30) as fin
  ),
  arrete as (select least(p_date_arrete, b.fin) as d, b.debut, b.fin from bornes b),
  -- Dernière saisie connue à la date d'arrêté
  prev as (
    select distinct on (p.affaire_record_id) p.affaire_record_id, p.montant_restant, p.date_saisie, p.saisi_par
    from public.fin_previsions_affaires p
    where p.exercice = p_exercice and p.date_saisie < (select d from arrete) + 1
    order by p.affaire_record_id, p.date_saisie desc, p.id desc
  ),
  -- Horodatage de création des documents de vente (pour déduire les factures émises après la saisie)
  docs as (
    select 'facture'::text as type_document, f.invoiceid as document_id, (f.raw->'status_dates'->>'create')::timestamptz as cree_le
    from public.fin_raw_evoliz_factures f
    union all
    select 'avoir', c.creditid, (c.raw->'status_dates'->>'create')::timestamptz from public.fin_raw_evoliz_avoirs c
  ),
  honoraires as (
    select da.affaire_record_id,
           sum(m.montant) as total,
           sum(m.montant) filter (where m.date_mouvement >= (select debut from arrete)) as exercice,
           sum(m.montant) filter (where m.compte = '706901') as export_ht,
           sum(m.montant) filter (where pv.date_saisie is not null
                                    and coalesce(dc.cree_le, m.date_mouvement::timestamptz) > pv.date_saisie) as depuis_prevision
    from public.fin_v_mouvements m
    join public.fin_v_documents_affaires da on da.type_document = m.type_document and da.document_id = m.document_id
    left join docs dc on dc.type_document = m.type_document and dc.document_id = m.document_id
    left join prev pv on pv.affaire_record_id = da.affaire_record_id
    where m.origine = 'evoliz_ventes' and m.traitement = 'retenu' and m.sous_agregat = 'honoraires'
      and m.date_mouvement <= (select d from arrete) and da.affaire_record_id is not null
    group by 1
  ),
  base as (
    select a.record_id, a.clef, a.nom, a.pole, a.etat_interne, a.marche_pi, a.date_fin_estimee,
           coalesce(h.total, 0) as fact, coalesce(h.exercice, 0) as fact_ex,
           case when coalesce(h.total, 0) = 0 then null else coalesce(h.export_ht, 0) / h.total > 0.5 end as export,
           greatest(coalesce(a.marche_pi, 0) - coalesce(h.total, 0), 0) as raf,
           pv.montant_restant as prevision, pv.date_saisie, pv.saisi_par,
           greatest(pv.montant_restant - coalesce(h.depuis_prevision, 0), 0) as prevision_restante,
           a.etat_interne in ('Etude', 'Chantier', 'En Cours', 'Livré') as active,
           coalesce(a.marche_pi, 0) - coalesce(h.total, 0) < -1 as depasse
    from public.fin_raw_airtable_affaires a
    left join honoraires h on h.affaire_record_id = a.record_id
    left join prev pv on pv.affaire_record_id = a.record_id
    where a.absent_depuis is null
  )
  select b.record_id, b.clef, b.nom, b.pole, b.etat_interne, b.marche_pi, b.fact, b.fact_ex, b.raf,
         b.date_fin_estimee, b.prevision, b.date_saisie, b.saisi_par, b.prevision_restante,
         round(case
           when not b.active or b.raf = 0 then 0
           when b.prevision is not null then least(b.prevision_restante, b.raf)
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
              when b.active and b.prevision is not null and b.prevision_restante > b.raf + 1 then 'prévision supérieure au reste à facturer : plafonnée'
              when b.depasse then 'honoraires facturés supérieurs au Marché PI'
         end as anomalie
  from base b cross join arrete ar
$$;

