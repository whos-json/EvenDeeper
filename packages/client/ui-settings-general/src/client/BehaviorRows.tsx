import { useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Behavior } from './behavior.ts'
import css from './DeveloperToolsRow.module.css'

/** Observable device preferences, the switches one registration shows, and their writer. */
export interface BehaviorFace {
  hooks: { behavior: ObservableSnapshot<Behavior> }
  fields: readonly (keyof Behavior)[]
  changeBehavior(field: keyof Behavior, value: boolean): void
}

/**
 * Render local preferences in General settings.
 * @param props - Settings reader, writer and localized copy.
 * @returns Switches and an alert when a change cannot be saved.
 */
export function BehaviorRows({ useBehavior, fields, changeBehavior, t }:
  PropsRuntime<'settings.general.group.display.item'> & PropsLocale<'settings'> & InjectFace<BehaviorFace>) {
  const values = useBehavior(value => value)
  const [failed, setFailed] = useState(false)
  return <div>
    {fields.map(field =>
      <div key={field} className={css.row}>
        <div>
          <div className={css.title}>{t(`behavior.${field}`)}</div>
          <div className={css.description}>{t(`behavior.${field}.hint`)}</div>
        </div>
        <Switch label={t(`behavior.${field}`)} checked={values[field]} onChange={next => {
          try { changeBehavior(field, next); setFailed(false) } catch { setFailed(true) }
        }} />
      </div>)}
    {failed && <div role="alert">{t('developerTools.error')}</div>}
  </div>
}
