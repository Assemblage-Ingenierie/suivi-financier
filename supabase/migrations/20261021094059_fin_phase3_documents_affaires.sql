-- Phase 3 : rattachement des documents de vente aux affaires, stocké et recalculé avec les mouvements.
--
-- Deux raisons :
-- 1. Performance : sous RLS, le planificateur estime mal le nombre de lignes et choisit une jointure
--    en boucle sur le numéro normalisé (7,5 millions de comparaisons, 5 s par appel). Les fonctions
--    de l'interface dépassaient le délai de 8 s accordé aux utilisateurs connectés.
-- 2. Double comptage : un même numéro de facture peut figurer plusieurs fois dans la table Facture
--    d'Airtable (F-1610 partagée entre 540S et 540E, F-1767 en double). Le document était compté en
--    entier pour chaque ligne. Il est désormais réparti au prorata des montants HT Airtable (règle n°7 :
--    signalé dans le panneau qualité, jamais additionné silencieusement).

create table public.fin_documents_affaires (
  id bigint generated always as identity primary key,
  type_document text not null,
  document_id bigint not null,
  document_number text,
  affaire_record_id text,
  part numeric not null,
  nb_rattachements integer not null,
  cree_le timestamptz
);
create index fin_documents_affaires_document_idx on public.fin_documents_affaires (type_document, document_id);
create index fin_documents_affaires_affaire_idx on public.fin_documents_affaires (affaire_record_id);
comment on table public.fin_documents_affaires is
  'Rattachement document de vente Evoliz -> affaire Airtable, avec la part du document attribuée à l''affaire. Recalculé par fin_rafraichir_mouvements.';

alter table public.fin_documents_affaires enable row level security;
revoke all on public.fin_documents_affaires from anon;
revoke all on public.fin_documents_affaires from authenticated;
grant select on public.fin_documents_affaires to authenticated;
create policy fin_documents_affaires_lecture_associes on public.fin_documents_affaires
  for select to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'associe');

create or replace function public.fin_rafraichir_mouvements(p_force boolean default false)
returns text
language plpgsql
set search_path to ''
as $function$
declare
  v_dernier timestamptz;
  v_source timestamptz;
  v_nb integer;
begin
  select fait_le into v_dernier from public.fin_rafraichissements where nom = 'mouvements';
  select greatest(
           (select max(fin) from public.fin_sync_log where statut = 'succes'),
           (select max(modifie_le) from public.fin_mapping_sources),
           (select max(modifie_le) from public.fin_mapping_comptes),
           (select max(modifie_le) from public.fin_etalements))
    into v_source;
  if not p_force and v_dernier is not null and (v_source is null or v_source <= v_dernier) then
    return 'à jour';
  end if;
  delete from public.fin_mouvements;
  insert into public.fin_mouvements select * from public.fin_v_mouvements_calcul;
  get diagnostics v_nb = row_count;

  delete from public.fin_documents_affaires;
  insert into public.fin_documents_affaires
    (type_document, document_id, document_number, affaire_record_id, part, nb_rattachements, cree_le)
  with src as (
    select 'facture'::text as type_document, f.invoiceid as document_id, f.document_number,
           upper(btrim(f.document_number)) as cle, (f.raw->'status_dates'->>'create')::timestamptz as cree_le
    from public.fin_raw_evoliz_factures f
    where f.absent_depuis is null
    union all
    select 'avoir', c.creditid, c.document_number,
           upper(btrim(c.facture_origine)), (c.raw->'status_dates'->>'create')::timestamptz
    from public.fin_raw_evoliz_avoirs c
    where c.absent_depuis is null
  ),
  lignes as (
    select s.type_document, s.document_id, s.document_number, s.cree_le,
           a.record_id, a.affaire_ids[1] as affaire_record_id, abs(a.total_ht) as ht,
           count(a.record_id) over w as n,
           sum(abs(a.total_ht)) over w as total
    from src s
    left join public.fin_raw_airtable_factures a on a.numero_norm = s.cle and a.absent_depuis is null
    window w as (partition by s.type_document, s.document_id)
  )
  select type_document, document_id, document_number, affaire_record_id,
         sum(case when n <= 1 then 1
                  when coalesce(total, 0) = 0 then 1.0 / n
                  else coalesce(ht, 0) / total end),
         max(n), max(cree_le)
  from lignes
  group by type_document, document_id, document_number, affaire_record_id;

  insert into public.fin_rafraichissements (nom, fait_le, nb_lignes) values ('mouvements', now(), v_nb)
    on conflict (nom) do update set fait_le = excluded.fait_le, nb_lignes = excluded.nb_lignes;
  return v_nb || ' mouvements recalculés';
end
$function$;

create or replace function public.fin_projection_affaires(p_exercice text, p_date_arrete date default current_date)
returns table (
  record_id text, clef text, nom text, pole text, etat_interne text, marche_pi numeric,
  honoraires_factures numeric, honoraires_factures_exercice numeric, reste_a_facturer numeric,
  date_fin_estimee date, prevision_saisie numeric, prevision_date timestamptz, prevision_par text,
  prevision_restante numeric, projete numeric, export boolean, methode text, anomalie text
)
language sql
stable
set search_path to ''
as $function$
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
  honoraires as (
    select da.affaire_record_id,
           sum(m.montant * da.part) as total,
           sum(m.montant * da.part) filter (where m.date_mouvement >= (select debut from arrete)) as exercice,
           sum(m.montant * da.part) filter (where m.compte = '706901') as export_ht,
           -- documents créés après la saisie de la prévision : viennent en déduction du montant saisi
           sum(m.montant * da.part) filter (where pv.date_saisie is not null
                                    and coalesce(da.cree_le, m.date_mouvement::timestamptz) > pv.date_saisie) as depuis_prevision
    from public.fin_v_mouvements m
    join public.fin_documents_affaires da on da.type_document = m.type_document and da.document_id = m.document_id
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
  select b.record_id, b.clef, b.nom, b.pole, b.etat_interne, b.marche_pi, round(b.fact, 2), round(b.fact_ex, 2), round(b.raf, 2),
         b.date_fin_estimee, b.prevision, b.date_saisie, b.saisi_par, round(b.prevision_restante, 2),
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
$function$;

create or replace function public.fin_qualite(p_exercice text, p_date_arrete date default current_date)
returns table (categorie text, gravite text, reference text, libelle text, montant numeric, detail text)
language sql
stable
set search_path to ''
as $function$
  -- Affaires actives non projetées ou incohérentes
  select 'Affaires'::text, case when p.anomalie like '%non projetée%' then 'bloquant' else 'important' end,
         p.clef, p.nom, p.reste_a_facturer, p.anomalie
  from public.fin_projection_affaires(p_exercice, p_date_arrete) p
  where p.anomalie is not null
    and (p.etat_interne in ('Etude', 'Chantier', 'En Cours', 'Livré', 'AO') or p.etat_interne is null)
    and (p.reste_a_facturer > 0 or p.anomalie like 'honoraires facturés%')

  union all
  -- Mouvements écartés faute de correspondance, ou en conflit avec la source de vérité du compte (règle n°7)
  select 'Mouvements écartés', case when m.traitement in ('non_mappe', 'compte_inconnu') then 'bloquant' else 'important' end,
         m.origine || ' / ' || m.code_source, min(m.tiers), sum(m.montant),
         case m.traitement
           when 'non_mappe' then 'code source sans correspondance : ajouter une ligne dans fin_mapping_sources'
           when 'compte_inconnu' then 'compte absent du plan de comptes de référence (fin_mapping_comptes)'
           when 'exclu_source' then 'compte alimenté par une autre source : possible double comptage, mouvement écarté'
           when 'a_verifier' then 'opération bancaire rapprochée de plusieurs éléments : montant non réparti'
         end || ' (' || count(*) || ' mouvement(s))'
  from public.fin_v_mouvements m
  where m.exercice = p_exercice and m.traitement in ('non_mappe', 'compte_inconnu', 'exclu_source', 'a_verifier')
  group by m.origine, m.code_source, m.traitement
  having sum(abs(m.montant)) >= 0.01

  union all
  -- Lignes de vente sans classification (comptées en honoraires France par défaut)
  select 'Ventes', 'important', m.document_number, min(m.tiers), sum(m.montant),
         'ligne(s) sans classification Evoliz : comptée(s) en honoraires France (706020) par défaut'
  from public.fin_v_mouvements m
  where m.exercice = p_exercice and m.origine = 'evoliz_ventes' and m.code_source = '(sans classification)'
  group by m.document_number

  union all
  -- Factures de l'exercice non rattachées à une affaire Airtable
  select 'Ventes', 'important', da.document_number, min(m.tiers), sum(m.montant * da.part),
         'document de vente sans affaire Airtable (numéro absent de la table Facture) : exclu de la marge et du reste à facturer'
  from public.fin_documents_affaires da
  join public.fin_v_mouvements m on m.type_document = da.type_document and m.document_id = da.document_id and m.origine = 'evoliz_ventes'
  where m.exercice = p_exercice and da.affaire_record_id is null
  group by da.document_number

  union all
  -- Numéro présent plusieurs fois dans la table Facture d'Airtable (règle n°7 : réparti, pas additionné)
  select 'Ventes', 'important', da.document_number, min(m.tiers), sum(m.montant),
         'numéro présent ' || max(da.nb_rattachements) || ' fois dans la table Facture d''Airtable : montant réparti au prorata des montants HT Airtable (vérifier qu''il ne s''agit pas d''un doublon)'
  from (select distinct type_document, document_id, document_number, nb_rattachements
        from public.fin_documents_affaires where nb_rattachements > 1) da
  join public.fin_v_mouvements m on m.type_document = da.type_document and m.document_id = da.document_id and m.origine = 'evoliz_ventes'
  where m.exercice = p_exercice
  group by da.document_number

  union all
  -- Achats en brouillon (exclus du réalisé)
  select 'Achats', 'important', m.document_number, min(m.tiers), sum(m.montant),
         'achat en brouillon dans Evoliz (statut filled) : exclu du réalisé'
  from public.fin_v_mouvements m
  where m.exercice = p_exercice and m.traitement = 'exclu_brouillon'
  group by m.document_number

  union all
  -- Prélèvements classés « ticket restaurant » sans TVA : probablement des cartes cadeaux (A35)
  select 'Achats', 'important', m.document_number, min(m.tiers), sum(m.montant),
         'classé A18 (titres-restaurant) mais sans TVA : écarté comme valeur faciale ; s''il s''agit de cartes cadeaux, le classer en A35'
  from public.fin_v_mouvements m
  where m.exercice = p_exercice and m.compte = '437900' and m.traitement = 'exclu_bilan'
    and not exists (select 1 from public.fin_v_mouvements c
                    where c.document_id = m.document_id and c.type_document = m.type_document and c.compte = '622100' and c.montant > 0)
  group by m.document_number

  union all
  -- Charges à étaler sans période de couverture : factures au-dessus du seuil et nettement supérieures
  -- au rythme mensuel du compte (abonnement annuel, prime d'assurance…), les factures mensuelles n'ayant pas à être étalées
  select 'Charges à étaler', 'important', m.document_number, min(m.tiers), sum(m.montant),
         'compte à étaler (' || m.compte || ') sans période : saisir les dates de début et de fin dans Evoliz ou dans fin_etalements'
  from public.fin_v_mouvements m
  join public.fin_mapping_comptes mc on mc.compte = m.compte and mc.a_etaler
  where m.exercice = p_exercice and m.traitement = 'retenu' and m.origine = 'evoliz_achats' and m.debut_periode is null
  group by m.document_number, m.compte
  having sum(m.montant) >= coalesce(public.fin_parametre(p_exercice, 'seuil_etalement'), 500)
     and sum(m.montant) > 1.5 * coalesce((select avg(r.montant) from public.fin_v_realise_mensuel r
                                          where r.exercice = p_exercice and r.compte = m.compte), 0)

  union all
  -- Paramètres à saisir ou repris par défaut de l'exercice précédent
  select 'Paramètres', case when p.valeur is null then 'bloquant' else 'important' end, p.cle, p.libelle, p.valeur,
         coalesce(p.commentaire, 'valeur à saisir')
  from public.fin_parametres p
  where p.exercice = p_exercice
    and (p.valeur is null or p.commentaire ilike '%reprise par défaut%' or p.commentaire ilike 'à saisir%')

  union all
  -- Synchronisations : dernière exécution en erreur, ou aucune réussite depuis 36 heures
  select 'Synchronisation', 'bloquant', s.source || ' / ' || s.ressource, 'Dernière synchronisation en erreur', null::numeric, s.erreur
  from (select distinct on (source, ressource) source, ressource, statut, erreur
        from public.fin_sync_log where ressource <> 'connexion' order by source, ressource, id desc) s
  where s.statut = 'erreur'
  union all
  select 'Synchronisation', 'bloquant', src.source, 'Aucune synchronisation réussie depuis 36 heures', null::numeric, null
  from (values ('evoliz'), ('payfit'), ('airtable')) as src(source)
  where not exists (select 1 from public.fin_sync_log l where l.source = src.source and l.statut = 'succes' and l.debut > now() - interval '36 hours')
$function$;

select public.fin_rafraichir_mouvements(true);
