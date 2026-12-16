/** Locale bundles for the Instructions settings page. */

import type { SettingsFormLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'

/** English copy. */
export const en = {
  nav: 'Memory',
  description: 'Edit the memory files EvenDeeper reads at the start of each session.',
  user: 'User memory',
  userHint: 'Applies to every project on this computer.',
  project: 'Project memory',
  projectHint: 'Shared with the project; commit it with the code.',
  local: 'Project memory (local)',
  localHint: 'Only for you in this project; keep it out of version control.',
  noProject: 'Open a session to edit its project memory files.',
  missing: 'This file does not exist yet; saving creates it.',
  unsaved: 'Unsaved changes',
  conflict: 'This file changed on disk after it was loaded, so it was not saved. Reload to get the current version; your edits here will be replaced.',
  reload: 'Reload',
  loading: 'Loading…',
  loadFailed: 'The memory files could not be read.',
  save: 'Save',
  saving: 'Saving…',
  saveFailed: 'The file could not be saved; your edits are kept.',
  readOnly: 'This file is read-only.',
  unavailable: 'This file is not available.',
}

/** Locale keys the page renders. */
export type InstructionsLocaleKey = keyof typeof en

/**
 * The form frame's copy, read from this page's dictionary.
 * @param t - the page's locale reader.
 * @returns the labels the shared settings form renders.
 */
export function formLabels(t: (key: InstructionsLocaleKey) => string): SettingsFormLabels {
  return { unavailable: t('unavailable'), readOnly: t('readOnly'), saveFailed: t('saveFailed'), save: t('save'), saving: t('saving') }
}

/** Simplified Chinese copy. */
export const zh: Record<InstructionsLocaleKey, string> = {
  nav: '记忆',
  description: '编辑 EvenDeeper 在每个会话开始时读取的记忆文件。',
  user: '用户记忆',
  userHint: '适用于本机上的所有项目。',
  project: '项目记忆',
  projectHint: '与项目共享，随代码一起提交。',
  local: '项目记忆（本地）',
  localHint: '仅在此项目中对你生效，不要纳入版本控制。',
  noProject: '打开一个会话即可编辑其项目记忆文件。',
  missing: '此文件尚不存在，保存时会创建。',
  unsaved: '有未保存的更改',
  conflict: '此文件在加载后已在磁盘上被修改，因此未保存。重新加载以获取当前版本；你在这里的编辑将被替换。',
  reload: '重新加载',
  loading: '加载中…',
  loadFailed: '无法读取记忆文件。',
  save: '保存',
  saving: '保存中…',
  saveFailed: '文件未能保存，你的编辑已保留。',
  readOnly: '此文件为只读。',
  unavailable: '此文件不可用。',
}

/** Japanese copy, checked against the English keys. */
export const ja = {
  nav: 'メモリ',
  description: 'EvenDeeper が各セッションの開始時に読み込むメモリファイルを編集します。',
  user: 'ユーザーメモリ',
  userHint: 'このコンピューター上のすべてのプロジェクトに適用されます。',
  project: 'プロジェクトメモリ',
  projectHint: 'プロジェクトで共有されます。コードと一緒にコミットしてください。',
  local: 'プロジェクトメモリ（ローカル）',
  localHint: 'このプロジェクトであなただけに適用されます。バージョン管理に含めないでください。',
  noProject: 'セッションを開くと、そのプロジェクトのメモリファイルを編集できます。',
  missing: 'このファイルはまだ存在しません。保存すると作成されます。',
  unsaved: '未保存の変更があります',
  conflict: '読み込み後にディスク上でファイルが変更されたため、保存されませんでした。再読み込みすると最新の内容になり、ここでの編集は置き換えられます。',
  reload: '再読み込み',
  loading: '読み込み中…',
  loadFailed: 'メモリファイルを読み込めませんでした。',
  save: '保存',
  saving: '保存中…',
  saveFailed: 'ファイルを保存できませんでした。編集内容は保持されています。',
  readOnly: 'このファイルは読み取り専用です。',
  unavailable: 'このファイルは利用できません。',
} satisfies Record<InstructionsLocaleKey, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  nav: 'Memoria',
  description: 'Edita los archivos de memoria que EvenDeeper lee al inicio de cada sesión.',
  user: 'Memoria de usuario',
  userHint: 'Se aplican a todos los proyectos de este equipo.',
  project: 'Memoria del proyecto',
  projectHint: 'Se comparten con el proyecto; confírmalas junto con el código.',
  local: 'Memoria del proyecto (local)',
  localHint: 'Solo para ti en este proyecto; mantenla fuera del control de versiones.',
  noProject: 'Abre una sesión para editar los archivos de memoria de su proyecto.',
  missing: 'Este archivo aún no existe; al guardar se creará.',
  unsaved: 'Cambios sin guardar',
  conflict: 'Este archivo cambió en el disco después de cargarse, por lo que no se guardó. Recarga para obtener la versión actual; tus cambios aquí se reemplazarán.',
  reload: 'Recargar',
  loading: 'Cargando…',
  loadFailed: 'No se pudieron leer los archivos de memoria.',
  save: 'Guardar',
  saving: 'Guardando…',
  saveFailed: 'No se pudo guardar el archivo; tus cambios se conservan.',
  readOnly: 'Este archivo es de solo lectura.',
  unavailable: 'Este archivo no está disponible.',
} satisfies Record<InstructionsLocaleKey, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  nav: 'Mémoire',
  description: "Modifiez les fichiers de mémoire qu'EvenDeeper lit au début de chaque session.",
  user: 'Mémoire utilisateur',
  userHint: "S'appliquent à tous les projets de cet ordinateur.",
  project: 'Mémoire du projet',
  projectHint: 'Partagées avec le projet ; validez-les avec le code.',
  local: 'Mémoire du projet (locale)',
  localHint: 'Uniquement pour vous dans ce projet ; gardez-la hors du contrôle de version.',
  noProject: 'Ouvrez une session pour modifier les fichiers de mémoire de son projet.',
  missing: "Ce fichier n'existe pas encore ; l'enregistrement le crée.",
  unsaved: 'Modifications non enregistrées',
  conflict: "Ce fichier a changé sur le disque après son chargement, il n'a donc pas été enregistré. Rechargez pour obtenir la version actuelle ; vos modifications ici seront remplacées.",
  reload: 'Recharger',
  loading: 'Chargement…',
  loadFailed: 'Impossible de lire les fichiers de mémoire.',
  save: 'Enregistrer',
  saving: 'Enregistrement…',
  saveFailed: "Le fichier n'a pas pu être enregistré ; vos modifications sont conservées.",
  readOnly: 'Ce fichier est en lecture seule.',
  unavailable: "Ce fichier n'est pas disponible.",
} satisfies Record<InstructionsLocaleKey, string>

/** German dictionary, checked against the English keys. */
export const de = {
  nav: 'Gedächtnis',
  description: 'Bearbeiten Sie die Gedächtnisdateien, die EvenDeeper zu Beginn jeder Sitzung liest.',
  user: 'Benutzergedächtnis',
  userHint: 'Gelten für alle Projekte auf diesem Computer.',
  project: 'Projektgedächtnis',
  projectHint: 'Werden mit dem Projekt geteilt; zusammen mit dem Code committen.',
  local: 'Projektgedächtnis (lokal)',
  localHint: 'Nur für Sie in diesem Projekt; nicht in die Versionsverwaltung aufnehmen.',
  noProject: 'Öffnen Sie eine Sitzung, um die Gedächtnisdateien ihres Projekts zu bearbeiten.',
  missing: 'Diese Datei existiert noch nicht; beim Speichern wird sie angelegt.',
  unsaved: 'Ungespeicherte Änderungen',
  conflict: 'Diese Datei wurde nach dem Laden auf dem Datenträger geändert und deshalb nicht gespeichert. Laden Sie neu, um die aktuelle Version zu erhalten; Ihre Änderungen hier werden ersetzt.',
  reload: 'Neu laden',
  loading: 'Wird geladen…',
  loadFailed: 'Die Gedächtnisdateien konnten nicht gelesen werden.',
  save: 'Speichern',
  saving: 'Wird gespeichert…',
  saveFailed: 'Die Datei konnte nicht gespeichert werden; Ihre Änderungen bleiben erhalten.',
  readOnly: 'Diese Datei ist schreibgeschützt.',
  unavailable: 'Diese Datei ist nicht verfügbar.',
} satisfies Record<InstructionsLocaleKey, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  nav: 'Память',
  description: 'Редактируйте файлы памяти, которые EvenDeeper читает в начале каждого сеанса.',
  user: 'Память пользователя',
  userHint: 'Применяются ко всем проектам на этом компьютере.',
  project: 'Память проекта',
  projectHint: 'Общие для проекта; фиксируйте их вместе с кодом.',
  local: 'Память проекта (локальная)',
  localHint: 'Только для вас в этом проекте; не добавляйте в систему контроля версий.',
  noProject: 'Откройте сеанс, чтобы редактировать файлы памяти его проекта.',
  missing: 'Этот файл ещё не существует; при сохранении он будет создан.',
  unsaved: 'Несохранённые изменения',
  conflict: 'Файл изменился на диске после загрузки, поэтому он не был сохранён. Перезагрузите, чтобы получить текущую версию; ваши правки здесь будут заменены.',
  reload: 'Перезагрузить',
  loading: 'Загрузка…',
  loadFailed: 'Не удалось прочитать файлы памяти.',
  save: 'Сохранить',
  saving: 'Сохранение…',
  saveFailed: 'Не удалось сохранить файл; ваши правки сохранены в редакторе.',
  readOnly: 'Этот файл доступен только для чтения.',
  unavailable: 'Этот файл недоступен.',
} satisfies Record<InstructionsLocaleKey, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  nav: 'Memória',
  description: 'Edite os arquivos de memória que o EvenDeeper lê no início de cada sessão.',
  user: 'Memória do usuário',
  userHint: 'Aplicam-se a todos os projetos neste computador.',
  project: 'Memória do projeto',
  projectHint: 'Compartilhadas com o projeto; faça commit junto com o código.',
  local: 'Memória do projeto (local)',
  localHint: 'Apenas para você neste projeto; mantenha fora do controle de versão.',
  noProject: 'Abra uma sessão para editar os arquivos de memória do projeto dela.',
  missing: 'Este arquivo ainda não existe; salvar o cria.',
  unsaved: 'Alterações não salvas',
  conflict: 'Este arquivo mudou no disco depois de ser carregado, então não foi salvo. Recarregue para obter a versão atual; suas edições aqui serão substituídas.',
  reload: 'Recarregar',
  loading: 'Carregando…',
  loadFailed: 'Não foi possível ler os arquivos de memória.',
  save: 'Salvar',
  saving: 'Salvando…',
  saveFailed: 'Não foi possível salvar o arquivo; suas edições foram mantidas.',
  readOnly: 'Este arquivo é somente leitura.',
  unavailable: 'Este arquivo não está disponível.',
} satisfies Record<InstructionsLocaleKey, string>
