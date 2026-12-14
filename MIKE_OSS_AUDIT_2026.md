# Audit comparatif Mike OSS — juin / novembre 2026

**Périmètre.** Dépôt amont `Open-Legal-Products/mike`, branche `main`, clone complet récupéré le 20 novembre 2026. Comparaison du dernier commit antérieur au 1er juillet avec le HEAD disponible. Ce rapport porte sur le code présent dans ces deux arbres et l’historique Git, pas sur les services de production.

## 1. Résumé exécutif

Mike a considérablement grandi entre les deux points. Au 27 juin, le dépôt était une application web TypeScript avec backend Express, frontend Next.js, Supabase et stockage objet, avec chat, documents, projets, workflows, tabular review et Word add-in déjà en place. Au 18 novembre, il s’agit d’une plateforme plus large : organisations et contrôle d’accès fin, bibliothèque, connecteurs, Google Drive/Workspace, mémoire cloisonnée, playbooks juridiques, recherche documentaire, exécutions durables et reprises de streaming, desktop, packages partagés et infrastructure locale complète.

Le changement principal n’est pas un remplacement de framework. C’est l’industrialisation et la multiplication des surfaces produit, accompagnées d’une refonte graduelle du backend autour de modules/services, d’un durcissement de la sécurité des données et d’un système de tests nettement plus ambitieux.

L’IA progresse dans l’orchestration : les sous-agents peuvent déléguer et être continués, les workflows et playbooks sont exécutables, les outils MCP sont intégrés avec consentement d’écriture, et `run_script` permet des recherches locales bornées sur plusieurs documents. Mais cela augmente aussi les risques d’orchestration, de sécurité et de cohérence. Les commits récents sur les limites de scripts, les sources citables, les droits et les erreurs montrent que ces mécanismes sont encore activement durcis.

**Verdict court :** plus mature en sécurité, exploitation et architecture de domaine, mais nettement plus complexe. Le système agentique a réellement progressé au-delà d’un simple changement de prompt, mais sa robustesse dépend encore fortement des contrôles d’accès, des limites d’exécution, de la traçabilité des sources et des scénarios d’échec.

## 2. Références et tableau comparatif

| Référence | Commit | Date | Lecture |
|---|---|---|---|
| Dernier état avant juillet | `15f65f53154a0d22ade1e8ea5cdd1490c55098cd` | 27 juin 2026 | « Restrict project folder deletion to owners » |
| HEAD de l’audit | `02073bcb69f5392b2b3e05ba388caee5b4994346` | 18 novembre 2026 | merge MFA; le dépôt indique un push le 19 novembre |
| Tags observés | `v0.1.0` à `v2.1.0` | — | `v2.1.0` est le dernier tag listé; le HEAD est postérieur au tag |

Entre le 1er juillet et le HEAD : **1 751 commits accessibles dans l’historique**, dont **332 commits de merge** selon `git log --merges`, et environ **25 identités/auteurs distincts dans les 20 premières entrées de `shortlog`** (les noms d’auteur sont parfois des alias d’une même personne). Le travail est très concentré : `Amal` 602 commits, `willchen96` 339, `Will Chen` 210, `mlx51` 206, puis Dependabot 95. Ces nombres sont des identités Git, pas un décompte fiable des individus.

| Sujet | Juin 2026 | Novembre 2026 |
|---|---|---|
| Backend | Express, routes et helpers partagés; quelques domaines déjà présents | Modules métier, façades de services, application layer, workers/jobs; tests d’architecture |
| IA | Chat, outils juridiques, workflows, recherche/citations | Sous-agents continuables, MCP et connecteurs, mémoire multi-scope, playbooks, script sandboxé, exécutions streamables/rejouables |
| Données | Supabase/Postgres et stockage de documents | Multi-tenant plus explicite, organisations, visibilité privé/public, ACL, audit, lifecycle et suppression coordonnée |
| Documents | Upload, versions, export et Word add-in | Upload sessions, extraction en jobs, recherche texte, versions et exports plus complets, Google Drive, connecteurs et bibliothèque |
| Déploiement | Application principalement web | Docker local complet, Vercel, Cloudflare/OpenNext, desktop, Word add-in, CI multi-surfaces |
| Tests | Couverture plus limitée | Tests unitaires, intégration, Postgres/Supabase, Playwright E2E, tests de charge, CodeQL, gitleaks et mutation testing configuré |

**Dix changements qui comptent le plus :**

1. **Refonte en modules métier et services** — `backend/src/modules/`, `backend/src/application/`, commit `877f4598` (26 oct.) et tests `backend/src/__tests__/architecture.test.ts`. Les routes deviennent davantage des adaptateurs HTTP; la logique réutilisable vit dans des services typés.
2. **Organisations et RBAC** — migrations `20260904_*`, `20261011_*` à `20261014_*`; commits d’offboarding `1696b710`, `411fe801`, `06c05192`. Les accès, contenus privés, départs de membres, délégations et suppressions sont traités comme un système multi-tenant.
3. **Mémoire compartimentée** — `backend/src/lib/memory/`, docs `docs/memory.md`; migrations `20260905_*`, `20260917_02_*`, `20261013_02_*`. Mémoire personnelle, projet et organisation avec contrôles de portée et purge.
4. **Sous-agents** — `backend/src/modules/chat/engine/`, `docs/subagents.md`, migration `20261021_01_chat_subagent_runs.sql`. Jusqu’à huit délégations dans un tour, continuation possible, résultats et outils conservés temporairement, droits hérités du chat.
5. **MCP et connecteurs externes** — `backend/src/lib/mcp/`, `backend/src/modules/...connectors...`, migrations `20261022_01_*` et `20261118_01_*`. Authentification, chiffrement, garde-fous réseau et consentement d’écriture activé par défaut.
6. **Playbooks juridiques exécutables** — `backend/src/modules/playbooks/`, `docs/playbooks.md`, migrations à partir de `20261016_02_playbooks.sql`. Sources, imports, historique de runs, revue/publication et droits dédiés.
7. **`run_script` sandboxé** — commit `46613ac3` et correctifs `f3da169c`, `370696b0`, `74c87777` (17–18 nov.), docs `docs/run-script.md`. Permet de rechercher ou comparer plusieurs documents avec limites de temps, taille, arguments et sorties.
8. **Gestion des documents plus asynchrone et durable** — migrations `20260828_02_upload_sessions.sql`, `20260829_01_db_jobs.sql`, modules uploads/documents et workers. Les gros imports et extractions peuvent survivre à la requête HTTP.
9. **Google Drive/Workspace et bibliothèque** — migrations `20260921_02_*`, `20260922_01_*`, modules connectors/library, docs `docs/google-drive.md`, `docs/google-workspace.md`. Recherche et accès aux fichiers externes sous identités et permissions.
10. **Qualité opérationnelle / observabilité** — workflows `.github/workflows/`, tests E2E, `backend/src/lib/observability/`; commit `b625334f` (18 nov.) pour logger structuré, métriques et traces Sentry opt-in. Durcissement de logs pour éviter d’imprimer prompts/réponses (`86549414`).

## 3. Chronologie des évolutions

- **Juillet :** workflows plus riches, prise en charge Excel/PPT et surfaces UI; bibliothèque et refresh des composants. E2E Playwright et pipeline backend/frontend deviennent des gates de PR (`94987e6b`, `d8d38174`, `b20109ac`).
- **Août :** sessions d’upload et jobs DB, unification du catalogue de workflows, sélection des modèles par tâche, reasoning configurable, modèles BYOK élargis, modèles de permissions de projets. La migration vers des runs asynchrones commence.
- **Septembre :** organisations/partage et mémoire scoped, Google Drive/Workspace, workflows assets comme documents, protections de cycle de vie, accès aux contenus et audit.
- **Octobre :** refonte des frontières de services, organisations privées par défaut, gestion des membres et rétention à leur départ, playbooks, connecteurs workspace, journal d’audit organisationnel, recherches de texte documentaire et politiques de privacy/offboarding.
- **Novembre :** playbooks publiables, citations juridiques enrichies (Legal Data Hunter), protections d’exécution et de streaming, `run_script`, corrections de concurrence/caches, durcissement MFA et connecteurs en écriture, logger backend centralisé.

L’activité accélère fortement en octobre et novembre. Les nombreux commits d’octobre sur les migrations et performances sont suivis de vagues de correctifs et d’audits en novembre; c’est à la fois le signe d’une livraison soutenue et d’un coût de stabilisation croissant.

## 4. Analyse architecturale

### Avant : juin

Le commit de juin expose surtout `backend/src/routes/` et un `backend/src/lib/` partagé. La liste `backend/src/modules` n’existe pas à cette référence. `frontend/` est une application Next.js; `backend/` est Express avec Supabase. Le dépôt contient déjà `word-addin/`, workflows et revues tabulaires.

```mermaid
flowchart LR
  U[Utilisateur] --> FE[Next.js frontend]
  W[Word add-in] --> API[Express routes]
  FE --> API
  API --> L[lib partagée: LLM, documents, outils]
  API --> DB[(Supabase / Postgres)]
  API --> OBJ[Stockage objet]
  L --> LLM[Providers LLM]
  L --> LEGAL[Sources juridiques / recherche]
```

### Après : novembre

```mermaid
flowchart LR
  WEB[Next.js web] --> API[Express API]
  DESK[Desktop] --> WEB
  WORD[Word add-in] --> API
  API --> MOD[Modules métier: chat, documents, orgs, playbooks, tabular, workflows]
  MOD --> APP[Application services]
  MOD --> K[Kernel partagé: LLM, MCP, mémoire, stockage, observabilité]
  MOD --> DB[(Supabase / Postgres + migrations)]
  MOD --> OBJ[R2-compatible object storage]
  MOD --> Q[DB jobs / BullMQ workers]
  K --> LLM[Providers: OpenAI, Anthropic, Google, Mistral, Azure, Bedrock, Vertex, xAI, Ollama…]
  K --> EXT[MCP, Google Drive/Workspace, CourtListener, web]
  Q --> EXT
```

**Ce qui a changé :** ajout de `desktop/`, `packages/{client,contracts,ui,byok-validation,pdf-text-order}`, `docker/`, `e2e/`, `loadtest/`, `word-addin/` et `backend/src/{modules,application,workers,jobs}`. Le package root coordonne une monorepo sans transformer le frontend/backend en un seul runtime.

**Base et migrations.** Supabase/Postgres restent le cœur; pas de bascule vers un ORM. Les migrations résident dans `backend/migrations/` (207 fichiers au HEAD) et la référence complète dans `backend/schema.sql`. Cela rend les permissions SQL centrales et auditables, mais donne une grande surface de migration, avec des migrations datées parfois parallèles ou très volumineuses. Les fichiers `20260904_01_organization_access.sql`, `20260905_01_scoped_memory_files.sql` et `20261013_*` nécessitent une revue attentive avant reprise.

**Fichiers et stockage.** Le système ajoute versions de documents, checksum, upload direct par sessions, extraction texte asynchrone, stockage objet compatible S3/R2, nettoyage par lifecycle et traitements batch. La recherche texte utilise Postgres et index dédiés; l’historique ne montre pas l’introduction d’un moteur vectoriel/embedding central comme nouveau socle.

**Déploiement.** Docker Compose local embarque Supabase, RustFS et capture email; déploiement Vercel est documenté; Cloudflare/OpenNext sert le frontend; publication d’images et desktop ont chacun leurs workflows CI. Le coût est une matrice de runtimes/configurations plus difficile à maintenir.

**Décisions structurantes :** séparation domaine/application/infrastructure, serveur propriétaire des runs streamés, données privées par défaut dans les organisations, accès par ressource et maintien de Postgres comme autorité. Les risques de régression portent sur la cohérence entre 200+ migrations, plusieurs surfaces chat (web/projet/tabular/Word), et les variantes sync/queue/Cloudflare/Vercel.

## 5. Analyse IA et agents

### Ce qui est réellement nouveau dans le code

- **Orchestration d’outils et multi-agent.** Les sous-agents sont une capacité backend, avec tâches isolées, outils hérités, continuation, contrôle d’accès et persistance temporaire. Ils ne sont pas disponibles dans tous les contextes : le guide précise que tabular, workflows et Word add-in ne les utilisent pas (`docs/subagents.md`).
- **Mémoire.** La mémoire n’est plus seulement le contexte du chat : elle est séparée par utilisateur/projet/organisation, soumise à vérification des accès, et exportable/supprimable. Voir `backend/src/lib/memory/` et `docs/memory.md`.
- **Tool calling/MCP.** Outils natifs et connecteurs MCP sont assemblés selon le contexte. Les connecteurs gèrent OAuth/credentials chiffrés, accès read/write, SSRF/egress et approval des écritures. Depuis le 18 nov., l’approbation d’écriture est activée par défaut (`123728f8`, migration `20261118_01_connector_write_approval_default.sql`).
- **Recherche et citations.** CourtListener, recherche web/documentaire et sources MCP sont représentés par des documents/sources structurés; extraction de citations et vérification de citations sont plus formelles. Les changements `206a30aa`, `bd996cef`, `b5289742` unifient l’enregistrement des fournisseurs, l’exactitude des citations et le traitement des documents source.
- **`run_script`.** Nouveau outil de code sandboxé pour faire des recherches locales transverses. Sa surface n’est pas arbitraire sans bornes : fichiers et arguments, runtime, durée, parallélisme et volume de sortie sont limités. Plusieurs commits de dernière semaine corrigent fencing et isolation (`f3da169c`, `370696b0`, `74c87777`). C’est prometteur mais encore récent.
- **Streaming/résilience.** `backend/src/lib/streamRuns.ts` garde et rejoue les frames, permet re-attach après perte de socket, stop explicite et exécutions possédées par le serveur. Les jobs asynchrones complètent ce modèle pour les traitements durables.
- **Modèles.** Le backend prend en charge de nombreux providers et configure des modèles par tâche, organisation et utilisateur; reasoning et clés BYOK sont configurables. Les intégrations sont via AI SDK et adaptateurs maison, pas un seul endpoint abstrait.
- **Erreurs et observabilité.** Les erreurs provider sont normalisées et filtrées; logs des prompts/réponses ont été réduits après fuite en stdout (`86549414`). Logger central et métriques sont très récents (`b625334f`), et Sentry logs est opt-in.

### Limites et risques observés

1. **Nombre élevé de chemins d’exécution.** Chat, Word, projet, tabular, playbook, subagent, tool call et job asynchrone ont des cycles de vie distincts, même si certains primitives sont mutualisés.
2. **Complexité de permission.** Un sous-agent ou connecteur doit conserver la portée exacte de l’appelant. Les migrations et corrections de novembre sur private content/cache keys et sources confirment que c’est une zone à risque.
3. **`run_script` est une nouvelle frontière de sécurité.** Les correctifs rapprochés à ses limites justifient des tests d’abus, surtout sur documents sensibles et résultats dérivés.
4. **Qualité de citation.** Le code a une traçabilité plus riche, mais fournisseur, texte chargé à la demande, extraction OCR et transformations peuvent encore affecter l’exactitude. Les commits d’octobre/novembre ajustent explicitement les citations à tirets de ligne et sources mixtes.
5. **Mémoire ≠ RAG vectoriel.** Les fichiers mémoire sont scoped et récupérés comme contexte; la comparaison du code ne montre pas un nouvel index sémantique embeddings central depuis juin. Recherche plein texte et appels aux sources juridiques sont des axes séparés.
6. **Mesure empirique limitée.** Beaucoup de tests d’invariants et d’accès, moins d’éléments visibles ici prouvant une évaluation systématique de qualité juridique (benchmarks de citations, taux d’hallucination, coût/latence des plans multi-agents).

## 6. Analyse LegalTech

| Fonction | Statut comparatif | Preuves / lecture |
|---|---|---|
| Chat juridique | Significativement amélioré | `backend/src/modules/chat/`, streaming reprenable, outils, citations, subagents et contextes projet/Word |
| Analyse de documents | Améliorée | versions, extraction asynchrone, recherche texte, sources scoppées et accès par organisation |
| Révision de contrats | Présente en juin et améliorée | document edits/Word, tabular reviews et playbook review; éviter de confondre outils disponibles et validation juridique humaine |
| Contract playbooks | Ajoutés après juin | `backend/src/modules/playbooks/`, `docs/playbooks.md`, migrations depuis `20261016_02_playbooks.sql` |
| Recherche juridique | Présente puis élargie | CourtListener déjà présent dans juin (`backend/src/lib/courtlistener.ts`); Legal Data Hunter/MCP sources arrivent ensuite, plus recherche web |
| Extraction de clauses | Présente dans les workflows/revues; améliorée | tabular extraction et traitements de dossiers; pas un unique moteur universel de clauses |
| Citations / traçabilité | Significativement améliorées | annotations, citations vérifiées, document-source typé et sources externes citables; commit `206a30aa` et série du 12–18 nov. |
| Édition Word/DOCX | Présente en juin, élargie | Word add-in, chats, document edits, moteur de preview/export et workflows CI dédiés |
| Collaboration | Ajoutée/fortement améliorée | organisations, rôles, partages, permissions privées, offboarding, audit et récupération |
| Workflows juridiques | Présents en juin, enrichis | catalogue unifié, dossiers d’add-ons, accès org, runs/historique et playbooks; pas le même concept que les Canvas Pipelex de ton fork |

La dernière réserve est importante : le checkout local `mike-main` dans `LegalTech` est un fork `Guinizzelli/miche`, pas l’amont audité. Ses Canvas/Pipelex/Atelier ajoutés en mai ne sont pas des fonctionnalités du dépôt public comparé ici.

## 7. Qualité, dette et régressions

**Progrès vérifiables :** séparation des couches; architecture tests; tests unitaires et d’intégration colocés; E2E Playwright; CI de migrations/schéma et sécurité; `SECURITY.md`, CodeQL, gitleaks, Dependabot; tests Postgres pour cycles de vie; scripts de test de concurrence et mesure de hotspots. `docs/testing-coverage.md`, `docs/test-depth.md` et `docs/e2e-ci.md` précisent la stratégie.

**Dette/régressions potentielles :**

- La surface a fortement augmenté : 207 fichiers de migration, plusieurs apps/runtime, plusieurs providers et nombreux sous-systèmes de permissions.
- Les migrations sont le lieu de vérité; les changements SQL doivent être testés en ordre et via `backend/schema.sql`/CI. Ne pas exécuter les migrations sur une base réelle sans comprendre la procédure de déploiement.
- Les modules améliorent les limites mais beaucoup de cross-domain services restent nécessaires; le commit `877f4598` montre que les cycles de dépendance étaient une vraie dette.
- Les corrections rapprochées sur playbook atomicité, source auth/cache, stop de streaming et script sandbox montrent des risques de concurrence et d’état partiel qui sont encore travaillés.
- Beaucoup de fonctionnalités dépendent d’intégrations externes et de credentials; une installation locale est plus reproductible qu’en juin, mais la configuration est plus longue.

**Licence/gouvernance.** Licence observée au HEAD : AGPL-3.0 (`LICENSE`, `package.json` backend). Pas de changement de licence détecté sur la plage; l’AGPL était déjà utilisée. Les gabarits PR/issue, `CONTRIBUTING.md`, CI de contributions et attribution d’auteurs montrent une gouvernance plus formalisée. La présence de 1 751 commits ne permet pas à elle seule de déduire une politique de gouvernance ou de mainteneurs.

**Tests demandés.** Aucun test/lint/typecheck n’a été exécuté : le clone amont n’a pas de `node_modules` (`backend/node_modules` et `frontend/node_modules` absents), et lancer une installation complète n’est pas justifié pour un audit read-only. Les scripts configurés existent (`npm test` dans backend/frontend, `npm run lint`, `npm run typecheck`, `npm run test:e2e`), mais leur statut courant n’est donc pas vérifié par exécution.

## 8. Contributions et activité Git

Les identités Git les plus actives sur la période sont `Amal` (602), `willchen96` (339), `Will Chen` (210), `mlx51` (206), puis `dependabot[bot]` (95). La variation de casse entre `willchen96` et `Will Chen` peut compter une même personne deux fois; il ne faut pas interpréter ce classement comme une liste exacte de contributeurs humains.

Les zones recevant beaucoup de travail :

- `backend/migrations/` et accès organisations/permissions;
- `backend/src/modules/chat/` et engine/tools/sources;
- documents, uploads et extraction;
- tabular reviews et leur génération/streaming;
- workflows puis playbooks;
- E2E, tests d’intégration, scripts SQL de performance et CI.

Décisions visibles : migration des routes vers modules/services (`877f4598`), nouvelles ACL multi-tenant et privé par défaut (`20261011_*`), exécution durable côté serveur, consentement écriture MCP activé par défaut (`123728f8`), normalisation des documents sources des providers (`206a30aa`), adoption d’un `run_script` restreint (`46613ac3` puis correctifs), journaux scrubbed/opt-in (`86549414`, `b625334f`).

L’activité s’est accélérée et est soutenue jusqu’au 19 novembre. Les chantiers encore actifs au HEAD sont l’isolation des données, la robustesse du chat/streaming, les connecteurs, les limites d’outils, les logs/metrics, les performances des requêtes et la publication des playbooks. Faits établis par l’historique; la qualification de « chantier actif » est une interprétation fondée sur la récence des commits.

## 9. Guide de reprise

### Parcours conseillé

1. **Reconstituer le produit et le démarrage local :** `README.md`, `docs/local-development.md`, `docker-compose.yml`, `.env.example`, `backend/.env.example`. Node minimum `>=22.19.0`; le poste d’audit utilise Node 24.14.0.
2. **Comprendre les frontières :** `docs/backend-architecture.md`, `docs/service-boundaries.md`, `backend/src/app.ts`, `backend/src/modules/chat/chat.routes.ts`, puis un module service petit comme `backend/src/modules/library/`.
3. **Lire le système IA :** `backend/src/modules/chat/engine/`, `backend/src/modules/chat/engine/tools/`, `backend/src/lib/llm/`, `backend/src/lib/mcp/`, `docs/subagents.md`, `docs/run-script.md`, `docs/web-search.md`.
4. **Lire les données et les permissions :** `backend/migrations/20260904_01_organization_access.sql`, `20260905_01_scoped_memory_files.sql`, `20261013_*`, puis modules orgs/projects/documents; lire `docs/memory.md` et `docs/organization-offboarding.md`.
5. **Comprendre les fonctionnalités LegalTech récentes :** `backend/src/modules/playbooks/`, `docs/playbooks.md`, `backend/src/modules/tabular/`, `docs/courtlistener.md`, `docs/google-drive.md`, `docs/google-workspace.md`.
6. **Comprendre qualité/déploiement :** `CONTRIBUTING.md`, `docs/testing-coverage.md`, `docs/test-depth.md`, `docs/e2e-ci.md`, `docs/deployment.md`, `docs/observability.md`.

### Commandes locales

```bash
cp .env.example .env
cp backend/.env.example backend/.env
# définir les secrets locaux requis, puis une clé LLM si besoin
npm run stack:up
```

Pour installer et développer sans images publiées, suivre exactement `docs/local-development.md`; ne pas improviser un `docker compose down -v`, qui efface les données locales. Backend : `cd backend && npm test`, `npm run build`; frontend : `cd frontend && npm test`, `npm run typecheck`, `npm run lint`; E2E : `npm run test:e2e` ou la procédure `docs/e2e-ci.md`. Les tests d’intégration Postgres/Supabase ont besoin de la stack locale décrite par les docs.

### Concepts nouveaux à retenir

- les modules exposent une façade `*.service.ts`; les autres domaines ne doivent pas importer directement les fichiers internes;
- certains streams appartiennent au serveur et peuvent être rejoints après reconnexion; fermer le socket ne veut pas nécessairement dire annuler;
- les runs jobs/DB sont distincts des requêtes, et nécessitent un cycle de vie/cleanup;
- organisation, projet, document, workflow, playbook et mémoire ont des politiques d’accès différentes;
- un résultat de sous-agent ou de connecteur ne doit pas être considéré comme preuve sans source/citation vérifiée;
- les migrations et le schéma complet doivent évoluer ensemble.

## 10. Verdict et recommandations

1. **Plus mature qu’en juin ?** Oui, particulièrement pour l’isolation, les permissions, les traitements durables, l’observabilité et les tests. L’ampleur augmente aussi le risque de régression.
2. **Architecture améliorée ou complexifiée ?** Les limites de code sont meilleures et plus testées; l’ensemble est bien plus complexe et multi-runtime.
3. **Le système agentique a-t-il progressé ?** Oui : délégation réellement exécutée, outils MCP, mémoire, workflows/playbooks et code d’analyse borné. Ce n’est pas qu’un prompt plus long. La qualité factuelle et juridique doit cependant être évaluée séparément de la capacité d’orchestration.
4. **Opérationnel vs incomplet ?** Chat, documents, workflows, revues, Word, organisations, connecteurs et playbooks ont des implémentations concrètes. Le `run_script` vient d’arriver et continue d’être durci. Le statut de production/activation de chaque intégration ne se déduit pas du code seul.
5. **Faiblesses principales :** complexité des permissions et migrations, nombre de surfaces d’exécution, coût et latence des chaînes agentiques, preuve de qualité des analyses juridiques, couverture de toutes les combinaisons runtime/provider/connector.
6. **Trois chantiers intéressants pour contribuer :**
   - évaluations reproductibles des réponses juridiques et citations, avec corpus, scores d’exactitude et non-régression;
   - modèle unifié d’exécution des outils (chat, Word, subagent, playbook) avec visibilité de run, budgets, annulation et traces sans contenu sensible;
   - tests de sécurité et de performance multi-tenant/connector, notamment autour de `run_script`, de la mémoire et des caches d’accès privés.

### Limites de l’audit

La comparaison est reproductible sur les commits indiqués et le dépôt public. Elle ne vérifie ni production, ni secrets, ni métriques privées, ni PR fermées non fusionnées. Les nombres d’auteurs Git sont affectés par les alias. Le tag `v2.1.0` n’est pas le HEAD. Les régressions sont évaluées à partir du code, des corrections et des tests visibles; aucun incident de production n’est inféré.
