-- =====================================================================
-- Facturation prévue par affaire et par exercice : champs Airtable
-- « Facturation prévue » (montant) et « Exercice facturation prévue »
-- (choix unique 26/27, 27/28…) dans la table Affaire.
-- Remplace la colonne unique facturation_prevue_exercice (jamais alimentée).
-- =====================================================================

alter table public.fin_raw_airtable_affaires drop column facturation_prevue_exercice;

create table public.fin_raw_airtable_previsions (
  affaire_record_id text not null,
  exercice text not null check (exercice ~ '^\d{4}-\d{4}$'),
  montant numeric(14,2) not null,
  champ_source text not null,
  vu_le timestamptz not null default now(),
  primary key (affaire_record_id, exercice)
);
comment on table public.fin_raw_airtable_previsions is 'Facturation prévue saisie dans Airtable, par affaire et par exercice (prioritaire sur la projection linéaire, cahier des charges 7.1.4).';

alter table public.fin_raw_airtable_previsions enable row level security;
revoke all on table public.fin_raw_airtable_previsions from anon;
revoke insert, update, delete, truncate, references, trigger on table public.fin_raw_airtable_previsions from authenticated;
grant select on table public.fin_raw_airtable_previsions to authenticated;
create policy fin_raw_airtable_previsions_lecture_associes on public.fin_raw_airtable_previsions
  for select to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'associe');
