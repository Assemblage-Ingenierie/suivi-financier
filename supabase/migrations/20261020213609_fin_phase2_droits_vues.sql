-- Les vues créées dans public reçoivent par défaut tous les droits pour anon et authenticated.
-- Elles sont en security_invoker (la RLS des tables s'applique), mais on retire tout droit superflu :
-- aucun pour anon, lecture seule pour authenticated.
do $$
declare v text;
begin
  foreach v in array array['fin_v_mouvements', 'fin_v_mouvements_calcul', 'fin_v_realise_mensuel', 'fin_v_documents_affaires'] loop
    execute format('revoke all on public.%I from anon', v);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
end
$$;
