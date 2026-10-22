# Suivi financier · Assemblage ingénierie

Outil interne, réservé aux associés : prévision du résultat net de l'exercice (1er juillet → 30 juin), calcul de
l'intéressement et de l'IS, trésorerie prévisionnelle et indicateurs (point mort, DSO, marges, carnet de commandes).

Le dépôt ne contient **aucune donnée financière ni aucun secret**.
- Les données sont dans Supabase (projet INTERNAL, tables `fin_`), lisibles uniquement par les comptes ayant le rôle
  `associe` dans `app_metadata` (sécurité par ligne).
- Les clés d'API sont dans les secrets des Edge Functions et les variables d'environnement Vercel.
- Le cahier des charges, les comptes rendus de phase et les paramètres chiffrés restent hors dépôt.

Exploitation courante (tâches planifiées, alertes, gestes annuels) : voir [EXPLOITATION.md](EXPLOITATION.md).

## Organisation

| Dossier | Contenu |
|---|---|
| `supabase/functions/fin-sync` | synchronisation nocturne Evoliz, Payfit, Airtable (Edge Function) |
| `supabase/migrations` | tables, vues et fonctions de calcul (`fin_resultat`, `fin_tresorerie`…) |
| `scripts/import_fec.mjs` | import manuel d'un FEC (écritures de personnel agrégées avant envoi) |
| `web` | application Next.js (hébergée sur Vercel) |

## Lancer l'application en local

```bash
npm --prefix web install
npm --prefix web run dev
```

Puis ouvrir http://localhost:3000. Le jeton Airtable d'écriture (`AIRTABLE_TOKEN_ECRITURE`) est lu dans le fichier
`.env.local` à la racine (jamais versionné).

## Déploiement (Vercel)

- Dossier racine du projet Vercel : `web`.
- Variable d'environnement serveur : `AIRTABLE_TOKEN_ECRITURE` (type « sensitive »).
- Adresse de retour à autoriser dans Supabase (Authentication > URL Configuration) : `https://<domaine>/**`.
