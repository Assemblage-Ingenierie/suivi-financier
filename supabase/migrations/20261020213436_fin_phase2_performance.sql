-- =====================================================================
-- Outil de suivi financier : phase 2, performance
--
-- Le dépouillement des documents Evoliz (lignes JSON) est coûteux : il était refait à chaque calcul,
-- au-delà du délai de 8 s accordé aux utilisateurs connectés. Les mouvements sont désormais calculés
-- une fois et rangés dans la table fin_mouvements (RLS associés), recalculée par pg_cron au plus
-- 5 minutes après une synchronisation réussie ou une modification des correspondances.
--   fin_v_mouvements_calcul : la définition (ex-fin_v_mouvements)
--   fin_mouvements          : le résultat stocké
--   fin_v_mouvements        : vue sur la table (les fonctions et vues existantes l'utilisent sans changement)
-- =====================================================================

alter view public.fin_v_mouvements rename to fin_v_mouvements_calcul;

create table public.fin_mouvements as select * from public.fin_v_mouvements_calcul;
create index fin_mouvements_exercice_idx on public.fin_mouvements (exercice, compte);
create index fin_mouvements_document_idx on public.fin_mouvements (type_document, document_id);
comment on table public.fin_mouvements is 'Mouvements calculés par fin_v_mouvements_calcul, recalculés par fin_rafraichir_mouvements() (pg_cron).';

alter table public.fin_mouvements enable row level security;
revoke all on table public.fin_mouvements from anon;
revoke insert, update, delete, truncate, references, trigger on table public.fin_mouvements from authenticated;
grant select on table public.fin_mouvements to authenticated;
create policy fin_mouvements_lecture_associes on public.fin_mouvements for select to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'associe');

create view public.fin_v_mouvements with (security_invoker = true) as select * from public.fin_mouvements;
comment on view public.fin_v_mouvements is 'Mouvements des sources rattachés à un compte (table fin_mouvements). traitement = retenu ou raison de l''exclusion.';

-- La vue du réalisé mensuel est rattachée à la nouvelle vue (même définition)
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
-- Recalcul de fin_mouvements
-- ---------------------------------------------------------------------
create table public.fin_rafraichissements (
  nom text primary key,
  fait_le timestamptz not null,
  nb_lignes integer
);
alter table public.fin_rafraichissements enable row level security;
revoke all on table public.fin_rafraichissements from anon;
revoke insert, update, delete, truncate, references, trigger on table public.fin_rafraichissements from authenticated;
grant select on table public.fin_rafraichissements to authenticated;
create policy fin_rafraichissements_lecture_associes on public.fin_rafraichissements for select to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'associe');

create or replace function public.fin_rafraichir_mouvements(p_force boolean default false)
returns text
language plpgsql
set search_path = ''
as $$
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
  insert into public.fin_rafraichissements (nom, fait_le, nb_lignes) values ('mouvements', now(), v_nb)
    on conflict (nom) do update set fait_le = excluded.fait_le, nb_lignes = excluded.nb_lignes;
  return v_nb || ' mouvements recalculés';
end
$$;
comment on function public.fin_rafraichir_mouvements(boolean) is 'Recalcule fin_mouvements si une synchronisation ou une correspondance a changé depuis le dernier calcul (ou si p_force).';

-- Mise à jour automatique de modifie_le sur les tables de saisie
create or replace function public.fin_maj_modifie_le()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.modifie_le := now();
  return new;
end
$$;
do $$
declare t text;
begin
  foreach t in array array['fin_mapping_comptes', 'fin_mapping_sources', 'fin_parametres', 'fin_hypotheses_rh', 'fin_etalements'] loop
    execute format('create trigger %I before update on public.%I for each row execute function public.fin_maj_modifie_le()', t || '_modifie_le', t);
  end loop;
end
$$;

-- Les fonctions fin_ ne sont pas appelables sans connexion ; le recalcul est réservé au service et à pg_cron
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'fin\_%' loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end
$$;
revoke execute on function public.fin_rafraichir_mouvements(boolean) from authenticated;
revoke execute on function public.fin_maj_modifie_le() from authenticated;

insert into public.fin_rafraichissements (nom, fait_le, nb_lignes)
  select 'mouvements', now(), count(*) from public.fin_mouvements;

select cron.schedule('fin-rafraichir-mouvements', '*/5 * * * *', $$ select public.fin_rafraichir_mouvements(); $$);
