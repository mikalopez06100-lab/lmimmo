# LM-IMMO Sourcing

Lis `BRIEF_agent_sourcing_LM-IMMO.md` avant toute chose : c'est la spec de référence.

État au 27/11/2026 :
- Phase 0 faite : repo, Vercel, login Supabase (email + mot de passe), accès limité aux user_id de `lm_immo.utilisateurs`.
- Phase 1 faite : `/estimer` (adresse BAN → edge function `lm-immo-estimer` → `lm_immo.get_comparables`).
- Phase 2 codée (à valider sur une vraie annonce) : `/ajouter` → edge function `lm-immo-deal` (analyse Claude Sonnet, BAN, `get_comparables`, marge, classement) → fiche `/bien/[id]`. Liste simple sur `/`.
  - Source de l'edge function : `supabase/functions/lm-immo-deal/` (déployée via MCP Supabase : index.ts + marge.ts + prompt.ts).
  - `marge.ts` est partagé avec l'appli (recalcul en direct) : module pur, sans import.
  - Prompt : éditer `prompts/analyse.md` (bumper `version`), puis `npm run sync:prompt` et redéployer. Un test vérifie la synchro.
  - Secret requis côté Supabase : `ANTHROPIC_API_KEY` (Edge Functions > Secrets).
  - Travaux : 4 modèles dans `parametres.valeurs` (`travaux_m2`, `coef_revente`, `duree_mois_modele`) : revente en l'état 0 €/m² × 0,9, 4 mois ; rafraîchissement 500 × 1, 6 mois ; rénovation complète 1000 × 1,05, 9 mois ; haut de gamme 1500 × 1,1, 12 mois. Durée saisie sur la fiche > durée du modèle. Le coefficient s'applique à la fourchette DVF. Proposé selon l'état IA (bon état / à rafraîchir → rafraîchissement, lourd / inconnu → rénovation complète), modifiable sur la fiche. La fourchette IA n'est qu'indicative.
  - Barème du score (sous-pondérations) : choix provisoire, à valider par Michaël.
- Tests : `npm test` (vitest).
- L'appli n'utilise pas encore PostgREST sur `lm_immo` : l'estimation passe par l'edge function. Pour les phases suivantes, ajouter `lm_immo` aux schémas exposés (dashboard Supabase > API) ou passer par des routes serveur.
- Styles en CSS simple (`app/globals.css`) ; migration vers Tailwind possible.

Règles : ne jamais toucher aux schémas autres que `lm_immo` du projet Supabase MasterPromptProject. Aucun secret dans le code.
