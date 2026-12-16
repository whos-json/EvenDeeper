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
} satisfies Record<keyof typeof en, string>
