/** `settings.permission` namespace dictionaries (the Permission row's copy). */

/** Locale namespace shared by both current-session permission pickers. */
export const PERMISSION_ACCESS_NS = 'permission.access'

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'title': '默认权限模式',
  'description': '选择新会话的默认权限模式',
  'loading': '加载中',
  'unavailable': '不可用',
  'preset.readOnly': '询问权限',
  'preset.workspaceWrite': '工作区内自动接受',
  'preset.fullAccess': '绕过权限',
  'confirm.title': '确认启用绕过权限？',
  'confirm.description': '启用绕过权限后，新会话将跳过权限确认，并且可以直接执行更多操作，包括敏感操作、文件修改或外部命令。仅建议在你信任后续任务时使用。',
  'confirm.acknowledge': '我已了解风险，并愿意继续',
  'confirm.cancel': '取消',
  'confirm.enable': '启用绕过权限',
} satisfies Record<string, string>

/** The settings.permission namespace key union. */
export type PermissionSettingsKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'title': 'Default permission mode',
  'description': 'Choose the default permission mode for new sessions',
  'loading': 'Loading',
  'unavailable': 'Unavailable',
  'preset.readOnly': 'Ask permissions',
  'preset.workspaceWrite': 'Auto-accept in workspace',
  'preset.fullAccess': 'Bypass permissions',
  'confirm.title': 'Enable Bypass permissions?',
  'confirm.description': 'Bypass permissions lets new sessions skip permission prompts and perform more actions directly, including sensitive operations, file changes, or external commands. Only use it when you trust subsequent tasks.',
  'confirm.acknowledge': 'I understand the risks and want to continue',
  'confirm.cancel': 'Cancel',
  'confirm.enable': 'Enable Bypass permissions',
} satisfies Record<PermissionSettingsKey, string>

/** Simplified Chinese dictionary for the current-session popup gate. */
export const accessZh = {
  'mode': '权限模式，当前：{name}',
  'close': '关闭',
  'preset.readOnly': '询问权限',
  'preset.workspaceWrite': '工作区内自动接受',
  'preset.fullAccess': '绕过权限',
  'plan.label': '计划模式',
  'cycle.hint': '按 Shift+Tab 切换',
  'cycle.label': '切换权限模式',
  'confirm.title': '确认启用绕过权限？',
  'confirm.description': '启用绕过权限后，智能体将跳过权限确认，并且可以直接执行更多操作，包括敏感操作、文件修改或外部命令。仅建议在你信任当前任务时使用。',
  'confirm.acknowledge': '我已了解风险，并愿意继续',
  'confirm.cancel': '取消',
  'confirm.enable': '启用绕过权限',
  'auto.label': '自动审查',
  'auto.badge': 'EXP',
  'auto.description': '无沙箱运行；每次原生工具调用和 PTC 内层调用前由同一模型进行实验性审查。',
  'auto.confirm.title': '确认启用自动审查（实验）？',
  'auto.confirm.description': '自动审查不使用沙箱。每次原生工具调用和 PTC 内层调用前，都会由与当前 agent 相同的模型进行审查；审查拒绝的调用由你批准或拒绝。此功能仍属实验性，可能误放行或误拒绝，并会消耗额外 token。',
  'auto.confirm.acknowledge': '我已了解这些风险，并愿意继续',
  'auto.confirm.enable': '启用自动审查',
} satisfies Record<string, string>

/** Current-session popup-gate key union. */
export type PermissionAccessKey = keyof typeof accessZh

/** English dictionary for the current-session popup gate. */
export const accessEn = {
  'mode': 'Permission mode, current: {name}',
  'close': 'Close',
  'preset.readOnly': 'Ask permissions',
  'preset.workspaceWrite': 'Auto-accept in workspace',
  'preset.fullAccess': 'Bypass permissions',
  'plan.label': 'Plan mode',
  'cycle.hint': 'Shift+Tab to cycle',
  'cycle.label': 'Cycle permission mode',
  'confirm.title': 'Enable Bypass permissions?',
  'confirm.description': 'Bypass permissions skips permission prompts and lets EvenDeeper perform more actions directly, including sensitive operations, file changes, or external commands. Only use it when you trust the current task.',
  'confirm.acknowledge': 'I understand the risks and want to continue',
  'confirm.cancel': 'Cancel',
  'confirm.enable': 'Enable Bypass permissions',
  'auto.label': 'Auto review',
  'auto.badge': 'EXP',
  'auto.description': 'Run without a sandbox after an experimental same-model review of every native tool call and PTC inner call.',
  'auto.confirm.title': 'Enable Auto review (experimental)?',
  'auto.confirm.description': 'Auto review runs without a sandbox. Before every native tool call and PTC inner call, the same model as the current agent reviews whether to allow it; you approve or reject each call it denies. This feature is experimental, can falsely allow or deny actions, and uses additional tokens.',
  'auto.confirm.acknowledge': 'I understand these risks and want to continue',
  'auto.confirm.enable': 'Enable Auto review',
} satisfies Record<PermissionAccessKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'title': 'デフォルトの権限モード',
  'description': '新しいセッションのデフォルトの権限モードを選択',
  'loading': '読み込み中',
  'unavailable': '利用不可',
  'preset.readOnly': '権限を確認',
  'preset.workspaceWrite': 'ワークスペース内で自動承認',
  'preset.fullAccess': '権限をバイパス',
  'confirm.title': '「権限をバイパス」を有効にしますか？',
  'confirm.description': '「権限をバイパス」では、新しいセッションで確認ステップが減り、機密操作・ファイル変更・外部コマンドなど多くの操作を直接実行できるようになります。以降のタスクを信頼できる場合にのみ使用してください。',
  'confirm.acknowledge': 'リスクを理解し、続行します',
  'confirm.cancel': 'キャンセル',
  'confirm.enable': '「権限をバイパス」を有効にする',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'title': 'Modo de permisos predeterminado',
  'description': 'Elija el modo de permiso predeterminado para nuevas sesiones',
  'loading': 'Cargando',
  'unavailable': 'No disponible',
  'preset.readOnly': 'Pedir permisos',
  'preset.workspaceWrite': 'Autoaceptar en el espacio de trabajo',
  'preset.fullAccess': 'Omitir permisos',
  'confirm.title': '¿Habilitar Omitir permisos?',
  'confirm.description': 'El modo Omitir permisos permite que las nuevas sesiones reduzcan los pasos de confirmación y realicen más acciones directamente, incluidas operaciones confidenciales, cambios de archivos o comandos externos. Úselo sólo cuando confíe en las tareas posteriores.',
  'confirm.acknowledge': 'Entiendo los riesgos y quiero continuar.',
  'confirm.cancel': 'Cancelar',
  'confirm.enable': 'Habilitar Omitir permisos',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'title': "Mode d'autorisation par défaut",
  'description': "Choisissez le mode d'autorisation par défaut pour les nouvelles sessions",
  'loading': 'Chargement',
  'unavailable': 'Indisponible',
  'preset.readOnly': 'Demander les autorisations',
  'preset.workspaceWrite': 'Accepter automatiquement dans l’espace de travail',
  'preset.fullAccess': 'Contourner les autorisations',
  'confirm.title': 'Activer Contourner les autorisations ?',
  'confirm.description': "Le mode Contourner les autorisations permet aux nouvelles sessions de réduire les étapes de confirmation et d'effectuer directement davantage d'actions, notamment des opérations sensibles, des modifications de fichiers ou des commandes externes. Utilisez-le uniquement lorsque vous faites confiance aux tâches suivantes.",
  'confirm.acknowledge': 'Je comprends les risques et je veux continuer',
  'confirm.cancel': 'Annuler',
  'confirm.enable': 'Activer Contourner les autorisations',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'title': 'Standard-Berechtigungsmodus',
  'description': 'Wählen Sie den Standardberechtigungsmodus für neue Sitzungen',
  'loading': 'Laden',
  'unavailable': 'Nicht verfügbar',
  'preset.readOnly': 'Berechtigungen erfragen',
  'preset.workspaceWrite': 'Im Arbeitsbereich automatisch akzeptieren',
  'preset.fullAccess': 'Berechtigungen umgehen',
  'confirm.title': '„Berechtigungen umgehen“ aktivieren?',
  'confirm.description': 'Mit „Berechtigungen umgehen“ können neue Sitzungen die Bestätigungsschritte reduzieren und mehr Aktionen direkt ausführen, einschließlich vertraulicher Vorgänge, Dateiänderungen oder externer Befehle. Verwenden Sie es nur, wenn Sie nachfolgenden Aufgaben vertrauen.',
  'confirm.acknowledge': 'Ich verstehe die Risiken und möchte weitermachen',
  'confirm.cancel': 'Abbrechen',
  'confirm.enable': '„Berechtigungen umgehen“ aktivieren',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'title': 'Режим разрешений по умолчанию',
  'description': 'Выберите режим разрешений по умолчанию для новых сеансов',
  'loading': 'Загрузка',
  'unavailable': 'Недоступно',
  'preset.readOnly': 'Запрашивать разрешения',
  'preset.workspaceWrite': 'Автопринятие в рабочей области',
  'preset.fullAccess': 'Обходить разрешения',
  'confirm.title': 'Включить режим «Обходить разрешения»?',
  'confirm.description': 'Режим «Обходить разрешения» позволяет новым сеансам сократить количество шагов подтверждения и напрямую выполнять больше действий, включая конфиденциальные операции, изменение файлов или внешние команды. Используйте его только в том случае, если вы доверяете последующим задачам.',
  'confirm.acknowledge': 'Я понимаю риски и хочу продолжить',
  'confirm.cancel': 'Отмена',
  'confirm.enable': 'Включить «Обходить разрешения»',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'title': 'Modo de permissão padrão',
  'description': 'Escolha o modo de permissão padrão para novas sessões',
  'loading': 'Carregando',
  'unavailable': 'Indisponível',
  'preset.readOnly': 'Pedir permissões',
  'preset.workspaceWrite': 'Aceitar automaticamente no espaço de trabalho',
  'preset.fullAccess': 'Ignorar permissões',
  'confirm.title': 'Ativar Ignorar permissões?',
  'confirm.description': 'O modo Ignorar permissões permite que novas sessões reduzam as etapas de confirmação e executem mais ações diretamente, incluindo operações confidenciais, alterações de arquivos ou comandos externos. Use-o apenas quando confiar nas tarefas subsequentes.',
  'confirm.acknowledge': 'Entendo os riscos e quero continuar',
  'confirm.cancel': 'Cancelar',
  'confirm.enable': 'Ativar Ignorar permissões',
} satisfies Record<keyof typeof en, string>

/** Japanese copy, checked against the English keys. */
export const accessJa = {
  'mode': '権限モード、現在: {name}',
  'close': '閉じる',
  'preset.readOnly': '権限を確認',
  'preset.workspaceWrite': 'ワークスペース内で自動承認',
  'preset.fullAccess': '権限をバイパス',
  'plan.label': 'プランモード',
  'cycle.hint': 'Shift+Tab で切り替え',
  'cycle.label': '権限モードを切り替え',
  'confirm.title': '「権限をバイパス」を有効にしますか？',
  'confirm.description': '「権限をバイパス」では確認ステップが減り、エージェントが機密操作・ファイル変更・外部コマンドなど多くの操作を直接実行できるようになります。現在のタスクを信頼できる場合にのみ使用してください。',
  'confirm.acknowledge': 'リスクを理解し、続行します',
  'confirm.cancel': 'キャンセル',
  'confirm.enable': '「権限をバイパス」を有効にする',
  'auto.label': '自動認可レビュー',
  'auto.badge': 'EXP',
  'auto.description': 'すべてのネイティブツール呼び出しと PTC 内部呼び出しを実験的な同一モデルでレビューしたうえで、サンドボックスなしで実行します。',
  'auto.confirm.title': '自動認可レビュー（実験的）を有効にしますか？',
  'auto.confirm.description': '自動認可レビューはサンドボックスなしで実行されます。ネイティブツール呼び出しと PTC 内部呼び出しのたびに、現在のエージェントと同じモデルが許可可否をレビューし、拒否された呼び出しはあなたが承認または却下します。この機能は実験的であり、操作を誤って許可・拒否する可能性があり、追加のトークンを消費します。',
  'auto.confirm.acknowledge': 'これらのリスクを理解し、続行します',
  'auto.confirm.enable': '自動認可レビューを有効にする',
} satisfies Record<keyof typeof accessEn, string>

/** Spanish dictionary, checked against the English keys. */
export const accessEs = {
  'mode': 'Modo de permisos, actual: {name}',
  'close': 'Cerrar',
  'preset.readOnly': 'Pedir permisos',
  'preset.workspaceWrite': 'Autoaceptar en el espacio de trabajo',
  'preset.fullAccess': 'Omitir permisos',
  'plan.label': 'Modo plan',
  'cycle.hint': 'Shift+Tab para cambiar',
  'cycle.label': 'Cambiar modo de permisos',
  'confirm.title': '¿Habilitar Omitir permisos?',
  'confirm.description': 'El modo Omitir permisos reduce los pasos de confirmación y permite al agente realizar más acciones directamente, incluidas operaciones confidenciales, cambios de archivos o comandos externos. Úselo solo cuando confíe en la tarea actual.',
  'confirm.acknowledge': 'Entiendo los riesgos y quiero continuar.',
  'confirm.cancel': 'Cancelar',
  'confirm.enable': 'Habilitar Omitir permisos',
  'auto.label': 'Auto review',
  'auto.badge': 'EXP',
  'auto.description': 'Ejecute sin una zona de pruebas después de una revisión experimental del mismo modelo de cada llamada de herramienta nativa y llamada interna PTC.',
  'auto.confirm.title': '¿Habilitar Auto review (experimental)?',
  'auto.confirm.description': 'Auto review se ejecuta sin zona de pruebas. Antes de cada llamada a la herramienta nativa y llamada interna PTC, el mismo modelo que el agente actual revisa si se permite; usted aprueba o rechaza cada llamada que rechaza. Esta característica es experimental, puede permitir o denegar acciones falsamente y utiliza tokens adicionales.',
  'auto.confirm.acknowledge': 'Entiendo estos riesgos y quiero continuar',
  'auto.confirm.enable': 'Habilitar Auto review',
} satisfies typeof accessEn

/** French dictionary, checked against the English keys. */
export const accessFr = {
  'mode': "Mode d'autorisation, actuel : {name}",
  'close': 'Fermer',
  'preset.readOnly': 'Demander les autorisations',
  'preset.workspaceWrite': 'Accepter automatiquement dans l’espace de travail',
  'preset.fullAccess': 'Contourner les autorisations',
  'plan.label': 'Mode plan',
  'cycle.hint': 'Maj+Tab pour changer',
  'cycle.label': 'Changer de mode d’autorisation',
  'confirm.title': 'Activer Contourner les autorisations ?',
  'confirm.description': "Le mode Contourner les autorisations réduit les étapes de confirmation et permet à l'agent d'effectuer directement davantage d'actions, notamment des opérations sensibles, des modifications de fichiers ou des commandes externes. Utilisez-le uniquement lorsque vous faites confiance à la tâche en cours.",
  'confirm.acknowledge': 'Je comprends les risques et je veux continuer',
  'confirm.cancel': 'Annuler',
  'confirm.enable': 'Activer Contourner les autorisations',
  'auto.label': 'Auto review',
  'auto.badge': 'EXP',
  'auto.description': "Exécutez sans bac à sable après un examen expérimental sur le même modèle de chaque appel d'outil natif et appel interne PTC.",
  'auto.confirm.title': 'Activer Auto review (expérimental) ?',
  'auto.confirm.description': "Auto review fonctionne sans bac à sable. Avant chaque appel d'outil natif et appel interne PTC, le même modèle que l'agent actuel vérifie s'il doit l'autoriser ; vous approuvez ou rejetez chaque appel qu'il refuse. Cette fonctionnalité est expérimentale, peut autoriser ou refuser à tort des actions et utilise des jetons supplémentaires.",
  'auto.confirm.acknowledge': 'Je comprends ces risques et je veux continuer',
  'auto.confirm.enable': 'Activer Auto review',
} satisfies typeof accessEn

/** German dictionary, checked against the English keys. */
export const accessDe = {
  'mode': 'Berechtigungsmodus, aktuell: {name}',
  'close': 'Schließen',
  'preset.readOnly': 'Berechtigungen erfragen',
  'preset.workspaceWrite': 'Im Arbeitsbereich automatisch akzeptieren',
  'preset.fullAccess': 'Berechtigungen umgehen',
  'plan.label': 'Planmodus',
  'cycle.hint': 'Umschalt+Tab zum Wechseln',
  'cycle.label': 'Berechtigungsmodus wechseln',
  'confirm.title': '„Berechtigungen umgehen“ aktivieren?',
  'confirm.description': 'Mit „Berechtigungen umgehen“ werden Bestätigungsschritte reduziert und der Agent kann mehr Aktionen direkt ausführen, einschließlich vertraulicher Vorgänge, Dateiänderungen oder externer Befehle. Verwenden Sie es nur, wenn Sie der aktuellen Aufgabe vertrauen.',
  'confirm.acknowledge': 'Ich verstehe die Risiken und möchte weitermachen',
  'confirm.cancel': 'Abbrechen',
  'confirm.enable': '„Berechtigungen umgehen“ aktivieren',
  'auto.label': 'Auto review',
  'auto.badge': 'EXP',
  'auto.description': 'Ausführung ohne Sandbox nach einer experimentellen, modellgleichen Überprüfung jedes nativen Toolaufrufs und PTC-Innenaufrufs.',
  'auto.confirm.title': 'Auto review aktivieren (experimentell)?',
  'auto.confirm.description': 'Auto review läuft ohne Sandbox. Vor jedem nativen Tool-Aufruf und PTC-Innenaufruf überprüft dasselbe Modell wie der aktuelle Agent, ob dies zulässig ist. Sie genehmigen oder lehnen jeden abgelehnten Aufruf ab. Diese Funktion ist experimentell, kann Aktionen fälschlicherweise zulassen oder verweigern und verwendet zusätzliche Token.',
  'auto.confirm.acknowledge': 'Ich verstehe diese Risiken und möchte weitermachen',
  'auto.confirm.enable': 'Aktivieren Sie Auto review',
} satisfies typeof accessEn

/** Russian dictionary, checked against the English keys. */
export const accessRu = {
  'mode': 'Режим разрешений, текущий: {name}',
  'close': 'Закрыть',
  'preset.readOnly': 'Запрашивать разрешения',
  'preset.workspaceWrite': 'Автопринятие в рабочей области',
  'preset.fullAccess': 'Обходить разрешения',
  'plan.label': 'Режим плана',
  'cycle.hint': 'Shift+Tab для переключения',
  'cycle.label': 'Переключить режим разрешений',
  'confirm.title': 'Включить режим «Обходить разрешения»?',
  'confirm.description': 'Режим «Обходить разрешения» сокращает количество шагов подтверждения и позволяет агенту напрямую выполнять больше действий, включая конфиденциальные операции, изменения файлов или внешние команды. Используйте его только в том случае, если вы доверяете текущей задаче.',
  'confirm.acknowledge': 'Я понимаю риски и хочу продолжить',
  'confirm.cancel': 'Отмена',
  'confirm.enable': 'Включить «Обходить разрешения»',
  'auto.label': 'Auto review',
  'auto.badge': 'EXP',
  'auto.description': 'Запуск без песочницы после экспериментальной проверки одной и той же модели каждого вызова встроенного инструмента и внутреннего вызова PTC.',
  'auto.confirm.title': 'Включить Auto review (экспериментально)?',
  'auto.confirm.description': 'Auto review работает без песочницы. Перед каждым вызовом собственного инструмента и внутренним вызовом PTC та же модель, что и текущий агент, проверяет, разрешить ли это; вы одобряете или отклоняете каждый вызов, который он отклоняет. Эта функция является экспериментальной, может ошибочно разрешать или запрещать действия и использует дополнительные токены.',
  'auto.confirm.acknowledge': 'Я понимаю эти риски и хочу продолжить',
  'auto.confirm.enable': 'Включить Auto review',
} satisfies typeof accessEn

/** Portuguese dictionary, checked against the English keys. */
export const accessPt = {
  'mode': 'Modo de permissão, atual: {name}',
  'close': 'Fechar',
  'preset.readOnly': 'Pedir permissões',
  'preset.workspaceWrite': 'Aceitar automaticamente no espaço de trabalho',
  'preset.fullAccess': 'Ignorar permissões',
  'plan.label': 'Modo de plano',
  'cycle.hint': 'Shift+Tab para alternar',
  'cycle.label': 'Alternar modo de permissão',
  'confirm.title': 'Ativar Ignorar permissões?',
  'confirm.description': 'O modo Ignorar permissões reduz as etapas de confirmação e permite que o agente execute mais ações diretamente, incluindo operações confidenciais, alterações de arquivos ou comandos externos. Use-o apenas quando confiar na tarefa atual.',
  'confirm.acknowledge': 'Entendo os riscos e quero continuar',
  'confirm.cancel': 'Cancelar',
  'confirm.enable': 'Ativar Ignorar permissões',
  'auto.label': 'Auto review',
  'auto.badge': 'EXP',
  'auto.description': 'Execute sem um sandbox após uma revisão experimental do mesmo modelo de cada chamada de ferramenta nativa e PTC chamada interna.',
  'auto.confirm.title': 'Ativar Auto review (experimental)?',
  'auto.confirm.description': 'Auto review é executado sem sandbox. Antes de cada chamada de ferramenta nativa e chamada interna PTC, o mesmo modelo do agente atual analisa se deve permitir isso; você aprova ou rejeita cada chamada negada. Este recurso é experimental, pode permitir ou negar ações falsamente e usa tokens adicionais.',
  'auto.confirm.acknowledge': 'Entendo esses riscos e quero continuar',
  'auto.confirm.enable': 'Ativar Auto review',
} satisfies typeof accessEn
