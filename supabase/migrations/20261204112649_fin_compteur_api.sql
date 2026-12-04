-- Compteur des appels aux API externes (Evoliz, Payfit, Airtable, Gmail), par jour, plateforme et origine
-- (synchronisation nocturne ou application), pour vérifier la consommation au regard des forfaits.
create table public.fin_compteur_api (
  jour date not null default current_date,
  plateforme text not null check (plateforme in ('evoliz', 'payfit', 'airtable', 'gmail')),
  origine text not null check (origine in ('synchronisation', 'application')),
  nb_appels integer not null default 0,
  primary key (jour, plateforme, origine)
);
comment on table public.fin_compteur_api is 'Nombre d''appels aux API externes par jour, plateforme et origine.';

alter table public.fin_compteur_api enable row level security;
revoke all on public.fin_compteur_api from anon;
revoke all on public.fin_compteur_api from authenticated;
grant select, insert, update on public.fin_compteur_api to authenticated;
create policy fin_compteur_api_lecture_associes on public.fin_compteur_api for select to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'associe');
create policy fin_compteur_api_ajout_associes on public.fin_compteur_api for insert to authenticated
  with check (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'associe');
create policy fin_compteur_api_maj_associes on public.fin_compteur_api for update to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'associe')
  with check (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'associe');

-- Ajoute p_nb appels au compteur du jour (droits de l'appelant : RLS appliquée)
create or replace function public.fin_compter_appels(p_plateforme text, p_origine text, p_nb integer default 1)
returns void
language sql
security invoker
set search_path to ''
as $function$
  insert into public.fin_compteur_api (jour, plateforme, origine, nb_appels)
  values (current_date, p_plateforme, p_origine, p_nb)
  on conflict (jour, plateforme, origine) do update set nb_appels = public.fin_compteur_api.nb_appels + excluded.nb_appels;
$function$;
revoke all on function public.fin_compter_appels(text, text, integer) from public, anon;
grant execute on function public.fin_compter_appels(text, text, integer) to authenticated, service_role;
