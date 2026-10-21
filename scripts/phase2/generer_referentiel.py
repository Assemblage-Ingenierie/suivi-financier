"""Génère le SQL d'initialisation de fin_mapping_comptes et fin_mapping_sources.

Entrées : le FEC 2025-2026 (libellés des comptes utilisés) et les exports Evoliz de la phase 0
(scripts/phase0/out/evoliz_*-classifications.json, *-affectations.json).
Sortie : SQL sur la sortie standard. Usage :
    python -I -X utf8 scripts/phase2/generer_referentiel.py > supabase/migrations/<version>_fin_phase2_referentiel.sql
"""
import csv
import json
import pathlib
import re
import sys

RACINE = pathlib.Path(sys.argv[0]).resolve().parents[2]
OUT = RACINE / "scripts" / "phase0" / "out"

# --- Comptes utilisés dans le FEC 2025-2026 (classes 6 et 7) -----------------------------------------
libelles = {}
with open(RACINE / "FEC 2025-2026.txt", encoding="utf-8") as f:
    for r in csv.DictReader(f, delimiter="\t"):
        if r["CompteNum"][0] in "67" and r["JournalCode"] != "AD":
            libelles.setdefault(r["CompteNum"], r["CompteLib"].strip())

# Comptes du cahier des charges ou cibles de correspondance absents du FEC 2025-2026
complements = {
    "613200": "Locations immobilières (autres)", "613500": "Locations mobilières", "622200": "Commissions et courtages",
    "623600": "Catalogues et imprimés", "625300": "Per Diem", "628100": "Concours divers (cotisations)",
    "641410": "Per diem (compte Evoliz, ramené sur 625300)", "647000": "Autres charges sociales (cartes cadeaux)",
    "666000": "Pertes de change", "671200": "Pénalités et amendes", "706000": "Prestations (exonérées)",
    "706008": "Prestations 8,5 %", "763000": "Revenus des autres créances", "791000": "Transferts de charges",
}
for c, l in complements.items():
    libelles.setdefault(c, l)
# Comptes techniques du FEC remplacés par la correspondance Payfit (633310 -> 631200, 633320 -> 633300)
for c in ("633310", "633320"):
    libelles.pop(c, None)


def agregat(c: str):
    if c.startswith("706") or c.startswith("709"):
        return "chiffre_affaires", "honoraires"
    if c.startswith("708"):
        return "chiffre_affaires", "refacturations"
    if c.startswith(("74", "75", "79")):
        return "autres_produits", None
    if c.startswith(("604", "611")):
        return "achats_charges_externes", "sous_traitance"
    if c.startswith(("60", "61", "62")):
        return "achats_charges_externes", None
    if c.startswith("63"):
        return "impots_taxes", None
    if c == "641420":
        return "salaires", "interessement"
    if c.startswith("641"):
        return "salaires", None
    if c.startswith(("645", "647", "648")):
        return "charges_sociales", None
    if c.startswith("68"):
        return "dotations", None
    if c.startswith("65"):
        return "autres_charges", None
    if c.startswith("76"):
        return "produits_financiers", None
    if c.startswith("66"):
        return "charges_financieres", None
    if c.startswith("77"):
        return "produits_exceptionnels", None
    if c.startswith("67"):
        return "charges_exceptionnelles", None
    if c.startswith("69"):
        return "impot_societes", None
    raise ValueError(c)


PAYFIT = {"631200", "633300", "641100", "641300", "641400", "645100", "645300", "645500", "645811", "645900"}
PARAMETRE = {"641260", "645820", "648000", "681120", "764000"}
CALCUL = {"641420", "695000"}
RECURRENT = {
    "606110", "606300", "606400", "613100", "613501", "613510", "614000", "615000", "615300", "615600", "616000",
    "618100", "622100", "622600", "625100", "625300", "625600", "625700", "625900", "626100", "626200", "627000",
    "628100",
}
A_ETALER = {"613100", "613501", "613510", "616000", "618100"}
FIXE = {
    "606110", "613100", "613501", "613510", "614000", "615000", "615300", "615600", "616000", "618100", "622600",
    "626100", "626200", "627000", "628100", "631200", "633300", "635110", "641100", "641400", "645100", "645300",
    "645500", "645811", "645900", "647500", "681120",
}


def source(c: str) -> str:
    if c in PAYFIT:
        return "payfit"
    if c in PARAMETRE:
        return "parametre"
    if c in CALCUL:
        return "calcul"
    return "evoliz"


def q(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "true" if v else "false"
    return "'" + str(v).replace("'", "''") + "'"


lignes = []
for c in sorted(libelles):
    if c == "641410":
        continue  # compte Evoliz seulement : ramené sur 625300 par la correspondance
    a, sa = agregat(c)
    lignes.append(f"  ({q(c)}, {q(libelles[c])}, {q(a)}, {q(sa)}, {q(source(c))}, {q(c in RECURRENT)}, {q(c in A_ETALER)}, {q(c in FIXE)})")

print("insert into public.fin_mapping_comptes (compte, libelle, agregat, sous_agregat, source_verite, recurrent, a_etaler, fixe) values")
print(",\n".join(lignes) + ";\n")

# --- Correspondance des codes sources ---------------------------------------------------------------
# traitement : retenu | exclu_bilan | exclu_doublon | exclu_calcule | tickets_restaurant
def norm(c):
    # \s couvre aussi l'espace insécable saisie dans certains comptes Evoliz (ex. « 641 420 »)
    c = None if c is None else re.sub(r"\s+", "", str(c))
    return {"666": "666000", "766": "766000", "791": "791000", "706": "706000"}.get(c, c)


SURCHARGES = {
    ("evoliz_classification_vente", "CV-05"): ("706008", "retenu", "Compte Evoliz erroné (compte de TVA 44574000), ramené sur 706008 comme le fait le cabinet"),
    ("evoliz_classification_vente", "CV06"): ("706901", "retenu", "Exonéré de TVA : rattaché aux prestations export (validé le 20/10/2026)"),
    ("evoliz_classification_achat", "A15"): ("613510", "retenu", "613500 dans Evoliz, 613510 dans le FEC"),
    ("evoliz_classification_achat", "A18"): ("622100", "tickets_restaurant", "Prélèvement Edenred : seule la commission (TVA / 20 %) est une charge ; la valeur faciale va en 437900"),
    ("evoliz_classification_achat", "A34"): ("628100", "retenu", "Cotisations (Ekopolis, OPCO…) reclassées en 628100 par le cabinet ; la contribution formation vient de Payfit"),
    ("evoliz_affectation_achat", "AS-31"): ("625300", "retenu", "Per diem : 641410 dans Evoliz, 625300 dans le FEC"),
    ("evoliz_affectation_achat", "AS-12"): ("641300", "exclu_doublon", "Primes : source Payfit"),
    ("evoliz_affectation_achat", "AS-17"): ("631200", "exclu_doublon", "Taxe d'apprentissage : source Payfit"),
    ("evoliz_affectation_achat", "AS-18"): ("633300", "exclu_doublon", "Formation professionnelle : source Payfit"),
    ("evoliz_affectation_achat", "AS-33"): ("641400", "exclu_doublon", "Indemnités : source Payfit"),
    ("evoliz_affectation_achat", "AS-34"): ("641420", "exclu_calcule", "Versement de l'intéressement : la charge est calculée par le modèle, le versement sert à la trésorerie et à l'écart sur provision"),
}
TYPES = [
    ("evoliz_classification_vente", "evoliz_sale-classifications.json", "classificationid"),
    ("evoliz_classification_achat", "evoliz_purchase-classifications.json", "classificationid"),
    ("evoliz_affectation_vente", "evoliz_sale-affectations.json", "affectationid"),
    ("evoliz_affectation_achat", "evoliz_purchase-affectations.json", "affectationid"),
]
src = []
for typ, fichier, _ in TYPES:
    for x in json.load(open(OUT / fichier, encoding="utf-8")):
        compte_ev = norm(x["account"]["code"] if isinstance(x.get("account"), dict) else x.get("account"))
        cible, trait, com = SURCHARGES.get((typ, x["code"]), (None, None, None))
        if cible is None:
            cible = compte_ev
            if cible and cible[0] in "67":
                trait = "retenu"
                if source(cible) == "payfit":
                    trait, com = "exclu_doublon", "Compte alimenté par Payfit"
            else:
                trait, com = "exclu_bilan", "Compte de bilan ou de tiers : hors compte de résultat"
                if cible and cible.startswith("2"):
                    com = "Immobilisation : hors charges (dotations en paramètre)"
                if cible == "437900":
                    com = "Valeur faciale des titres-restaurant (compte de tiers)"
        src.append(f"  ({q(typ)}, {q(x['code'])}, {q(x.get('label'))}, {q(compte_ev)}, {q(cible)}, {q(trait)}, {q(com)})")

PAYFIT_MAP = [
    ("6411000", "641100"), ("6412000", "641100"), ("6413000", "641300"), ("6414000", "641400"),
    ("6451000", "645100"), ("6458200", "645300"), ("6458400", "645500"), ("6458500", "645811"), ("6476000", "645900"),
    ("6312000", "631200"), ("6313000", "633300"), ("6316000", "633300"), ("6333100", "631200"), ("6333200", "633300"),
]
for pf, fec in PAYFIT_MAP:
    src.append(f"  ('payfit', {q(pf)}, null, null, {q(fec)}, 'retenu', null)")
src.append("  ('payfit', '6253000', 'Frais d''entreprise', null, '467000', 'exclu_doublon', 'Remboursement des notes de frais déjà comptées dans Evoliz (renuméroté 467000 par le cabinet)')")

print("insert into public.fin_mapping_sources (source, code, libelle, compte_source, compte_fec, traitement, commentaire) values")
print(",\n".join(src) + ";")
