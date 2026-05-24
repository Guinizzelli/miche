export type Locale = "en" | "fr";

export type I18nKey =
    | "nav.assistant"
    | "nav.projects"
    | "nav.tabular"
    | "nav.workflows"
    | "nav.canvas"
    | "nav.automations"
    | "nav.workshop"
    | "sidebar.open"
    | "sidebar.close"
    | "sidebar.history"
    | "sidebar.no_chats"
    | "sidebar.account_settings"
    | "account.settings"
    | "account.tabs.general"
    | "account.tabs.models"
    | "account.tabs.personalization"
    | "account.tabs.language"
    | "account.personalization.title"
    | "account.personalization.help"
    | "account.personalization.theme"
    | "account.personalization.theme.light"
    | "account.personalization.theme.dark"
    | "account.personalization.contrast"
    | "account.personalization.emphasis"
    | "account.personalization.docx_mode"
    | "account.personalization.docx_mode.help"
    | "account.personalization.docx_mode.structured"
    | "account.personalization.docx_mode.ai"
    | "account.personalization.docx_edit_mode"
    | "account.personalization.docx_edit_mode.help"
    | "account.personalization.docx_edit_mode.standard"
    | "account.personalization.docx_edit_mode.two_pass"
    | "account.personalization.docx_technical_prompt"
    | "account.personalization.docx_technical_prompt.help"
    | "account.personalization.docx_technical_prompt.reset"
    | "account.personalization.docx_router"
    | "account.personalization.docx_router.help"
    | "account.personalization.docx_router.enabled"
    | "account.personalization.docx_router.disabled"
    | "account.personalization.docx_router_limit"
    | "account.personalization.docx_router_limit.help"
    | "account.personalization.docx_router_model_mode"
    | "account.personalization.docx_router_model_mode.same"
    | "account.personalization.docx_router_model_mode.custom"
    | "account.personalization.docx_router_model"
    | "account.personalization.contrast.normal"
    | "account.personalization.contrast.high"
    | "account.personalization.emphasis.subtle"
    | "account.personalization.emphasis.strong"
    | "account.language.title"
    | "account.language.help"
    | "account.language.interface_title"
    | "account.language.system_prompt_title"
    | "account.language.system_prompt_help"
    | "account.language.fr"
    | "account.language.en"
    | "workflows.title"
    | "workflows.search"
    | "workflows.tabs.all"
    | "workflows.tabs.builtin"
    | "workflows.tabs.custom"
    | "workflows.tabs.canvas"
    | "workflows.tabs.hidden"
    | "common.search"
    | "common.cancel"
    | "common.delete"
    | "common.actions"
    | "common.created"
    | "common.create_new"
    | "common.add_documents"
    | "common.download"
    | "common.upload"
    | "common.no_matches"
    | "common.no_documents_yet"
    | "common.no_projects_found"
    | "account.profile.title"
    | "account.profile.display_name"
    | "account.profile.display_name.placeholder"
    | "account.profile.organisation"
    | "account.profile.organisation.placeholder"
    | "account.profile.email"
    | "account.plan.title"
    | "account.actions.title"
    | "account.actions.sign_out"
    | "account.chat_history.help"
    | "account.chat_history.confirm"
    | "account.chat_history.clear"
    | "account.chat_history.clearing"
    | "account.chat_history.cleared"
    | "account.chat_history.error"
    | "account.danger.title"
    | "account.danger.help"
    | "account.danger.confirm"
    | "account.danger.delete"
    | "account.danger.deleting"
    | "account.save"
    | "account.saved"
    | "account.saving"
    | "tabular.title"
    | "tabular.tabs.all"
    | "tabular.tabs.in_project"
    | "tabular.tabs.standalone"
    | "tabular.search_reviews"
    | "tabular.filter_by_project"
    | "flow.step.documents"
    | "flow.step.selection"
    | "flow.step.condition"
    | "flow.step.prompt"
    | "flow.step.response"
    | "flow.subtitle.documents"
    | "flow.subtitle.selection_default"
    | "flow.subtitle.prompt_default"
    | "flow.intent.documents"
    | "flow.intent.selection"
    | "flow.intent.condition"
    | "flow.intent.prompt"
    | "flow.intent.response"
    | "flow.tag.variable"
    | "flow.tag.output"
    | "flow.tag.shows"
    | "flow.ui.split_branch"
    | "flow.ui.true_branch"
    | "flow.ui.false_branch"
  | "flow.ui.prompt_markdown"
  | "flow.ui.shows_variable"
  | "flow.run.prompt_from_workflow"
  | "flow.run.response_shows_variable"
  | "flow.canvas.title"
  | "flow.canvas.hint"
  | "flow.canvas.reset_view"
  | "flow.menu.modify"
  | "flow.menu.add_below"
  | "flow.menu.connect_to_response"
  | "flow.edit.modal_title"
  | "flow.edit.type"
  | "flow.edit.title"
  | "flow.edit.question"
  | "flow.edit.collected_variable"
    | "flow.edit.choices_comma"
    | "tabular.columns"
    | "tabular.documents"
    | "tabular.project"
    | "tabular.name"
    | "tabular.new_review"
    | "tabular.review_name"
    | "tabular.workflow_template"
    | "tabular.no_template"
    | "tabular.create_under_project"
    | "tabular.select_documents"
    | "tabular.project_documents"
    | "flow.toolbar.add_selection"
    | "flow.toolbar.condition"
    | "flow.toolbar.add_prompt"
    | "flow.toolbar.add_response"
    | "workflow.new.title"
    | "workflow.new.name"
    | "workflow.new.type"
    | "workflow.new.practice_area"
  | "workflow.type.assistant"
  | "workflow.type.tableau"
  | "workflow.type.canvas";

type Dict = Record<I18nKey, string>;

export const DICTS: Record<Locale, Dict> = {
    en: {
        "nav.assistant": "Assistant",
        "nav.projects": "Projects",
        "nav.tabular": "Tables",
        "nav.workflows": "Workflows",
        "nav.canvas": "Canvas",
        "nav.automations": "Automations",
        "nav.workshop": "Workshop",
        "sidebar.open": "Open menu",
        "sidebar.close": "Close menu",
        "sidebar.history": "History",
        "sidebar.no_chats": "No chats yet",
        "sidebar.account_settings": "Account settings",
        "account.settings": "Settings",
        "account.tabs.general": "General",
        "account.tabs.models": "Models & API Keys",
        "account.tabs.personalization": "Personalization",
        "account.tabs.language": "Language",
        "account.personalization.title": "Personalization",
        "account.personalization.help": "Adjust the visual tone of the interface on this device.",
        "account.personalization.theme": "Theme",
        "account.personalization.theme.light": "Light",
        "account.personalization.theme.dark": "Dark",
        "account.personalization.contrast": "Contrast",
        "account.personalization.emphasis": "Emphasis",
        "account.personalization.docx_mode": "DOCX generation",
        "account.personalization.docx_mode.help":
            "Choose whether Michelle applies deterministic DOCX improvements, such as backend-owned contract signature blocks, or lets the AI draft the whole document.",
        "account.personalization.docx_mode.structured": "Structured",
        "account.personalization.docx_mode.ai": "AI freeform",
        "account.personalization.docx_edit_mode": "Advanced DOCX editing",
        "account.personalization.docx_edit_mode.help":
            "Choose whether DOCX edits use the standard single model pass or a second technical planning pass before applying changes.",
        "account.personalization.docx_edit_mode.standard": "Standard",
        "account.personalization.docx_edit_mode.two_pass": "Two-pass",
        "account.personalization.docx_technical_prompt": "DOCX technical prompt",
        "account.personalization.docx_technical_prompt.help":
            "Customize the second pass that converts the legal intent into a strict DOCX operation.",
        "account.personalization.docx_technical_prompt.reset": "Reset",
        "account.personalization.docx_router": "DOCX pre-router",
        "account.personalization.docx_router.help":
            "Use a small routing call before the main answer to send only the DOCX tools needed for this request.",
        "account.personalization.docx_router.enabled": "Enabled",
        "account.personalization.docx_router.disabled": "Disabled",
        "account.personalization.docx_router_limit": "Character limit",
        "account.personalization.docx_router_limit.help":
            "If the latest message is longer than this, Michelle skips routing and keeps the current full DOCX toolset.",
        "account.personalization.docx_router_model_mode": "Router model",
        "account.personalization.docx_router_model_mode.same": "Same as chat",
        "account.personalization.docx_router_model_mode.custom": "Dedicated model",
        "account.personalization.docx_router_model": "Dedicated router model",
        "account.personalization.contrast.normal": "Normal",
        "account.personalization.contrast.high": "High",
        "account.personalization.emphasis.subtle": "Subtle",
        "account.personalization.emphasis.strong": "Strong",
        "account.language.title": "Language",
        "account.language.help":
            "Choose the language for the interface (applies immediately).",
        "account.language.interface_title": "Interface",
        "account.language.system_prompt_title": "Assistant system prompt",
        "account.language.system_prompt_help":
            "Choose the language used for Michelle's hidden assistant instructions.",
        "account.language.fr": "French",
        "account.language.en": "English",
        "workflows.title": "Workflows",
        "workflows.search": "Search workflows…",
        "workflows.tabs.all": "All",
        "workflows.tabs.builtin": "Built-in",
        "workflows.tabs.custom": "Custom",
        "workflows.tabs.canvas": "Canvas",
        "workflows.tabs.hidden": "Hidden",
        "common.search": "Search…",
        "common.cancel": "Cancel",
        "common.delete": "Delete",
        "common.actions": "Actions",
        "common.created": "Created",
        "common.create_new": "Create new",
        "common.add_documents": "Add documents",
        "common.download": "Download",
        "common.upload": "Upload",
        "common.no_matches": "No matches found",
        "common.no_documents_yet": "No documents yet",
        "common.no_projects_found": "No projects found",
        "account.profile.title": "Profile",
        "account.profile.display_name": "Display name",
        "account.profile.display_name.placeholder": "Enter your name",
        "account.profile.organisation": "Organisation",
        "account.profile.organisation.placeholder": "Enter your organisation",
        "account.profile.email": "Email",
        "account.plan.title": "Usage plan",
        "account.actions.title": "Actions",
        "account.actions.sign_out": "Sign out",
        "account.chat_history.help":
            "Delete your chat history without deleting your account, projects, or documents.",
        "account.chat_history.confirm":
            "Delete all chats you created? This cannot be undone.",
        "account.chat_history.clear": "Delete chat history",
        "account.chat_history.clearing": "Deleting...",
        "account.chat_history.cleared": "Chat history deleted",
        "account.chat_history.error":
            "Failed to delete chat history. Please try again.",
        "account.danger.title": "Danger zone",
        "account.danger.help":
            "Permanently delete your account and all associated data. This action cannot be undone.",
        "account.danger.confirm":
            "Are you sure? This will permanently delete your account.",
        "account.danger.delete": "Delete account",
        "account.danger.deleting": "Deleting…",
        "account.save": "Save",
        "account.saved": "Saved",
        "account.saving": "Saving…",
        "tabular.title": "Tables",
        "tabular.tabs.all": "All",
        "tabular.tabs.in_project": "In project",
        "tabular.tabs.standalone": "Standalone",
        "tabular.search_reviews": "Search tables…",
        "tabular.filter_by_project": "Filter by project",
        "flow.step.documents": "File upload",
        "flow.step.selection": "Selection",
        "flow.step.condition": "Condition",
        "flow.step.prompt": "Prompt",
        "flow.step.response": "Response",
        "flow.subtitle.documents": "Uses documents selected at run time.",
        "flow.subtitle.selection_default": "Collect a user choice.",
        "flow.subtitle.prompt_default": "Prompt step",
        "flow.intent.documents": "Documents",
        "flow.intent.selection": "Question",
        "flow.intent.condition": "Branching",
        "flow.intent.prompt": "AI analysis",
        "flow.intent.response": "Displayed result",
        "flow.tag.variable": "Variable",
        "flow.tag.output": "Output",
        "flow.tag.shows": "Shows",
        "flow.ui.split_branch": "Split branch",
        "flow.ui.true_branch": "True branch",
        "flow.ui.false_branch": "False branch",
        "flow.ui.prompt_markdown": "Prompt (markdown)",
        "flow.ui.shows_variable": "Shows variable",
        "flow.run.prompt_from_workflow": "Prompt (from workflow)",
        "flow.run.response_shows_variable": "Response shows variable",
        "flow.canvas.title": "Workflow map",
        "flow.canvas.hint": "Drag to move, wheel to zoom.",
        "flow.canvas.reset_view": "Reset view",
        "flow.menu.modify": "Modify",
        "flow.menu.add_below": "Add below",
        "flow.menu.connect_to_response": "Connect to response",
        "flow.edit.modal_title": "Edit block",
        "flow.edit.type": "Type",
        "flow.edit.title": "Title",
        "flow.edit.question": "Question",
        "flow.edit.collected_variable": "Collected variable",
        "flow.edit.choices_comma": "Choices (comma separated)",
        "tabular.name": "Name",
        "tabular.columns": "Columns",
        "tabular.documents": "Documents",
        "tabular.project": "Project",
        "tabular.new_review": "New review",
        "tabular.review_name": "Review name",
        "tabular.workflow_template": "Workflow template",
        "tabular.no_template": "No template — start from scratch",
        "tabular.create_under_project": "Create under a project",
        "tabular.select_documents": "Select documents",
        "tabular.project_documents": "Project documents",
        "flow.toolbar.add_selection": "+ Selection",
        "flow.toolbar.condition": "Condition",
        "flow.toolbar.add_prompt": "+ Prompt",
        "flow.toolbar.add_response": "+ Response",
        "workflow.new.title": "New workflow",
        "workflow.new.name": "Workflow name",
        "workflow.new.type": "Type",
        "workflow.new.practice_area": "Practice area",
        "workflow.type.assistant": "Assistant",
        "workflow.type.tableau": "Table",
        "workflow.type.canvas": "Canvas",
    },
    fr: {
        "nav.assistant": "Assistant",
        "nav.projects": "Projets",
        "nav.tabular": "Tableaux",
        "nav.workflows": "Workflows",
        "nav.canvas": "Canvas",
        "nav.automations": "Automatisation",
        "nav.workshop": "Atelier",
        "sidebar.open": "Ouvrir le menu",
        "sidebar.close": "Fermer le menu",
        "sidebar.history": "Historique",
        "sidebar.no_chats": "Aucun chat pour l’instant",
        "sidebar.account_settings": "Paramètres du compte",
        "account.settings": "Paramètres",
        "account.tabs.general": "Général",
        "account.tabs.models": "Modèles & clés API",
        "account.tabs.personalization": "Personnalisation",
        "account.tabs.language": "Langue",
        "account.personalization.title": "Personnalisation",
        "account.personalization.help": "Ajuste l’apparence de l’interface sur cet appareil.",
        "account.personalization.theme": "Mode",
        "account.personalization.theme.light": "Clair",
        "account.personalization.theme.dark": "Sombre",
        "account.personalization.contrast": "Contraste",
        "account.personalization.emphasis": "Accentuation",
        "account.personalization.docx_mode": "Génération DOCX",
        "account.personalization.docx_mode.help":
            "Choisis si Michelle applique des améliorations DOCX déterministes, comme le bloc signature contractuel côté backend, ou laisse l'IA rédiger tout le document.",
        "account.personalization.docx_mode.structured": "Structurée",
        "account.personalization.docx_mode.ai": "IA libre",
        "account.personalization.docx_edit_mode": "Edition DOCX avancee",
        "account.personalization.docx_edit_mode.help":
            "Choisis si les modifications DOCX utilisent le passage standard ou un deuxieme appel technique avant application.",
        "account.personalization.docx_edit_mode.standard": "Standard",
        "account.personalization.docx_edit_mode.two_pass": "Deux passes",
        "account.personalization.docx_technical_prompt": "Prompt technique DOCX",
        "account.personalization.docx_technical_prompt.help":
            "Personnalise le deuxieme appel qui transforme l'intention juridique en operation DOCX stricte.",
        "account.personalization.docx_technical_prompt.reset": "Reinitialiser",
        "account.personalization.docx_router": "Pre-routeur DOCX",
        "account.personalization.docx_router.help":
            "Lance un petit appel de routage avant la reponse principale pour envoyer seulement les outils DOCX utiles.",
        "account.personalization.docx_router.enabled": "Active",
        "account.personalization.docx_router.disabled": "Desactive",
        "account.personalization.docx_router_limit": "Limite de caracteres",
        "account.personalization.docx_router_limit.help":
            "Si le dernier message depasse cette limite, Michelle saute le routage et garde le jeu d'outils DOCX complet.",
        "account.personalization.docx_router_model_mode": "Modele du routeur",
        "account.personalization.docx_router_model_mode.same": "Meme modele",
        "account.personalization.docx_router_model_mode.custom": "Modele dedie",
        "account.personalization.docx_router_model": "Modele dedie au routeur",
        "account.personalization.contrast.normal": "Normal",
        "account.personalization.contrast.high": "Élevé",
        "account.personalization.emphasis.subtle": "Discrète",
        "account.personalization.emphasis.strong": "Marquée",
        "account.language.title": "Langue",
        "account.language.help":
            "Choisis la langue de l’interface (application immédiate).",
        "account.language.interface_title": "Interface",
        "account.language.system_prompt_title": "Prompt système de l’assistant",
        "account.language.system_prompt_help":
            "Choisis la langue des instructions cachées utilisées par Michelle.",
        "account.language.fr": "Français",
        "account.language.en": "Anglais",
        "workflows.title": "Workflows",
        "workflows.search": "Rechercher des workflows…",
        "workflows.tabs.all": "Tous",
        "workflows.tabs.builtin": "Inclus",
        "workflows.tabs.custom": "Personnalisés",
        "workflows.tabs.canvas": "Canvas",
        "workflows.tabs.hidden": "Masqués",
        "common.search": "Rechercher…",
        "common.cancel": "Annuler",
        "common.delete": "Supprimer",
        "common.actions": "Actions",
        "common.created": "Créé le",
        "common.create_new": "Créer",
        "common.add_documents": "Ajouter des documents",
        "common.download": "Télécharger",
        "common.upload": "Importer",
        "common.no_matches": "Aucun résultat",
        "common.no_documents_yet": "Aucun document pour l’instant",
        "common.no_projects_found": "Aucun projet trouvé",
        "account.profile.title": "Profil",
        "account.profile.display_name": "Nom affiché",
        "account.profile.display_name.placeholder": "Entre ton nom",
        "account.profile.organisation": "Organisation",
        "account.profile.organisation.placeholder": "Entre ton organisation",
        "account.profile.email": "Email",
        "account.plan.title": "Forfait",
        "account.actions.title": "Actions",
        "account.actions.sign_out": "Se déconnecter",
        "account.chat_history.help":
            "Supprime ton historique de chats sans supprimer ton compte, tes projets ou tes documents.",
        "account.chat_history.confirm":
            "Supprimer tous les chats que tu as crees ? Cette action est irreversible.",
        "account.chat_history.clear": "Supprimer l'historique de chat",
        "account.chat_history.clearing": "Suppression...",
        "account.chat_history.cleared": "Historique supprime",
        "account.chat_history.error":
            "Impossible de supprimer l'historique. Reessaie.",
        "account.danger.title": "Zone sensible",
        "account.danger.help":
            "Supprime définitivement ton compte et toutes les données associées. Cette action est irréversible.",
        "account.danger.confirm":
            "Tu es sûr ? Cela supprimera définitivement ton compte.",
        "account.danger.delete": "Supprimer le compte",
        "account.danger.deleting": "Suppression…",
        "account.save": "Enregistrer",
        "account.saved": "Enregistré",
        "account.saving": "Enregistrement…",
        "tabular.title": "Tableaux",
        "tabular.tabs.all": "Tout",
        "tabular.tabs.in_project": "Dans un projet",
        "tabular.tabs.standalone": "Hors projet",
        "tabular.search_reviews": "Rechercher des tableaux…",
        "tabular.filter_by_project": "Filtrer par projet",
        "flow.step.documents": "Import de fichier",
        "flow.step.selection": "Sélection",
        "flow.step.condition": "Condition",
        "flow.step.prompt": "Prompt",
        "flow.step.response": "Réponse",
        "flow.subtitle.documents": "Utilise les documents choisis lors de l’exécution.",
        "flow.subtitle.selection_default": "Collecte un choix utilisateur.",
        "flow.subtitle.prompt_default": "Étape de prompt",
        "flow.intent.documents": "Documents utilisés",
        "flow.intent.selection": "Question posée",
        "flow.intent.condition": "Branchement",
        "flow.intent.prompt": "Analyse IA",
        "flow.intent.response": "Résultat affiché",
        "flow.tag.variable": "Variable",
        "flow.tag.output": "Sortie",
        "flow.tag.shows": "Affiche",
        "flow.ui.split_branch": "Diviser en 2 branches",
        "flow.ui.true_branch": "Branche vraie",
        "flow.ui.false_branch": "Branche fausse",
        "flow.ui.prompt_markdown": "Prompt (markdown)",
        "flow.ui.shows_variable": "Variable affichée",
        "flow.run.prompt_from_workflow": "Prompt (du workflow)",
        "flow.run.response_shows_variable": "La réponse affiche la variable",
        "flow.canvas.title": "Carte du workflow",
        "flow.canvas.hint": "Glisse pour déplacer, molette pour zoomer.",
        "flow.canvas.reset_view": "Réinitialiser la vue",
        "flow.menu.modify": "Modifier",
        "flow.menu.add_below": "Ajouter en dessous",
        "flow.menu.connect_to_response": "Connecter à une réponse",
        "flow.edit.modal_title": "Modifier le bloc",
        "flow.edit.type": "Type",
        "flow.edit.title": "Titre",
        "flow.edit.question": "Question",
        "flow.edit.collected_variable": "Variable collectée",
        "flow.edit.choices_comma": "Choix (séparés par des virgules)",
        "tabular.name": "Nom",
        "tabular.columns": "Colonnes",
        "tabular.documents": "Documents",
        "tabular.project": "Projet",
        "tabular.new_review": "Nouveau tableau",
        "tabular.review_name": "Nom du tableau",
        "tabular.workflow_template": "Modèle de workflow",
        "tabular.no_template": "Aucun modèle — partir de zéro",
        "tabular.create_under_project": "Créer dans un projet",
        "tabular.select_documents": "Sélectionner des documents",
        "tabular.project_documents": "Documents du projet",
        "flow.toolbar.add_selection": "+ Sélection",
        "flow.toolbar.condition": "Condition",
        "flow.toolbar.add_prompt": "+ Prompt",
        "flow.toolbar.add_response": "+ Réponse",
        "workflow.new.title": "Nouveau workflow",
        "workflow.new.name": "Nom du workflow",
        "workflow.new.type": "Type",
        "workflow.new.practice_area": "Domaine",
        "workflow.type.assistant": "Assistant",
        "workflow.type.tableau": "Tableau",
        "workflow.type.canvas": "Canvas",
    },
};
