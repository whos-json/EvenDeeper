/** `approval` namespace dictionaries. */

/** Simplified Chinese dictionary and key-set source of truth. */
export const zh = {
  waiting: '等待授权',
  'detail.aria': '权限请求详情',
  escalation: 'EvenDeeper 想以更高权限运行 {toolName}',
  reject: '拒绝',
  allow: '允许',
  allowOnce: '允许一次',
  rememberChoice: '不再询问',
  rememberChoiceForApp: '对此应用不再询问',
  'edit.title': '允许 EvenDeeper 进行此文件修改？',
  'allowSession.edits': '本会话允许所有修改',
  'allowSession.tool': '本会话允许 {toolName}',
  'feedback.placeholder': '或告诉 EvenDeeper 该怎么做',
  'rejectWithFeedback': '拒绝并发送',
  'feedback.aria': '随拒绝发送的反馈',
} satisfies Record<string, string>

/** Approval dictionary key union. */
export type ApprovalKey = keyof typeof zh

/** English dictionary, checked against the Chinese key set. */
export const en = {
  waiting: 'Waiting for permission',
  'detail.aria': 'Permission request details',
  escalation: 'EvenDeeper wants to run {toolName} with elevated permissions',
  reject: 'Deny',
  allow: 'Allow',
  allowOnce: 'Allow once',
  rememberChoice: "Don't ask again",
  rememberChoiceForApp: "Don't ask again for this app",
  'edit.title': 'Allow EvenDeeper to make this file change?',
  'allowSession.edits': 'Allow all edits this session',
  'allowSession.tool': 'Allow {toolName} for this session',
  'feedback.placeholder': 'Or tell EvenDeeper what to do instead',
  'rejectWithFeedback': 'Deny and send',
  'feedback.aria': 'Feedback sent with the denial',
} satisfies Record<ApprovalKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'waiting': '許可待ち',
  'detail.aria': '権限リクエストの詳細',
  'escalation': 'EvenDeeper が {toolName} を昇格された権限で実行しようとしています',
  'reject': '拒否',
  'allow': '許可',
  'allowOnce': '1 回だけ許可',
  'rememberChoice': '今後は確認しない',
  'rememberChoiceForApp': 'このアプリでは今後確認しない',
  'edit.title': 'EvenDeeper にこのファイル変更を許可しますか？',
  'allowSession.edits': 'このセッション中はすべての編集を許可',
  'allowSession.tool': 'このセッション中は {toolName} を許可',
  'feedback.placeholder': 'または代わりに何をすべきか EvenDeeper に伝える',
  'rejectWithFeedback': '拒否して送信',
  'feedback.aria': '拒否とともに送るフィードバック',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  waiting: 'Esperando permiso',
  'detail.aria': 'Detalles de la solicitud de permiso',
  escalation: 'EvenDeeper quiere ejecutar {toolName} con permisos elevados',
  reject: 'Denegar',
  allow: 'Permitir',
  allowOnce: 'Permitir una vez',
  rememberChoice: 'No volver a preguntar',
  rememberChoiceForApp: 'No volver a preguntar para esta aplicación',
  'edit.title': '¿Permitir que EvenDeeper haga este cambio de archivo?',
  'allowSession.edits': 'Permitir todas las ediciones en esta sesión',
  'allowSession.tool': 'Permitir {toolName} en esta sesión',
  'feedback.placeholder': 'O dile a EvenDeeper qué hacer en su lugar',
  'rejectWithFeedback': 'Rechazar y enviar',
  'feedback.aria': 'Comentario enviado con el rechazo',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  waiting: "En attente d'autorisation",
  'detail.aria': "Détails de la demande d'autorisation",
  escalation: 'EvenDeeper veut exécuter {toolName} avec des autorisations élevées',
  reject: 'Refuser',
  allow: 'Autoriser',
  allowOnce: 'Autoriser une fois',
  rememberChoice: 'Ne plus demander',
  rememberChoiceForApp: 'Ne plus demander pour cette application',
  'edit.title': 'Autoriser EvenDeeper à effectuer cette modification de fichier ?',
  'allowSession.edits': 'Autoriser toutes les modifications pendant cette session',
  'allowSession.tool': 'Autoriser {toolName} pendant cette session',
  'feedback.placeholder': 'Ou indiquez à EvenDeeper quoi faire à la place',
  'rejectWithFeedback': 'Refuser et envoyer',
  'feedback.aria': 'Commentaire envoyé avec le refus',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  waiting: 'Warten auf Berechtigung',
  'detail.aria': 'Details der Berechtigungsanfrage',
  escalation: 'EvenDeeper möchte {toolName} mit erweiterten Berechtigungen ausführen',
  reject: 'Ablehnen',
  allow: 'Erlauben',
  allowOnce: 'Einmal zulassen',
  rememberChoice: 'Nicht erneut fragen',
  rememberChoiceForApp: 'Für diese App nicht erneut fragen',
  'edit.title': 'EvenDeeper diese Dateiänderung erlauben?',
  'allowSession.edits': 'Alle Änderungen in dieser Sitzung erlauben',
  'allowSession.tool': '{toolName} in dieser Sitzung erlauben',
  'feedback.placeholder': 'Oder sag EvenDeeper, was es stattdessen tun soll',
  'rejectWithFeedback': 'Ablehnen und senden',
  'feedback.aria': 'Mit der Ablehnung gesendetes Feedback',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  waiting: 'Ожидание разрешения',
  'detail.aria': 'Сведения о запросе разрешения',
  escalation: 'EvenDeeper хочет запустить {toolName} с повышенными правами',
  reject: 'Запретить',
  allow: 'Разрешить',
  allowOnce: 'Разрешить один раз',
  rememberChoice: 'Больше не спрашивать',
  rememberChoiceForApp: 'Больше не спрашивать для этого приложения',
  'edit.title': 'Разрешить EvenDeeper внести это изменение в файл?',
  'allowSession.edits': 'Разрешить все правки в этом сеансе',
  'allowSession.tool': 'Разрешить {toolName} в этом сеансе',
  'feedback.placeholder': 'Или скажите EvenDeeper, что сделать вместо этого',
  'rejectWithFeedback': 'Отклонить и отправить',
  'feedback.aria': 'Отзыв, отправляемый с отказом',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  waiting: 'Aguardando permissão',
  'detail.aria': 'Detalhes da solicitação de permissão',
  escalation: 'O EvenDeeper quer executar {toolName} com permissões elevadas',
  reject: 'Negar',
  allow: 'Permitir',
  allowOnce: 'Permitir uma vez',
  rememberChoice: 'Não perguntar novamente',
  rememberChoiceForApp: 'Não perguntar novamente para este aplicativo',
  'edit.title': 'Permitir que o EvenDeeper faça esta alteração de arquivo?',
  'allowSession.edits': 'Permitir todas as edições nesta sessão',
  'allowSession.tool': 'Permitir {toolName} nesta sessão',
  'feedback.placeholder': 'Ou diga ao EvenDeeper o que fazer em vez disso',
  'rejectWithFeedback': 'Negar e enviar',
  'feedback.aria': 'Comentário enviado com a negação',
} satisfies Record<keyof typeof en, string>
