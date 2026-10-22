-- Phase 4 : passage à un nouvel exercice, chaque 1er juillet à 5 h 30 UTC.
-- 1. Paramètres du nouvel exercice repris de l'exercice qui se termine, avec la mention « reprise par
--    défaut » : ils apparaissent dans le panneau qualité jusqu'à leur validation par un associé.
-- 2. Instantané final de l'exercice qui se termine (arrêté au 30 juin).
create or replace function public.fin_ouvrir_exercice(p_date date default current_date)
returns integer
language plpgsql
set search_path to ''
as $function$
declare
  v_nouvel text := public.fin_exercice(p_date);
  v_precedent text := public.fin_exercice(p_date - 1);
  v_nb integer;
begin
  if v_nouvel = v_precedent then
    raise exception 'fin_ouvrir_exercice : % n''est pas le premier jour d''un exercice', p_date;
  end if;
  insert into public.fin_parametres (exercice, cle, libelle, compte_fec, valeur, unite, commentaire)
  select v_nouvel, p.cle, p.libelle, p.compte_fec, p.valeur, p.unite,
         'Valeur ' || v_precedent || ' reprise par défaut : à valider'
  from public.fin_parametres p
  where p.exercice = v_precedent
  on conflict (exercice, cle) do nothing;
  get diagnostics v_nb = row_count;
  perform public.fin_creer_snapshot(v_precedent);
  return v_nb;
end
$function$;

revoke all on function public.fin_ouvrir_exercice(date) from public, anon, authenticated;

select cron.schedule(
  'fin-ouverture-exercice',
  '30 5 1 7 *',
  $$ select public.fin_ouvrir_exercice(); $$
);
