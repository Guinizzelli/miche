# Canvas JSON Blueprint V1

Ce document sert de consigne a donner a GPT pour generer un canvas Michelle.
GPT doit produire un JSON Blueprint stable, pas le `flow_config` interne de l'application.

## Regle principale

Tu dois repondre uniquement avec un objet JSON valide.
Ne mets pas de Markdown, pas de bloc ```json, pas de commentaire, pas d'explication autour.

Le JSON doit avoir cette forme :

```json
{
  "title": "Nom du canvas",
  "steps": [],
  "notes": []
}
```

## Champs racine

- `title` : nom du canvas.
- `steps` : liste des blocs du canvas. Obligatoire, non vide.
- `notes` : notes visuelles optionnelles.

## Types de blocs

Chaque bloc dans `steps` est un objet.

Champs communs :

- `id` : identifiant court, stable, sans espace. Exemple : `prompt_resume`.
- `type` : type du bloc.
- `title` : titre visible du bloc.
- `subtitle` : sous-titre optionnel.
- `color` : couleur optionnelle en hex. Exemple : `#eef2ff`.
- `icon` : icone optionnelle. Exemple : `file-text`, `sparkles`, `scale`.
- `next` : id du bloc suivant pour un enchainement simple.

Types autorises :

- `documents`
- `selection`
- `switch`
- `condition`
- `prompt`
- `response`
- `note`

## Bloc documents

Point d'entree pour choisir des documents.

```json
{
  "id": "documents",
  "type": "documents",
  "title": "Documents",
  "next": "choix_analyse"
}
```

## Bloc selection

Pose une question a l'utilisateur avant le run.

```json
{
  "id": "choix_analyse",
  "type": "selection",
  "title": "Choix d'analyse",
  "prompt": "Quel type d'analyse veux-tu lancer ?",
  "choices": ["resume", "risques", "clauses"],
  "var": "analyse",
  "next": "router"
}
```

Regles :

- `choices` doit etre une liste de textes courts.
- `var` est le nom de variable qui stocke le choix.
- Le `switch` ou `condition` peut ensuite lire cette variable.

## Bloc switch

Redirige vers un bloc selon la valeur d'une variable.

```json
{
  "id": "router",
  "type": "switch",
  "title": "Routage",
  "var": "analyse",
  "cases": {
    "resume": "prompt_resume",
    "risques": "prompt_risques",
    "clauses": "prompt_clauses"
  },
  "default": "prompt_resume"
}
```

Regles :

- `var` doit correspondre a la variable produite par un bloc `selection`.
- `cases` mappe une valeur vers l'id du bloc cible.
- `default` est optionnel mais recommande.

## Bloc condition

Redirige vers deux branches selon une egalite simple.

```json
{
  "id": "condition_validation",
  "type": "condition",
  "title": "Validation requise ?",
  "var": "besoin_validation",
  "equals": "oui",
  "branches": {
    "true": "prompt_validation",
    "false": "prompt_final"
  }
}
```

Regles :

- Si `var` vaut `equals`, la branche `true` est suivie.
- Sinon, la branche `false` est suivie.

## Bloc prompt

Bloc IA. C'est le seul bloc qui peut choisir un modele specifique.

```json
{
  "id": "prompt_resume",
  "type": "prompt",
  "title": "Resume rapide",
  "prompt": "Resume le document en 8 points maximum.\n\nDocument:\n{{documents}}",
  "output_var": "resume",
  "model": "gpt-6-luna",
  "next": "response_resume"
}
```

Regles :

- `prompt` contient l'instruction IA.
- `output_var` est le nom de variable ou stocker la reponse.
- `next` pointe souvent vers un bloc `response`.
- `model` est recommande sur chaque bloc prompt.
- Si `model` est absent, Michelle utilise GPT-5.5 par defaut pour compatibilite.
- Utilise `{{documents}}` pour injecter le contenu des documents.
- Utilise `{{nom_variable}}` pour injecter une variable produite avant.

Modeles autorises :

- `claude-opus-5-5`
- `claude-sonnet-5-5`
- `claude-haiku-5-5`
- `gemini-3.1-pro-preview`
- `gemini-3.8-flash`
- `gemini-3.5-flash-lite`
- `gpt-6-astra`
- `gpt-6.1-sol`
- `gpt-6.1-terra`
- `gpt-6-luna`
- `MiniMax-M3.1-Flash`
- `deepseek-flash`

Conseil modele :

- Raisonnement juridique substantiel : `gpt-6.1-sol`
- Synthese equilibree : `gpt-6.1-terra`
- Tache courte/simple : `gpt-6-luna`
- Evite de laisser `model` vide dans les nouveaux blueprints.

## Bloc response

Affiche une variable produite par un prompt.

```json
{
  "id": "response_resume",
  "type": "response",
  "title": "Resultat resume",
  "source_var": "resume"
}
```

Regles :

- `source_var` doit correspondre a un `output_var` d'un prompt.

## Notes visuelles

Les notes peuvent etre dans `notes` a la racine.

```json
{
  "id": "note_modeles",
  "title": "Modeles",
  "text": "Les petites taches utilisent GPT-5.4 Mini. Les taches normales utilisent GPT-5.5.",
  "x": 300,
  "y": 100,
  "variant": "callout"
}
```

Champs :

- `id` : optionnel.
- `title` : optionnel.
- `text` : contenu de la note.
- `x` et `y` : position approximative.
- `variant` : `boxed`, `plain` ou `callout`.
- `shape` : `note` ou `arrow`.

## Regles importantes

- Le JSON doit etre valide.
- Tous les ids utilises dans `next`, `cases`, `default` ou `branches` doivent exister dans `steps`.
- N'invente pas d'autres types de blocs.
- Ne genere jamais le `flow_config` interne.
- Ne mets pas de fonctions, de commentaires ou de virgules finales.
- Garde les ids courts et lisibles.
- Evite les accents dans les ids et variables.
- Les variables doivent etre simples : `analyse`, `resume`, `risques`, `clauses`.
- Mets `model` uniquement sur les blocs `prompt`.
- Mets un `model` sur chaque bloc `prompt` quand tu generes un nouveau blueprint.
- Utilise `gpt-6.1-sol` par defaut, sauf pour les taches courtes ou simples ou tu peux utiliser `gpt-6-luna`.

## Exemple complet

```json
{
  "title": "Analyse contrat",
  "steps": [
    {
      "id": "documents",
      "type": "documents",
      "title": "Documents sources",
      "next": "analyse_type"
    },
    {
      "id": "analyse_type",
      "type": "selection",
      "title": "Choix d'analyse",
      "prompt": "Quel type d'analyse veux-tu lancer ?",
      "choices": ["resume", "risques", "clauses"],
      "var": "analyse",
      "next": "router"
    },
    {
      "id": "router",
      "type": "switch",
      "title": "Routage",
      "var": "analyse",
      "cases": {
        "resume": "prompt_resume",
        "risques": "prompt_risques",
        "clauses": "prompt_clauses"
      },
      "default": "prompt_resume"
    },
    {
      "id": "prompt_resume",
      "type": "prompt",
      "title": "Resume rapide",
      "prompt": "Resume le document en 8 points maximum. Reste concis et actionnable.\n\nDocument:\n{{documents}}",
      "output_var": "resume",
      "model": "gpt-6-luna",
      "next": "response_resume"
    },
    {
      "id": "response_resume",
      "type": "response",
      "title": "Resultat resume",
      "source_var": "resume"
    },
    {
      "id": "prompt_risques",
      "type": "prompt",
      "title": "Analyse des risques",
      "prompt": "Analyse les risques juridiques et commerciaux importants. Pour chaque risque, donne: niveau, passage concerne, raison, recommandation.\n\nDocument:\n{{documents}}",
      "output_var": "risques",
      "model": "gpt-6.1-sol",
      "next": "response_risques"
    },
    {
      "id": "response_risques",
      "type": "response",
      "title": "Resultat risques",
      "source_var": "risques"
    },
    {
      "id": "prompt_clauses",
      "type": "prompt",
      "title": "Extraction clauses",
      "prompt": "Extrait les clauses importantes: duree, paiement, responsabilite, confidentialite, resiliation, loi applicable. Si une clause manque, indique-le clairement.\n\nDocument:\n{{documents}}",
      "output_var": "clauses",
      "model": "gpt-6.1-sol",
      "next": "response_clauses"
    },
    {
      "id": "response_clauses",
      "type": "response",
      "title": "Resultat clauses",
      "source_var": "clauses"
    }
  ],
  "notes": [
    {
      "id": "note_modeles",
      "title": "Modeles",
      "text": "Resume = GPT-5.4 Mini pour tache courte, risques/clauses = GPT-5.5.",
      "x": 300,
      "y": 80,
      "variant": "callout"
    }
  ]
}
```
