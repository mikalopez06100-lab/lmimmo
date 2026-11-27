# LM-IMMO Sourcing

Lis `BRIEF_agent_sourcing_LM-IMMO.md` avant toute chose : c'est la spec de référence.

État au 27/11/2026 :
- Phase 0 faite : repo, Vercel, login Supabase (email + mot de passe), accès limité aux user_id de `lm_immo.utilisateurs`.
- Phase 1 faite : `/estimer` (adresse BAN → edge function `lm-immo-estimer` → `lm_immo.get_comparables`).
- L'appli n'utilise pas encore PostgREST sur `lm_immo` : l'estimation passe par l'edge function. Pour les phases suivantes, ajouter `lm_immo` aux schémas exposés (dashboard Supabase > API) ou passer par des routes serveur.
- Styles en CSS simple (`app/globals.css`) ; migration vers Tailwind possible.

Règles : ne jamais toucher aux schémas autres que `lm_immo` du projet Supabase MasterPromptProject. Aucun secret dans le code.
