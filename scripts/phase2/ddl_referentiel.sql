-- =====================================================================
-- Outil de suivi financier : phase 2, référentiel et paramètres
--
-- fin_mapping_comptes  : plan de comptes de référence (structure du compte de
--                        résultat SOFECA), avec une source de vérité par compte.
-- fin_mapping_sources  : correspondance des codes sources (classifications et
--                        affectations Evoliz, comptes Payfit) vers les comptes FEC.
-- fin_parametres       : paramètres par exercice (clôture, IS, intéressement…).
-- fin_hypotheses_rh    : hypothèses de masse salariale (agrégats, aucun nom).
-- fin_etalements       : périodes de couverture saisies pour les charges à étaler.
-- fin_historique       : agrégats des plaquettes annuelles.
-- fin_fec              : écritures du FEC (données de paie individuelles agrégées).
-- fin_snapshots        : instantanés mensuels de la prévision.
-- =====================================================================

create table public.fin_mapping_comptes (
  compte text primary key check (compte ~ '^\d{6}$'),
  libelle text not null,
  agregat text not null check (agregat in (
    'chiffre_affaires', 'autres_produits', 'achats_charges_externes', 'impots_taxes', 'salaires',
    'charges_sociales', 'dotations', 'autres_charges', 'produits_financiers', 'charges_financieres',
    'produits_exceptionnels', 'charges_exceptionnelles', 'impot_societes')),
  sous_agregat text,
  source_verite text not null check (source_verite in ('evoliz', 'payfit', 'parametre', 'calcul')),
  recurrent boolean not null default false,
  a_etaler boolean not null default false,
  fixe boolean not null default false,
  commentaire text,
  modifie_le timestamptz not null default now()
);
comment on table public.fin_mapping_comptes is 'Plan de comptes de référence. source_verite : seule source dont les mouvements sont retenus pour ce compte (règle n°7).';
comment on column public.fin_mapping_comptes.recurrent is 'Extrapolé jusqu''au 30 juin (moyenne des 3 derniers mois clos).';
comment on column public.fin_mapping_comptes.a_etaler is 'Charge répartie prorata temporis sur sa période de couverture.';
comment on column public.fin_mapping_comptes.fixe is 'Charge fixe pour le calcul du point mort.';

create table public.fin_mapping_sources (
  source text not null check (source in (
    'evoliz_classification_vente', 'evoliz_classification_achat', 'evoliz_affectation_vente',
    'evoliz_affectation_achat', 'payfit')),
  code text not null,
  libelle text,
  compte_source text,
  compte_fec text,
  traitement text not null check (traitement in ('retenu', 'exclu_bilan', 'exclu_doublon', 'exclu_calcule', 'tickets_restaurant')),
  commentaire text,
  modifie_le timestamptz not null default now(),
  primary key (source, code)
);
comment on table public.fin_mapping_sources is 'Correspondance code source -> compte FEC. exclu_doublon : charge déjà fournie par une autre source ; exclu_calcule : charge calculée par le modèle (intéressement).';

create table public.fin_parametres (
  exercice text not null check (exercice ~ '^\d{4}-\d{4}$'),
  cle text not null,
  libelle text not null,
  compte_fec text references public.fin_mapping_comptes (compte),
  valeur numeric(16,4),
  unite text not null default 'eur' check (unite in ('eur', 'taux', 'nombre')),
  commentaire text,
  modifie_le timestamptz not null default now(),
  primary key (exercice, cle)
);
create index fin_parametres_compte_idx on public.fin_parametres (compte_fec);
comment on table public.fin_parametres is 'Paramètres par exercice. Une ligne avec compte_fec est un montant de clôture ajouté au compte ; les autres sont des paramètres de calcul.';

create table public.fin_hypotheses_rh (
  id bigint generated always as identity primary key,
  exercice text not null check (exercice ~ '^\d{4}-\d{4}$'),
  libelle text not null,
  mois_debut date not null check (extract(day from mois_debut) = 1),
  mois_fin date check (mois_fin is null or extract(day from mois_fin) = 1),
  salaires_mensuels numeric(14,2) not null default 0,
  charges_mensuelles numeric(14,2) not null default 0,
  montant_ponctuel numeric(14,2) not null default 0,
  compte_ponctuel text not null default '641300' references public.fin_mapping_comptes (compte),
  commentaire text,
  modifie_le timestamptz not null default now(),
  check (mois_fin is null or mois_fin >= mois_debut)
);
create index fin_hypotheses_rh_compte_idx on public.fin_hypotheses_rh (compte_ponctuel);
comment on table public.fin_hypotheses_rh is 'Hypothèses RH en agrégats (embauche, départ en négatif, augmentation, prime ponctuelle). Aucun nom.';

create table public.fin_etalements (
  buyid bigint primary key,
  date_debut date not null,
  date_fin date not null check (date_fin >= date_debut),
  commentaire text,
  modifie_le timestamptz not null default now()
);
comment on table public.fin_etalements is 'Période de couverture d''un achat Evoliz, quand elle n''est pas saisie dans Evoliz (champs startdate / enddate).';

create table public.fin_historique (
  exercice text primary key check (exercice ~ '^\d{4}-\d{4}$'),
  date_cloture date not null,
  ca_ht numeric(14,2),
  ca_france numeric(14,2),
  ca_export numeric(14,2),
  achats_charges_externes numeric(14,2),
  impots_taxes numeric(14,2),
  salaires numeric(14,2),
  charges_sociales numeric(14,2),
  dotations numeric(14,2),
  resultat_exploitation numeric(14,2),
  resultat_financier numeric(14,2),
  interessement_charge numeric(14,2),
  interessement_provision numeric(14,2),
  abondements numeric(14,2),
  impot_societes numeric(14,2),
  resultat_net numeric(14,2),
  source text not null default 'plaquette annuelle'
);

create table public.fin_fec (
  exercice text not null check (exercice ~ '^\d{4}-\d{4}$'),
  ligne integer not null,
  journal_code text not null,
  journal_lib text,
  ecriture_num text,
  ecriture_date date not null,
  compte_num text not null,
  compte_lib text,
  comp_aux_num text,
  comp_aux_lib text,
  piece_ref text,
  piece_date date,
  ecriture_lib text,
  debit numeric(14,2) not null default 0,
  credit numeric(14,2) not null default 0,
  ecriture_let text,
  date_let date,
  valid_date date,
  montant_devise numeric(14,2),
  idevise text,
  agrege boolean not null default false,
  primary key (exercice, ligne)
);
create index fin_fec_compte_idx on public.fin_fec (exercice, compte_num);
create index fin_fec_date_idx on public.fin_fec (exercice, ecriture_date);
comment on table public.fin_fec is 'FEC importé. Les lignes de rémunération et de versements individuels (42x, 641x, 645x, 647x, per diem 625300 hors journal de paie) sont agrégées par journal, date et compte, sans libellé (règle n°4).';

create table public.fin_snapshots (
  id bigint generated always as identity primary key,
  exercice text not null check (exercice ~ '^\d{4}-\d{4}$'),
  date_instantane date not null,
  cree_le timestamptz not null default now(),
  resultat jsonb not null,
  unique (exercice, date_instantane)
);

-- ---------------------------------------------------------------------
-- Sécurité. Lecture : associés. Écriture : associés sur les tables de saisie
-- (paramètres, hypothèses, étalements, indicateurs des comptes et correspondances).
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'fin_mapping_comptes', 'fin_mapping_sources', 'fin_parametres', 'fin_hypotheses_rh', 'fin_etalements',
    'fin_historique', 'fin_fec', 'fin_snapshots'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on table public.%I from authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (((select auth.jwt()) -> ''app_metadata'' ->> ''role'') = ''associe'')',
      t || '_lecture_associes', t);
  end loop;

  foreach t in array array['fin_mapping_comptes', 'fin_mapping_sources', 'fin_parametres', 'fin_hypotheses_rh', 'fin_etalements'] loop
    execute format('grant insert, update, delete on table public.%I to authenticated', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (((select auth.jwt()) -> ''app_metadata'' ->> ''role'') = ''associe'')',
      t || '_ajout_associes', t);
    execute format(
      'create policy %I on public.%I for update to authenticated using (((select auth.jwt()) -> ''app_metadata'' ->> ''role'') = ''associe'') with check (((select auth.jwt()) -> ''app_metadata'' ->> ''role'') = ''associe'')',
      t || '_modification_associes', t);
    execute format(
      'create policy %I on public.%I for delete to authenticated using (((select auth.jwt()) -> ''app_metadata'' ->> ''role'') = ''associe'')',
      t || '_suppression_associes', t);
  end loop;
end
$$;

revoke all on sequence public.fin_hypotheses_rh_id_seq from anon;
revoke all on sequence public.fin_snapshots_id_seq from anon, authenticated;
grant usage on sequence public.fin_hypotheses_rh_id_seq to authenticated;
