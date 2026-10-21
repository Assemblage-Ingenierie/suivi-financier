create or replace function public.fin_resultat(p_exercice text, p_date_arrete date default current_date)
returns table (ordre integer, rubrique text, realise numeric, projete numeric, parametres numeric, calcule numeric, total numeric, commentaire text)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_detail jsonb;
  v_rai numeric; v_i numeric := 0; v_i_brut numeric := 0; v_r numeric; v_is numeric; v_base numeric; v_is_theorique numeric;
  v_masse numeric; v_plafond_global numeric; v_plafond_indiv numeric; v_iter int := 0; v_ecart numeric;
  s1 numeric := coalesce(public.fin_parametre(p_exercice, 'interessement_seuil_1'), 50000);
  s2 numeric := coalesce(public.fin_parametre(p_exercice, 'interessement_seuil_2'), 100000);
  t1 numeric := coalesce(public.fin_parametre(p_exercice, 'interessement_taux_1'), 0.05);
  t2 numeric := coalesce(public.fin_parametre(p_exercice, 'interessement_taux_2'), 0.10);
  is_seuil numeric := coalesce(public.fin_parametre(p_exercice, 'is_seuil_taux_reduit'), 42500);
  is_red numeric := coalesce(public.fin_parametre(p_exercice, 'is_taux_reduit'), 0.15);
  is_norm numeric := coalesce(public.fin_parametre(p_exercice, 'is_taux_normal'), 0.25);
  is_corr numeric := coalesce(public.fin_parametre(p_exercice, 'is_correction'), 0);
begin
  -- Détail par compte, calculé une seule fois (pas de table temporaire : la fonction reste en lecture seule)
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into v_detail
  from public.fin_resultat_detail(p_exercice, p_date_arrete) x;

  -- Résultat avant IS et avant intéressement de l'exercice (l'écart sur l'intéressement N-1 est inclus)
  select coalesce(sum(case when d.agregat in ('chiffre_affaires', 'autres_produits', 'produits_financiers', 'produits_exceptionnels') then 1 else -1 end
                      * (d.realise + d.projete + d.parametre)), 0)
    into v_rai
  from jsonb_to_recordset(v_detail) as d(compte text, agregat text, sous_agregat text, realise numeric, projete numeric, parametre numeric)
  where d.agregat <> 'impot_societes';

  select coalesce(sum(d.realise + d.projete + d.parametre), 0) into v_masse
  from jsonb_to_recordset(v_detail) as d(compte text, agregat text, sous_agregat text, realise numeric, projete numeric, parametre numeric)
  where d.agregat = 'salaires' and coalesce(d.sous_agregat, '') <> 'interessement';

  select coalesce(sum(d.realise), 0) into v_ecart
  from jsonb_to_recordset(v_detail) as d(compte text, realise numeric) where d.compte = '641420';

  v_plafond_global := coalesce(public.fin_parametre(p_exercice, 'plafond_interessement_masse_salariale'), 0.20) * v_masse;
  v_plafond_indiv := coalesce(public.fin_parametre(p_exercice, 'plafond_interessement_individuel_pass'), 0.75)
                     * coalesce(public.fin_parametre(p_exercice, 'pass'), 0)
                     * coalesce(public.fin_parametre(p_exercice, 'nb_beneficiaires_interessement'), 0);

  -- Point fixe (cahier des charges 7.3) : I = f(R), R = résultat net + I = RAI - IS(RAI - I)
  loop
    v_iter := v_iter + 1;
    v_base := v_rai - v_i;
    v_is_theorique := case when v_base <= 0 then 0 else least(v_base, is_seuil) * is_red + greatest(v_base - is_seuil, 0) * is_norm end;
    v_is := case when v_base <= 0 then 0 else greatest(v_is_theorique + is_corr, 0) end;
    v_r := v_rai - v_is;
    v_i_brut := case when v_r < s1 then 0 when v_r <= s2 then (v_r - s1) * t1 else (s2 - s1) * t1 + (v_r - s2) * t2 end;
    v_i_brut := least(v_i_brut, v_plafond_global, case when v_plafond_indiv > 0 then v_plafond_indiv else v_i_brut end);
    exit when abs(v_i_brut - v_i) < 0.005 or v_iter >= 100;
    v_i := v_i_brut;
  end loop;
  v_i := round(v_i_brut, 2);
  v_base := v_rai - v_i;
  v_is_theorique := case when v_base <= 0 then 0 else least(v_base, is_seuil) * is_red + greatest(v_base - is_seuil, 0) * is_norm end;
  v_is := round(case when v_base <= 0 then 0 else greatest(v_is_theorique + is_corr, 0) end, 2);
  v_r := v_rai - v_is;

  return query
  with a as (
    select * from jsonb_to_recordset(v_detail)
      as d(compte text, agregat text, sous_agregat text, realise numeric, projete numeric, parametre numeric)
  ),
  l(ordre, rubrique, signe, filtre) as (values
    (10, 'Chiffre d''affaires', 1, 'chiffre_affaires'),
    (11, '  dont honoraires', 1, 'honoraires'),
    (12, '  dont refacturations de frais', 1, 'refacturations'),
    (13, '  dont export (706901)', 1, 'export'),
    (14, '  dont France', 1, 'france'),
    (20, 'Autres produits d''exploitation', 1, 'autres_produits'),
    (30, 'Achats et charges externes', -1, 'achats_charges_externes'),
    (31, '  dont sous-traitance et cotraitance', -1, 'sous_traitance'),
    (40, 'Impôts et taxes', -1, 'impots_taxes'),
    (50, 'Salaires et traitements (hors intéressement)', -1, 'salaires_hors_int'),
    (55, 'Intéressement', -1, 'interessement'),
    (60, 'Charges sociales', -1, 'charges_sociales'),
    (70, 'Dotations aux amortissements', -1, 'dotations'),
    (75, 'Autres charges', -1, 'autres_charges'),
    (91, 'Produits financiers', 1, 'produits_financiers'),
    (92, 'Charges financières', -1, 'charges_financieres'),
    (111, 'Produits exceptionnels', 1, 'produits_exceptionnels'),
    (112, 'Charges exceptionnelles', -1, 'charges_exceptionnelles')
  ),
  v as (
    select l.ordre, l.rubrique, l.signe,
           coalesce(sum(a.realise), 0) as realise, coalesce(sum(a.projete), 0) as projete, coalesce(sum(a.parametre), 0) as parametres,
           case when l.ordre = 55 then v_i else 0::numeric end as calcule
    from l left join a on case l.filtre
        when 'honoraires' then a.sous_agregat = 'honoraires'
        when 'refacturations' then a.sous_agregat = 'refacturations'
        when 'export' then a.compte = '706901'
        when 'france' then a.agregat = 'chiffre_affaires' and a.compte <> '706901'
        when 'sous_traitance' then a.sous_agregat = 'sous_traitance'
        when 'salaires_hors_int' then a.agregat = 'salaires' and coalesce(a.sous_agregat, '') <> 'interessement'
        when 'interessement' then a.sous_agregat = 'interessement'
        else a.agregat = l.filtre end
    group by l.ordre, l.rubrique, l.signe
  ),
  -- Soldes intermédiaires, colonne par colonne (les lignes « dont » ne sont pas additionnées)
  s(ordre, rubrique, membres) as (values
    (80, 'Résultat d''exploitation', array[10, 20, 30, 40, 50, 55, 60, 70, 75]),
    (90, 'Résultat financier', array[91, 92]),
    (100, 'Résultat courant avant impôt', array[10, 20, 30, 40, 50, 55, 60, 70, 75, 91, 92]),
    (110, 'Résultat exceptionnel', array[111, 112]),
    (130, 'Résultat net', array[10, 20, 30, 40, 50, 55, 60, 70, 75, 91, 92, 111, 112])
  ),
  soldes as (
    select s.ordre, s.rubrique,
           sum(v.signe * v.realise) as realise, sum(v.signe * v.projete) as projete,
           sum(v.signe * v.parametres) as parametres,
           sum(v.signe * v.calcule) - case when s.ordre = 130 then v_is else 0 end as calcule
    from s join v on v.ordre = any (s.membres)
    group by s.ordre, s.rubrique
  )
  select x.ordre, x.rubrique, round(x.realise, 2), round(x.projete, 2), round(x.parametres, 2), round(x.calcule, 2),
         round(x.realise + x.projete + x.parametres + x.calcule, 2), x.commentaire
  from (
    select v.ordre, v.rubrique, v.realise, v.projete, v.parametres, v.calcule,
           case when v.ordre = 55 then 'Réalisé : écart entre l''intéressement N-1 versé et sa provision ; calculé : intéressement de l''exercice' end as commentaire
    from v
    union all select so.ordre, so.rubrique, so.realise, so.projete, so.parametres, so.calcule,
                     case when so.ordre = 130 then 'Le réalisé est avant intéressement de l''exercice et avant IS' end
    from soldes so
    union all select 120, 'Impôt sur les sociétés', 0, 0, 0, v_is,
                     'IS théorique ' || round(v_is_theorique, 2) || ' + correction ' || round(is_corr, 2) || ' sur une base de ' || round(v_rai - v_i, 2)
    union all select 200, 'Base R de l''intéressement (résultat net + intéressement)', 0, 0, 0, v_r,
                     'Point fixe atteint en ' || v_iter || ' itération(s)'
    union all select 201, 'Intéressement de l''exercice (enveloppe)', 0, 0, 0, v_i,
                     case when v_i_brut >= v_plafond_global - 0.01 then 'ALERTE : plafond de 20 % de la masse salariale atteint'
                          when v_plafond_indiv > 0 and v_i_brut >= v_plafond_indiv - 0.01 then 'ALERTE : plafond individuel atteint'
                          else 'Plafonds non atteints (global ' || round(v_plafond_global) || ' €, individuels ' || round(v_plafond_indiv) || ' €)' end
    union all select 202, 'Écart sur l''intéressement N-1 (versé - provisionné), inclus dans la charge', 0, 0, 0, v_ecart, null
  ) x
  order by x.ordre;
end
$$;

comment on function public.fin_resultat(text, date) is 'Compte de résultat prévisionnel de l''exercice à la date d''arrêté : réalisé, projeté jusqu''au 30 juin, paramètres de clôture, intéressement et IS calculés par point fixe.';
