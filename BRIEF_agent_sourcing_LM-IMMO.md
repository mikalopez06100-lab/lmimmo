# BRIEF — Agent de sourcing immobilier LM-IMMO (V1) — v2

> À placer à la racine d'un nouveau repo (ou en CLAUDE.md). Claude Code : lis tout le brief, propose un plan, puis avance phase par phase. Ne passe pas à une phase tant que les critères d'acceptation de la précédente ne sont pas validés.
> **Le back-end DVF est déjà en place et testé** (section 3). Ne le recrée pas. Ton travail : l'appli, l'ingestion des alertes, l'analyse et l'interface.

## 1. Contexte

- Utilisateur unique : Michaël Lopez, marchand de biens (SAS LM-IMMO, Alpes-Maritimes).
- Objectif : détecter les biens à potentiel dans tout le 06, estimer le prix de revente à partir des ventes réelles (DVF), calculer la marge et classer chaque bien (🟢 à contacter / 🟡 à surveiller / 🔴 à ignorer).
- Sortie V1 : **une fiche deal dans l'appli**. Pas de Telegram, pas de Notion, pas de PDF.

## 2. Stack

- Next.js (App Router, TypeScript) + Tailwind, déployé sur Vercel (nouveau projet Vercel `lm-immo-sourcing`).
- **Supabase : projet existant `MasterPromptProject`** (ref `vgdspxhuqdfilrkhipvx`, eu-central-1). **Tout est dans le schéma `lm_immo`.** Interdit de créer ou modifier quoi que ce soit dans `public`, `ono_crm`, `ono_ig` ou les autres schémas : ce projet héberge d'autres activités.
- Vercel Cron pour les tâches planifiées.
- API Anthropic : modèle Haiku pour le parsing, Sonnet pour l'analyse. Modèles configurables par variable d'environnement.
- Gmail API (OAuth, `gmail.readonly`) pour lire les alertes.
- Géocodage : API Adresse de la BAN (`api-adresse.data.gouv.fr`).
- **Aucun scraping** de Leboncoin, SeLoger, PAP ou BienIci.

## 3. Déjà en place dans Supabase (schéma `lm_immo`)

| Objet | Rôle |
|---|---|
| Extension PostGIS (schéma `extensions`) | Calcul de distances et index géographiques |
| `dvf_mutations` | **126 239 ventes du 06 importées, 2021 à 2025** (dernière vente : 31/12/2025). Une ligne = une vente d'un seul logement (maison ou appartement). Contient le prix au m², la géolocalisation, la présence d'une dépendance et un marqueur `is_outlier` (prix hors 2e–98e percentile par commune et type ; 5 411 ventes marquées). |
| `get_comparables(lat, lon, type_local, surface, code_commune?, tolerance?, min_ventes?)` | Renvoie un JSON : P25 / médiane / P75 du prix au m² et du prix de revente, nombre de ventes, rayon et durée retenus, niveau d'élargissement (1 à 5), indice de confiance (`elevee` / `moyenne` / `faible`) et les 40 ventes les plus proches avec leurs coordonnées. Élargissement automatique : 400 m sur 24 mois → 800 m → 1 500 m → 1 500 m sur 36 mois → toute la commune. La période se compte à partir de la dernière vente présente dans DVF, pas de la date du jour. |
| Edge function `lm-immo-dvf-import` | Ré-importe une année de DVF par morceaux (`POST {annee}`, en-tête `x-import-token` = secret vault `lm_immo_import_token`). |
| `dvf_parse(annee)`, `dvf_build(annee)`, `dvf_flag_outliers()` | Pipeline d'import, réservé au rôle service. **Lancer les années une par une, jamais en parallèle** (sinon dépassement de délai). |
| `annonces`, `prix_historique`, `analyses`, `estimations`, `deals`, `parametres`, `import_log` | Tables métier, vides. `parametres` contient une ligne avec les valeurs par défaut (taux, seuils, critères des comparables). |
| `utilisateurs` + `is_member()` | Contrôle d'accès : RLS activée partout. Les utilisateurs connectés n'ont accès aux données que s'ils figurent dans `lm_immo.utilisateurs`. |

Résultats de test de `get_comparables` :
- Nice, quartier Gambetta, T2 de 45 m² → médiane 4 306 €/m², fourchette 3 586–5 281 €/m², 191 ventes, confiance élevée.
- Colomars, maison de 120 m² → 5 907 €/m², seulement 5 ventes trouvées à 1,5 km, confiance moyenne.
- Antibes centre, T3 de 60 m² → 5 032 €/m², 183 ventes, confiance élevée.

**Phase 0, à faire en premier :**
- Ajouter `lm_immo` aux schémas exposés par l'API (tableau de bord Supabase > API Settings > Exposed schemas) et l'appeler avec `supabase.schema('lm_immo')`. À défaut, accès serveur via `SUPABASE_DB_URL`.
- Créer le compte Supabase Auth de Michaël, puis insérer son `user_id` dans `lm_immo.utilisateurs`.
- Toute modification de schéma passe par une migration nommée `lm_immo_*`.

## 4. À construire

### Module B — Ingestion des annonces
1. **Alertes email** : Michaël reçoit ses alertes Leboncoin, SeLoger, PAP et BienIci dans Gmail, sous le libellé `LM-SOURCING`.
   - Vercel Cron 2 à 4 fois par jour : lecture des nouveaux emails du libellé.
   - Un parser par expéditeur (une alerte peut contenir plusieurs annonces). Parser LLM (Haiku) en solution de repli si le format change.
   - Champs extraits : source, URL, titre, prix, surface, nombre de pièces, type, commune ou code postal, quartier, extrait de description.
   - Conserver l'email brut dans `annonces.raw` **30 jours maximum** (purge automatique).
2. **Saisie manuelle** (`/ajouter`) : URL + texte complet de l'annonce + adresse si connue. C'est aussi la voie pour le hors marché.
3. **Dédoublonnage** sur `hash` (type + surface arrondie + prix + commune) et sur l'URL. Si un bien connu revient moins cher → nouvelle ligne dans `prix_historique` : c'est un signal de baisse de prix.
4. **Localisation** : géocodage BAN au niveau le plus précis disponible. Renseigner `precision_localisation` (adresse / rue / quartier / commune). Si la localisation n'est connue qu'au quartier ou à la commune, la confiance est plafonnée à `moyenne`, quoi que renvoie la fonction.

### Module C — Pré-filtre (sans LLM)
Critères lus dans `parametres.valeurs` (communes cibles et exclues, prix maximum, surface minimum, types). Les biens écartés passent au statut `filtre_ko`, avec un motif.

### Module D — Analyse LLM
JSON strict validé par Zod (une nouvelle tentative, puis statut `analyse_echouee`). Champs : `score_motivation_vendeur` (0–10), `signaux[]`, `etat_estime` (a_renover_lourd / a_rafraichir / bon_etat / inconnu), `travaux_m2_bas`, `travaux_m2_haut`, `red_flags[]`, `potentiel_valorisation`, `resume` (30 mots maximum), `infos_manquantes[]`.
Prompt versionné dans `prompts/analyse.md`. Enregistrer dans `analyses` le modèle utilisé, la version du prompt, les tokens et le coût.

### Module E — Marge et classement (tous les taux viennent de `parametres`)
```
prix_revente      = get_comparables(...).prix_revente  (P25 / médiane / P75)
frais_acquisition = prix_achat × taux_frais_acquisition   (0,08 : LM-IMMO non assujettie à la TVA)
travaux           = surface × moyenne(travaux_m2_bas, travaux_m2_haut)
portage           = prix_achat × taux_portage_mensuel × duree_mois
frais_revente     = prix_revente × taux_frais_revente
marge_brute       = prix_revente − (prix_achat + frais_acquisition + travaux + portage + frais_revente)
ratio_marge       = marge_brute / prix_revente
```
- **Le classement se fait sur l'hypothèse P25 (prudente).** 🟢 si ratio ≥ seuil_vert et score ≥ score_min_vert ; 🟡 si ratio ≥ seuil_jaune ; sinon 🔴.
- **Jamais 🟢 si la confiance est `faible`.** Dans ce cas, plafonner à 🟡 avec la mention « vérification manuelle ».
- Score sur 100 : marge 40, motivation 30, réactivité 20 (ancienneté de l'annonce, baisse de prix), red flags jusqu'à −20.
- Enregistrer le JSON des comparables dans `estimations`.

### Module F — Interface (français, pensée mobile d'abord)
- `/` : liste des biens triée par score, filtres par couleur, commune et source, compteurs en haut.
- `/bien/[id]` : **fiche deal**. Carte des comparables (Leaflet + OpenStreetMap), fourchette de revente avec niveau de confiance, tableau de marge sur les 3 hypothèses, avec prix d'achat négocié, travaux et durée modifiables et recalcul en direct. Signaux, red flags, informations manquantes, historique des prix, statut (`deals.statut`), notes.
- `/estimer` : adresse + type + surface → résultat de `get_comparables` avec carte. **C'est la première page à livrer.**
- `/ajouter`, `/parametres` (avec le coût LLM cumulé).

## 5. Phases

| Phase | Contenu | Critère d'acceptation |
|---|---|---|
| 0 | Repo, Vercel, Auth, exposition de `lm_immo`, ligne dans `utilisateurs` | Page protégée en ligne. Un compte non autorisé ne voit aucune donnée. |
| 1 | `/estimer` | Pour 3 adresses fournies par Michaël, résultat cohérent avec son estimation terrain (±10 %) |
| 2 | `/ajouter` + analyse LLM + marge + fiche deal | Une annonce réelle collée → fiche complète en moins de 30 s |
| 3 | Ingestion Gmail + parsers + dédoublonnage + baisses de prix | 48 h d'alertes réelles sans doublon, parsing ≥ 90 % |
| 4 | Pré-filtre, classement, tableau de bord, paramètres | Seuils réglables sans toucher au code |

## 6. Limites connues de l'estimation DVF (à afficher, pas à masquer)

- **La fourchette P25–P75 est large** (environ ±20 % à Nice) : DVF ne connaît ni l'état du bien, ni l'étage, ni la vue. C'est la raison du classement sur P25, et de l'importance de l'état estimé par l'IA.
- **Des ventes atypiques passent le filtre** : viagers, ventes entre membres d'une famille, ventes avec un locataire en place. Exemple : une vente à 2 533 €/m² dans Antibes centre. Prévoir sur la fiche un bouton « exclure ce comparable », enregistré dans `deals.hypotheses`.
- **Les prix ne sont pas réactualisés** : une vente de 2023 compte au même prix qu'une vente de 2025. Évolution V2 : indexation par commune.
- **Décalage DVF** : les données publiées s'arrêtent au 31/12/2025.

## 7. Hors périmètre V1
Telegram, Notion, PDF, agent de prospection (notaires, agences, syndics), PLU, scraping. Prévoir des points d'extension, sans rien implémenter.

## 8. Règles pour Claude Code
- Commits petits et fréquents. Tests unitaires obligatoires sur le calcul de marge, le classement, le dédoublonnage et chaque parser d'email (avec des emails d'exemple anonymisés dans `fixtures/`).
- Aucun secret dans le code. `.env.example` : `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (côté serveur uniquement), `ANTHROPIC_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`.
- En cas de doute sur une règle métier : **demander, ne pas inventer**.

## 9. Ce que Michaël doit fournir
- [ ] Phase 1 : 3 adresses de test avec ta propre estimation
- [ ] Phase 2 : taux réels (frais d'acquisition à confirmer avec Astrid, coût et durée de portage, frais de revente) et coûts de travaux au m² selon l'état, d'après tes chantiers
- [ ] Phase 3 : alertes créées, libellé Gmail `LM-SOURCING`, 5 à 10 emails d'exemple par source
- [ ] Phase 4 : communes cibles et exclues, prix maximum, surface minimum, seuils de marge
- [ ] Ton accord pour planifier la remise à jour automatique de DVF (pg_cron, mi-mai et mi-novembre)
