-- Clé primaire technique de fin_mouvements (en dernière colonne : le recalcul « insert ... select * »
-- de fin_v_mouvements_calcul remplit les colonnes précédentes, la clé prend sa valeur par défaut).
alter table public.fin_mouvements add column id bigint generated always as identity primary key;
revoke all on sequence public.fin_mouvements_id_seq from anon, authenticated;
