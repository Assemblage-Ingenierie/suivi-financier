-- Panneau qualité : montants nuls ignorés ; charges à étaler signalées seulement si la facture est
-- nettement supérieure au rythme mensuel du compte (les factures mensuelles n'ont pas à être étalées).
create or replace function public.fin_qualite(p_exercice text, p_date_arrete date default current_date)
returns table (categorie text, gravite text, reference text, libelle text, montant numeric, detail text)
language sql
stable
set search_path = ''
as $$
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
  select 'Ventes', 'important', da.document_number, min(m.tiers), sum(m.montant),
         'document de vente sans affaire Airtable (numéro absent de la table Facture) : exclu de la marge et du reste à facturer'
  from public.fin_v_documents_affaires da
  join public.fin_v_mouvements m on m.type_document = da.type_document and m.document_id = da.document_id and m.origine = 'evoliz_ventes'
  where m.exercice = p_exercice and da.affaire_record_id is null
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
$$;
