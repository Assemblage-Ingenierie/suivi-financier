-- =====================================================================
-- Outil de suivi financier : phase 1, ingestion des données sources
--
-- * Tables brutes fin_raw_* : copie des sources (Evoliz, Payfit, Airtable),
--   mise à jour par upsert sur l'identifiant source (synchronisation idempotente).
-- * fin_sync_log : journal de chaque synchronisation.
-- * Sécurité : RLS sur toutes les tables, lecture réservée aux utilisateurs
--   authentifiés dont app_metadata.role = 'associe', aucune écriture hors
--   clé secrète (Edge Functions). Aucun accès pour anon.
-- * Règle n°4 : aucune donnée de paie individuelle. Payfit et les opérations
--   bancaires liées au personnel ne sont stockés qu'en agrégats.
-- =====================================================================

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- Exercice comptable (1er juillet - 30 juin), ex. 2025-10-15 -> '2025-2026'
create or replace function public.fin_exercice(d date)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when d is null then null
    when extract(month from d) >= 7
      then extract(year from d)::int::text || '-' || (extract(year from d)::int + 1)::text
    else (extract(year from d)::int - 1)::text || '-' || extract(year from d)::int::text
  end
$$;

comment on function public.fin_exercice(date) is 'Exercice comptable du 1er juillet au 30 juin, au format AAAA-AAAA.';

-- ---------------------------------------------------------------------
-- Journal des synchronisations
-- ---------------------------------------------------------------------
create table public.fin_sync_log (
  id bigint generated always as identity primary key,
  source text not null check (source in ('evoliz', 'payfit', 'airtable')),
  ressource text not null,
  debut timestamptz not null default now(),
  fin timestamptz,
  statut text not null default 'en_cours' check (statut in ('en_cours', 'succes', 'erreur')),
  nb_recus integer,
  nb_enregistres integer,
  nb_absents integer,
  parametres jsonb,
  avertissements text[],
  erreur text
);
create index fin_sync_log_source_debut_idx on public.fin_sync_log (source, ressource, debut desc);
comment on table public.fin_sync_log is 'Une ligne par ressource synchronisée et par exécution.';

-- ---------------------------------------------------------------------
-- Evoliz
-- Colonnes communes : raw (document complet renvoyé par l'API), vu_le (dernière
-- synchronisation où le document était présent), absent_depuis (renseigné quand
-- le document n'est plus renvoyé par Evoliz sur la période synchronisée).
-- ---------------------------------------------------------------------
create table public.fin_raw_evoliz_factures (
  invoiceid bigint primary key,
  document_number text not null,
  typedoc text,
  documentdate date not null,
  duedate date,
  exercice text generated always as (public.fin_exercice(documentdate)) stored,
  statut text,
  client_id bigint,
  client_code text,
  client_nom text,
  devise text not null default 'EUR',
  taux_conversion numeric,
  total_ht numeric(14,2) not null,
  total_tva numeric(14,2),
  total_ttc numeric(14,2),
  montant_regle numeric(14,2),
  reste_a_regler numeric(14,2),
  total_ht_devise numeric(14,2),
  raw jsonb not null,
  vu_le timestamptz not null default now(),
  absent_depuis timestamptz
);
create index fin_raw_evoliz_factures_date_idx on public.fin_raw_evoliz_factures (documentdate);
create index fin_raw_evoliz_factures_numero_idx on public.fin_raw_evoliz_factures (document_number);
comment on column public.fin_raw_evoliz_factures.total_ht is 'HT en euros : contre-valeur à la date de facture pour les factures en devise.';

create table public.fin_raw_evoliz_avoirs (
  creditid bigint primary key,
  document_number text not null,
  documentdate date not null,
  exercice text generated always as (public.fin_exercice(documentdate)) stored,
  facture_origine text,
  date_facture_origine date,
  statut text,
  client_id bigint,
  client_code text,
  client_nom text,
  devise text not null default 'EUR',
  taux_conversion numeric,
  total_ht numeric(14,2) not null,
  total_tva numeric(14,2),
  total_ttc numeric(14,2),
  montant_regle numeric(14,2),
  reste_a_regler numeric(14,2),
  raw jsonb not null,
  vu_le timestamptz not null default now(),
  absent_depuis timestamptz
);
create index fin_raw_evoliz_avoirs_date_idx on public.fin_raw_evoliz_avoirs (documentdate);
comment on column public.fin_raw_evoliz_avoirs.total_ht is 'Montant négatif (convention Evoliz).';

create table public.fin_raw_evoliz_achats (
  buyid bigint primary key,
  document_number text not null,
  documentdate date not null,
  duedate date,
  exercice text generated always as (public.fin_exercice(documentdate)) stored,
  statut text,
  brouillon boolean generated always as (statut = 'filled') stored,
  fournisseur_id bigint,
  fournisseur_nom text,
  libelle text,
  total_ht numeric(14,2) not null,
  total_tva numeric(14,2),
  total_ttc numeric(14,2),
  montant_regle numeric(14,2),
  reste_a_regler numeric(14,2),
  date_debut_periode date,
  date_fin_periode date,
  raw jsonb not null,
  vu_le timestamptz not null default now(),
  absent_depuis timestamptz
);
create index fin_raw_evoliz_achats_date_idx on public.fin_raw_evoliz_achats (documentdate);
comment on column public.fin_raw_evoliz_achats.brouillon is 'Statut Evoliz filled : achat non validé, exclu du réalisé (décision du 20/10/2026).';

create table public.fin_raw_evoliz_avoirs_fournisseurs (
  supplier_creditid bigint primary key,
  document_number text not null,
  documentdate date not null,
  exercice text generated always as (public.fin_exercice(documentdate)) stored,
  statut text,
  fournisseur_id bigint,
  fournisseur_nom text,
  libelle text,
  total_ht numeric(14,2) not null,
  total_tva numeric(14,2),
  total_ttc numeric(14,2),
  raw jsonb not null,
  vu_le timestamptz not null default now(),
  absent_depuis timestamptz
);
create index fin_raw_evoliz_avoirs_fournisseurs_date_idx on public.fin_raw_evoliz_avoirs_fournisseurs (documentdate);
comment on column public.fin_raw_evoliz_avoirs_fournisseurs.total_ht is 'Montant positif (convention Evoliz) : à soustraire des achats.';

create table public.fin_raw_evoliz_paiements (
  paymentid bigint primary key,
  paydate date not null,
  exercice text generated always as (public.fin_exercice(paydate)) stored,
  type_document text,
  document_id bigint,
  document_number text,
  client_id bigint,
  client_nom text,
  montant numeric(14,2) not null,
  montant_devise numeric(14,2),
  raw jsonb not null,
  vu_le timestamptz not null default now(),
  absent_depuis timestamptz
);
create index fin_raw_evoliz_paiements_date_idx on public.fin_raw_evoliz_paiements (paydate);
create index fin_raw_evoliz_paiements_document_idx on public.fin_raw_evoliz_paiements (document_number);

create table public.fin_raw_evoliz_operations_bancaires (
  bank_itemid bigint primary key,
  bank_id bigint not null,
  date_operation date not null,
  exercice text generated always as (public.fin_exercice(date_operation)) stored,
  montant numeric(14,2) not null,
  libelle text,
  rapprochee boolean,
  elements jsonb,
  raw jsonb not null,
  vu_le timestamptz not null default now(),
  absent_depuis timestamptz
);
create index fin_raw_evoliz_operations_bancaires_date_idx on public.fin_raw_evoliz_operations_bancaires (date_operation);
comment on table public.fin_raw_evoliz_operations_bancaires is 'Opérations bancaires hors personnel. Les opérations affectées à un compte de personnel (42x, 641, 645, 647) sont dans fin_raw_evoliz_operations_personnel, agrégées.';

create table public.fin_raw_evoliz_operations_personnel (
  date_operation date not null,
  bank_id bigint not null,
  affectation_code text not null,
  exercice text generated always as (public.fin_exercice(date_operation)) stored,
  compte text,
  montant numeric(14,2) not null,
  nb_operations integer not null,
  vu_le timestamptz not null default now(),
  primary key (date_operation, bank_id, affectation_code)
);
comment on table public.fin_raw_evoliz_operations_personnel is 'Agrégat par jour et par affectation des opérations bancaires de personnel (paie, per diem, intéressement, abondement). Aucun libellé ni montant individuel.';

create table public.fin_raw_evoliz_banques (
  bankid bigint primary key,
  libelle text,
  nom_banque text,
  compte text,
  journal text,
  actif boolean,
  solde numeric(14,2),
  date_solde date,
  raw jsonb not null,
  vu_le timestamptz not null default now(),
  absent_depuis timestamptz
);

create table public.fin_raw_evoliz_soldes_bancaires (
  bankid bigint not null,
  date_solde date not null,
  solde numeric(14,2) not null,
  releve_le timestamptz not null default now(),
  primary key (bankid, date_solde)
);
comment on table public.fin_raw_evoliz_soldes_bancaires is 'Historique des soldes Evoliz relevés à chaque synchronisation.';

create table public.fin_raw_evoliz_referentiel (
  type text not null check (type in ('classification_vente', 'classification_achat', 'affectation_vente', 'affectation_achat')),
  id bigint not null,
  code text,
  libelle text,
  compte text,
  compte_tva text,
  taux numeric,
  actif boolean,
  raw jsonb not null,
  vu_le timestamptz not null default now(),
  absent_depuis timestamptz,
  primary key (type, id)
);
comment on table public.fin_raw_evoliz_referentiel is 'Classifications et affectations Evoliz avec le compte comptable configuré dans Evoliz (avant correspondance).';

-- ---------------------------------------------------------------------
-- Payfit : agrégats mensuels par compte uniquement (règle n°4)
-- ---------------------------------------------------------------------
create table public.fin_raw_payfit_mois (
  mois date primary key check (extract(day from mois) = 1),
  statut_paie text,
  fin_paie timestamptz,
  nb_lignes_source integer,
  synchronise_le timestamptz not null default now()
);

create table public.fin_raw_payfit_journal (
  mois date not null references public.fin_raw_payfit_mois (mois) on delete cascade,
  compte text not null,
  libelle text,
  debit numeric(14,2) not null default 0,
  credit numeric(14,2) not null default 0,
  nb_lignes integer not null,
  date_ecriture date,
  vu_le timestamptz not null default now(),
  primary key (mois, compte)
);
comment on table public.fin_raw_payfit_journal is 'Journal de paie Payfit agrégé par mois et par compte Payfit (7 chiffres). Aucun nom, aucun identifiant de contrat.';

-- ---------------------------------------------------------------------
-- Airtable
-- ---------------------------------------------------------------------
create table public.fin_raw_airtable_affaires (
  record_id text primary key,
  clef text,
  nom text,
  pole text,
  etat_interne text,
  contrat text,
  client text,
  marche_pi numeric(14,2),
  frais_gf numeric(14,2),
  frais_remboursable numeric(14,2),
  type_frais text,
  date_demarrage date,
  date_fin_estimee date,
  facturation_prevue_exercice numeric(14,2),
  champs jsonb not null,
  vu_le timestamptz not null default now(),
  absent_depuis timestamptz
);
comment on column public.fin_raw_airtable_affaires.marche_pi is 'Montant signé qui fait foi (décision du 20/10/2026).';

create table public.fin_raw_airtable_factures (
  record_id text primary key,
  numero text,
  numero_norm text generated always as (upper(btrim(numero))) stored,
  date_facture date,
  exercice text generated always as (public.fin_exercice(date_facture)) stored,
  total_ht numeric(14,2),
  total_tva numeric(14,2),
  annule boolean not null default false,
  affaire_ids text[],
  champs jsonb not null,
  vu_le timestamptz not null default now(),
  absent_depuis timestamptz
);
create index fin_raw_airtable_factures_numero_idx on public.fin_raw_airtable_factures (numero_norm);
comment on table public.fin_raw_airtable_factures is 'Sert uniquement au rattachement facture -> affaire (clé : numéro de facture). Les montants font foi dans Evoliz.';

create table public.fin_raw_airtable_temps (
  affaire_record_id text not null,
  mois date not null check (extract(day from mois) = 1),
  unite text not null,
  temps numeric(12,3) not null,
  nb_saisies integer not null,
  vu_le timestamptz not null default now(),
  primary key (affaire_record_id, mois, unite)
);
comment on table public.fin_raw_airtable_temps is 'Temps passé (table Tps W) agrégé par affaire, mois et unité. Aucun nom de collaborateur.';

-- ---------------------------------------------------------------------
-- Sécurité : RLS + privilèges minimaux sur toutes les tables fin_
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'fin_sync_log',
    'fin_raw_evoliz_factures', 'fin_raw_evoliz_avoirs', 'fin_raw_evoliz_achats',
    'fin_raw_evoliz_avoirs_fournisseurs', 'fin_raw_evoliz_paiements',
    'fin_raw_evoliz_operations_bancaires', 'fin_raw_evoliz_operations_personnel',
    'fin_raw_evoliz_banques', 'fin_raw_evoliz_soldes_bancaires', 'fin_raw_evoliz_referentiel',
    'fin_raw_payfit_mois', 'fin_raw_payfit_journal',
    'fin_raw_airtable_affaires', 'fin_raw_airtable_factures', 'fin_raw_airtable_temps'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on table public.%I from authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (((select auth.jwt()) -> ''app_metadata'' ->> ''role'') = ''associe'')',
      t || '_lecture_associes', t
    );
  end loop;
end
$$;

revoke all on sequence public.fin_sync_log_id_seq from anon, authenticated;
