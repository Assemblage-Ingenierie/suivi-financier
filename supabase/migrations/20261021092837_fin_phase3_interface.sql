-- =====================================================================
-- Outil de suivi financier : phase 3, données de l'interface
--
-- fin_previsions_affaires   : « reste à facturer prévu d'ici le 30 juin », saisi dans l'application
--                             (journal : chaque saisie est conservée, la plus récente fait foi)
-- fin_projection_affaires() : utilise la prévision saisie, diminuée des factures créées depuis la saisie
-- date de fin               : modifiable par les associés (l'application l'écrit aussi dans Airtable)
-- Indicateurs (cahier des charges §8) : carnet de commandes, délai de paiement, point mort,
--                             marge par affaire, trésorerie prévisionnelle ; instantanés.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Prévisions saisies dans l'application
-- ---------------------------------------------------------------------
create table public.fin_previsions_affaires (
  id bigint generated always as identity primary key,
  affaire_record_id text not null,
  exercice text not null check (exercice ~ '^\d{4}-\d{4}$'),
  montant_restant numeric(14,2) check (montant_restant is null or montant_restant >= 0),
  date_saisie timestamptz not null default now(),
  saisi_par text default (auth.jwt() ->> 'email'),
  commentaire text
);
create index fin_previsions_affaires_idx on public.fin_previsions_affaires (affaire_record_id, exercice, date_saisie desc);
comment on table public.fin_previsions_affaires is 'Reste à facturer prévu d''ici la fin de l''exercice, saisi par un associé. Journal : la saisie la plus récente fait foi ; montant_restant vide = revenir à la projection par la date de fin.';

alter table public.fin_previsions_affaires enable row level security;
revoke all on table public.fin_previsions_affaires from anon;
revoke update, delete, truncate, references, trigger on table public.fin_previsions_affaires from authenticated;
grant select, insert on table public.fin_previsions_affaires to authenticated;
grant usage on sequence public.fin_previsions_affaires_id_seq to authenticated;
revoke all on sequence public.fin_previsions_affaires_id_seq from anon;
create policy fin_previsions_affaires_lecture_associes on public.fin_previsions_affaires for select to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'associe');
create policy fin_previsions_affaires_ajout_associes on public.fin_previsions_affaires for insert to authenticated
  with check (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'associe');

-- Date de fin modifiable par les associés (reflet immédiat de l'écriture faite dans Airtable par l'application)
grant update (date_fin_estimee) on table public.fin_raw_airtable_affaires to authenticated;
create policy fin_raw_airtable_affaires_date_fin_associes on public.fin_raw_airtable_affaires for update to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'associe')
  with check (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'associe');

-- ---------------------------------------------------------------------
-- Projection par affaire (remplace la version de la phase 2 : prévision saisie dans l'application)
-- ---------------------------------------------------------------------
drop function if exists public.fin_projection_affaires(text, date);
create function public.fin_projection_affaires(p_exercice text, p_date_arrete date default current_date)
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

-- ---------------------------------------------------------------------
-- Carnet de commandes (§8.6) : reste à facturer des affaires signées actives, par pôle et zone
-- ---------------------------------------------------------------------
create or replace function public.fin_carnet_commandes(p_exercice text, p_date_arrete date default current_date)
returns table (pole text, zone text, nb_affaires bigint, reste_a_facturer numeric, projete_exercice numeric, au_dela numeric, non_projete numeric)
language sql
stable
set search_path = ''
as $$
  select coalesce(p.pole, '(sans pôle)'),
         case when p.export then 'Export' when p.export = false then 'France' else 'À déterminer' end,
         count(*), round(sum(p.reste_a_facturer), 2), round(sum(p.projete), 2),
         round(sum(p.reste_a_facturer - p.projete) filter (where p.methode <> 'non projetée'), 2),
         round(sum(p.reste_a_facturer) filter (where p.methode = 'non projetée'), 2)
  from public.fin_projection_affaires(p_exercice, p_date_arrete) p
  where p.etat_interne in ('Etude', 'Chantier', 'En Cours', 'Livré') and p.reste_a_facturer > 0
  group by 1, 2
  order by 1, 2
$$;

-- ---------------------------------------------------------------------
-- Délai moyen de paiement clients (§8.3), sur les encaissements des 12 derniers mois, pondéré par les montants
-- ---------------------------------------------------------------------
create or replace function public.fin_dso(p_date_arrete date default current_date)
returns table (niveau text, libelle text, nb_factures bigint, montant_encaisse numeric, dso_jours numeric)
language sql
stable
set search_path = ''
as $$
  with p as (
    select pa.paydate, pa.montant, f.invoiceid, f.documentdate, coalesce(f.client_nom, '(client inconnu)') as client,
           coalesce((select sum(m.montant) filter (where m.compte = '706901') / nullif(sum(m.montant), 0)
                     from public.fin_v_mouvements m
                     where m.type_document = 'facture' and m.document_id = f.invoiceid and m.origine = 'evoliz_ventes'), 0) > 0.5 as export
    from public.fin_raw_evoliz_paiements pa
    join public.fin_raw_evoliz_factures f on f.invoiceid = pa.document_id
    where pa.type_document = 'facture' and pa.absent_depuis is null and pa.montant > 0
      and pa.paydate > p_date_arrete - 365 and pa.paydate <= p_date_arrete
  )
  select 'global', 'Toutes factures', count(distinct invoiceid), round(sum(montant), 2),
         round(sum(montant * (paydate - documentdate)) / nullif(sum(montant), 0), 0) from p
  union all
  select 'zone', case when export then 'Export' else 'France' end, count(distinct invoiceid), round(sum(montant), 2),
         round(sum(montant * (paydate - documentdate)) / nullif(sum(montant), 0), 0) from p group by export
  union all
  select 'client', client, count(distinct invoiceid), round(sum(montant), 2),
         round(sum(montant * (paydate - documentdate)) / nullif(sum(montant), 0), 0) from p group by client
$$;

-- ---------------------------------------------------------------------
-- Point mort (§8.2) : CA minimal couvrant les charges fixes, au taux de marge sur coûts variables projeté
-- ---------------------------------------------------------------------
create or replace function public.fin_point_mort(p_exercice text, p_date_arrete date default current_date)
returns table (chiffre_affaires numeric, charges_fixes numeric, charges_variables numeric, taux_marge_cout_variable numeric,
               point_mort numeric, marge_securite numeric, couverture_pct numeric)
language sql
stable
set search_path = ''
as $$
  with d as (
    select x.*, mc.fixe, x.realise + x.projete + x.parametre as total
    from public.fin_resultat_detail(p_exercice, p_date_arrete) x
    join public.fin_mapping_comptes mc on mc.compte = x.compte
  ),
  s as (
    select sum(total) filter (where agregat = 'chiffre_affaires') as ca,
           sum(total) filter (where fixe and agregat in ('achats_charges_externes', 'impots_taxes', 'salaires', 'charges_sociales', 'dotations', 'autres_charges')) as fixes,
           sum(total) filter (where not fixe and agregat in ('achats_charges_externes', 'impots_taxes', 'salaires', 'charges_sociales', 'autres_charges')
                                and coalesce(sous_agregat, '') <> 'interessement') as variables
    from d
  )
  select round(ca, 2), round(fixes, 2), round(variables, 2),
         round((ca - variables) / nullif(ca, 0), 4),
         round(fixes / nullif((ca - variables) / nullif(ca, 0), 0), 2),
         round(ca - fixes / nullif((ca - variables) / nullif(ca, 0), 0), 2),
         round(100 * ca / nullif(fixes / nullif((ca - variables) / nullif(ca, 0), 0), 0), 1)
  from s
$$;

-- ---------------------------------------------------------------------
-- Marge par affaire (§8.4 et 8.5) : honoraires de l'exercice moins temps passé valorisé.
-- La sous-traitance n'est pas rattachée aux affaires (achats Evoliz sans code analytique).
-- ---------------------------------------------------------------------
create or replace function public.fin_marge_affaires(p_exercice text, p_date_arrete date default current_date)
returns table (record_id text, clef text, nom text, pole text, etat_interne text, honoraires numeric, jours numeric,
               cout_journalier numeric, cout_temps numeric, marge numeric, taux_marge numeric, reste_a_facturer numeric)
language sql
stable
set search_path = ''
as $$
  with t as (
    select t.affaire_record_id,
           sum(case when t.unite = 'heures' then t.temps / coalesce(public.fin_parametre(p_exercice, 'heures_par_jour'), 7) else t.temps end) as jours
    from public.fin_raw_airtable_temps t
    where public.fin_exercice(t.mois) = p_exercice and t.mois <= p_date_arrete
    group by 1
  ),
  p as (select * from public.fin_projection_affaires(p_exercice, p_date_arrete))
  select coalesce(p.record_id, t.affaire_record_id), p.clef, p.nom, p.pole, p.etat_interne,
         round(coalesce(p.honoraires_factures_exercice, 0), 2), round(coalesce(t.jours, 0), 2), c.cj,
         round(coalesce(t.jours, 0) * c.cj, 2),
         round(coalesce(p.honoraires_factures_exercice, 0) - coalesce(t.jours, 0) * c.cj, 2),
         round((coalesce(p.honoraires_factures_exercice, 0) - coalesce(t.jours, 0) * c.cj) / nullif(p.honoraires_factures_exercice, 0), 4),
         p.reste_a_facturer
  from p
  full join t on t.affaire_record_id = p.record_id
  cross join lateral (
    select coalesce(public.fin_parametre(p_exercice, 'cout_journalier_' || coalesce(p.pole, '')),
                    public.fin_parametre(p_exercice, 'cout_journalier'), 0) as cj
  ) c
  where coalesce(p.honoraires_factures_exercice, 0) <> 0 or coalesce(t.jours, 0) <> 0
$$;

-- ---------------------------------------------------------------------
-- Trésorerie prévisionnelle à la fin de l'exercice (§8.1). Estimation : chaque composante est détaillée.
-- Montants positifs = encaissements, négatifs = décaissements.
-- ---------------------------------------------------------------------
create or replace function public.fin_tresorerie(p_exercice text, p_date_arrete date default current_date)
returns table (ordre integer, composante text, montant numeric, commentaire text)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_debut date := make_date(left(p_exercice, 4)::int, 7, 1);
  v_fin date := make_date(left(p_exercice, 4)::int + 1, 6, 30);
  v_d date := least(p_date_arrete, make_date(left(p_exercice, 4)::int + 1, 6, 30));
  v_debut_n1 date := make_date(left(p_exercice, 4)::int - 1, 7, 1);
  v_ex_n1 text := (left(p_exercice, 4)::int - 1) || '-' || left(p_exercice, 4);
  v_ex_n2 text := (left(p_exercice, 4)::int - 2) || '-' || (left(p_exercice, 4)::int - 1);
  v_jours numeric; v_solde numeric; v_tempo numeric; v_creances numeric; v_fournisseurs numeric;
  v_proj_fr numeric; v_proj_ex numeric; v_ratio_fr numeric; v_ratio_achats numeric; v_dso_fr numeric; v_dso_ex numeric;
  v_fr_fr numeric; v_fr_ex numeric; v_enc_fr numeric; v_enc_ex numeric;
  v_achats numeric; v_cloture numeric; v_paie numeric; v_tva numeric;
  v_is_n1 numeric; v_is_n2 numeric; v_is numeric := 0; v_is_com text := ''; v_is_param numeric;
  v_int_n1 numeric; v_int_verse numeric; v_abond numeric; v_abond_verse numeric; v_int numeric := 0;
  e date;
begin
  v_jours := greatest(v_fin - v_d, 0);

  -- Soldes bancaires des comptes actifs (dernier relevé à la date d'arrêté)
  select coalesce(sum(s.solde), 0) into v_solde
  from public.fin_raw_evoliz_banques b
  join lateral (select solde from public.fin_raw_evoliz_soldes_bancaires sb
                where sb.bankid = b.bankid and sb.date_solde <= v_d order by sb.date_solde desc limit 1) s on true
  where b.actif and b.absent_depuis is null;
  v_tempo := public.fin_parametre(p_exercice, 'solde_epargne_tempo');

  -- Créances clients et dettes fournisseurs (documents depuis le début de l'exercice précédent ; plus anciens non fiables)
  select coalesce(sum(reste_a_regler), 0) into v_creances from (
    select reste_a_regler from public.fin_raw_evoliz_factures where absent_depuis is null and documentdate >= v_debut_n1 and documentdate <= v_d
    union all
    select reste_a_regler from public.fin_raw_evoliz_avoirs where absent_depuis is null and documentdate >= v_debut_n1 and documentdate <= v_d) x;
  select coalesce(sum(reste_a_regler), 0) into v_fournisseurs from public.fin_raw_evoliz_achats
  where absent_depuis is null and not brouillon and documentdate >= v_debut_n1 and documentdate <= v_d;

  -- Facturation projetée, convertie en TTC (ratios observés depuis le début de l'exercice précédent) et décalée du délai de paiement
  select coalesce(sum(projete) filter (where not coalesce(export, false)), 0), coalesce(sum(projete) filter (where coalesce(export, false)), 0)
    into v_proj_fr, v_proj_ex from public.fin_projection_affaires(p_exercice, v_d);
  select coalesce(sum(f.total_ttc) / nullif(sum(f.total_ht), 0), 1.2) into v_ratio_fr
  from public.fin_raw_evoliz_factures f where f.documentdate >= v_debut_n1 and f.devise = 'EUR' and f.total_tva > 0;
  select coalesce(sum(a.total_ttc) / nullif(sum(a.total_ht), 0), 1.2) into v_ratio_achats
  from public.fin_raw_evoliz_achats a where a.documentdate >= v_debut_n1 and not a.brouillon;
  select max(dso_jours) filter (where libelle = 'France'), max(dso_jours) filter (where libelle = 'Export')
    into v_dso_fr, v_dso_ex from public.fin_dso(v_d) where niveau = 'zone';
  -- Facturation supposée régulière d'ici la fin d'exercice : seule la part facturée avant (fin - délai) est encaissée
  v_fr_fr := case when v_jours = 0 then 0 else greatest(v_jours - coalesce(v_dso_fr, 60), 0) / v_jours end;
  v_fr_ex := case when v_jours = 0 then 0 else greatest(v_jours - coalesce(v_dso_ex, 60), 0) / v_jours end;
  v_enc_fr := v_proj_fr * v_ratio_fr * v_fr_fr;
  v_enc_ex := v_proj_ex * v_fr_ex;

  -- Charges projetées décaissées d'ici la fin d'exercice
  select coalesce(sum(x.projete) filter (where x.agregat = 'achats_charges_externes'), 0) * v_ratio_achats,
         coalesce(sum(x.projete) filter (where x.agregat in ('salaires', 'charges_sociales', 'impots_taxes')
                                           and coalesce(x.sous_agregat, '') <> 'interessement'), 0),
         coalesce(sum(x.parametre) filter (where x.compte in ('616000', '635110', '648000')), 0)
    into v_achats, v_paie, v_cloture
  from public.fin_resultat_detail(p_exercice, v_d) x;

  -- TVA nette (prestations : exigible à l'encaissement) sur les flux projetés
  v_tva := (v_enc_fr - v_enc_fr / v_ratio_fr) - (v_achats - v_achats / v_ratio_achats);

  -- IS : acomptes trimestriels (25 % de l'IS du dernier exercice clos : 15/09, 15/12, 15/03, 15/06) et solde au 15/10
  v_is_param := public.fin_parametre(p_exercice, 'is_decaissements_restants');
  select impot_societes into v_is_n1 from public.fin_historique where exercice = v_ex_n1;
  select impot_societes into v_is_n2 from public.fin_historique where exercice = v_ex_n2;
  if v_is_param is not null then
    v_is := v_is_param; v_is_com := 'paramètre is_decaissements_restants';
  else
    if v_d < make_date(left(p_exercice, 4)::int, 10, 15) and v_is_n1 is not null then
      v_is := v_is + (v_is_n1 - 4 * 0.25 * coalesce(v_is_n2, 0));
      v_is_com := 'solde IS ' || v_ex_n1 || ' au 15/10 ; ';
    end if;
    foreach e in array array[make_date(left(p_exercice, 4)::int, 9, 15), make_date(left(p_exercice, 4)::int, 12, 15),
                             make_date(left(p_exercice, 4)::int + 1, 3, 15), make_date(left(p_exercice, 4)::int + 1, 6, 15)] loop
      if e > v_d then v_is := v_is + 0.25 * coalesce(v_is_n1, 0); v_is_com := v_is_com || 'acompte ' || to_char(e, 'DD/MM') || ' ; '; end if;
    end loop;
  end if;

  -- Intéressement de l'exercice précédent et abondement : versés avant le 30/11 (s'ils ne le sont pas déjà)
  v_int_n1 := coalesce(public.fin_parametre(p_exercice, 'interessement_provision_n1'), 0);
  select coalesce(sum(m.montant) filter (where m.compte = '641420'), 0), coalesce(sum(m.montant) filter (where m.compte = '647100'), 0)
    into v_int_verse, v_abond_verse
  from public.fin_v_mouvements m where m.exercice = p_exercice and m.date_mouvement <= v_d and m.compte in ('641420', '647100');
  v_abond := coalesce(public.fin_parametre(p_exercice, 'abondement_previsionnel'), 0);
  if v_int_verse = 0 then v_int := v_int + v_int_n1; end if;
  v_int := v_int + greatest(v_abond - v_abond_verse, 0);

  return query select * from (values
    (10, 'Solde des comptes bancaires actifs', round(v_solde, 2), 'Evoliz, dernier relevé au ' || to_char(v_d, 'DD/MM/YYYY')),
    (11, 'Épargne TEMPO+', round(coalesce(v_tempo, 0), 2), case when v_tempo is null then 'À SAISIR (paramètre solde_epargne_tempo)' else 'paramètre' end),
    (20, 'Créances clients à encaisser (TTC)', round(v_creances, 2), 'factures émises non réglées depuis le ' || to_char(v_debut_n1, 'DD/MM/YYYY')),
    (21, 'Encaissements de la facturation projetée France (TTC)', round(v_enc_fr, 2),
         round(v_proj_fr) || ' € HT projetés, délai de paiement ' || coalesce(v_dso_fr::text, '60 (par défaut)') || ' j'),
    (22, 'Encaissements de la facturation projetée export', round(v_enc_ex, 2),
         round(v_proj_ex) || ' € HT projetés, délai de paiement ' || coalesce(v_dso_ex::text, '60 (par défaut)') || ' j'),
    (30, 'Fournisseurs à payer (TTC)', round(-v_fournisseurs, 2), 'achats saisis non réglés'),
    (31, 'Achats et charges externes projetés (TTC)', round(-v_achats, 2), 'projection x ratio TTC/HT observé ' || round(v_ratio_achats, 3)),
    (32, 'Charges de clôture décaissables', round(-v_cloture, 2), 'régularisation Euromaf, impôts et taxes, autres charges'),
    (33, 'Paie projetée (salaires, charges, taxes sur salaires)', round(-v_paie, 2), 'projection Payfit + hypothèses RH'),
    (34, 'TVA nette sur les flux projetés', round(-v_tva, 2), 'TVA collectée sur encaissements France - TVA déductible sur achats'),
    (35, 'Impôt sur les sociétés', round(-v_is, 2), coalesce(nullif(v_is_com, ''), 'aucune échéance restante')),
    (36, 'Intéressement N-1 et abondement', round(-v_int, 2), 'versement avant le 30/11 (provision N-1 et abondement prévisionnel)')
  ) t(ordre, composante, montant, commentaire)
  union all
  select 100, 'Trésorerie prévisionnelle au ' || to_char(v_fin, 'DD/MM/YYYY'),
         round(v_solde + coalesce(v_tempo, 0) + v_creances + v_enc_fr + v_enc_ex - v_fournisseurs - v_achats - v_cloture - v_paie - v_tva - v_is - v_int, 2),
         'estimation';
end
$$;

-- ---------------------------------------------------------------------
-- Instantané de la prévision (§7.5) ; automatisé le 1er de chaque mois en phase 4
-- ---------------------------------------------------------------------
create or replace function public.fin_creer_snapshot(p_exercice text default public.fin_exercice(current_date))
returns bigint
language sql
set search_path = ''
as $$
  insert into public.fin_snapshots (exercice, date_instantane, resultat)
  select p_exercice, current_date, jsonb_build_object(
    'resultat', (select jsonb_agg(to_jsonb(r)) from public.fin_resultat(p_exercice, current_date) r),
    'tresorerie', (select jsonb_agg(to_jsonb(t)) from public.fin_tresorerie(p_exercice, current_date) t),
    'carnet', (select jsonb_agg(to_jsonb(c)) from public.fin_carnet_commandes(p_exercice, current_date) c))
  on conflict (exercice, date_instantane) do update set resultat = excluded.resultat, cree_le = now()
  returning id
$$;

-- Droits sur les nouvelles fonctions : associés (lecture), aucune pour anon ; instantané réservé au service
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('fin_projection_affaires', 'fin_carnet_commandes', 'fin_dso', 'fin_point_mort',
                                                         'fin_marge_affaires', 'fin_tresorerie', 'fin_creer_snapshot') loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end
$$;
revoke execute on function public.fin_creer_snapshot(text) from authenticated;

-- Paramètres des indicateurs
insert into public.fin_parametres (exercice, cle, libelle, compte_fec, valeur, unite, commentaire)
select e.exercice, p.cle, p.libelle, null, p.valeur, p.unite, p.commentaire
from (values ('2025-2026'), ('2026-2027')) as e(exercice)
cross join (values
  ('cout_journalier', 'Coût journalier chargé (valorisation du temps passé)', 316, 'eur',
   'À SAISIR OU VALIDER : valeur proposée = masse salariale chargée 2025-2026 / jours saisis dans Tps W (montants hors dépôt public). Un coût par pôle peut être ajouté (cout_journalier_STR, _ENV, _DEV).'),
  ('heures_par_jour', 'Heures par jour (conversion des saisies en heures)', 7, 'nombre', null)
) as p(cle, libelle, valeur, unite, commentaire);
-- (paramètre facultatif is_decaissements_restants : à ajouter seulement pour remplacer le calcul automatique de l'IS)
insert into public.fin_parametres (exercice, cle, libelle, compte_fec, valeur, unite, commentaire) values
  ('2026-2027', 'solde_epargne_tempo', 'Solde du compte épargne TEMPO+ (non visible dans Evoliz)', null, null, 'eur', 'À SAISIR');
