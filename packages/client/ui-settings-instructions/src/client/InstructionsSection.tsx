/** The Instructions settings page: one editor per instruction file, each saved on its own. */

import { useCallback, useEffect, type ChangeEvent } from 'react'
import { Button, SettingsForm, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { InstructionFileKind } from '../types.ts'
import type { InstructionFileDraft, InstructionsFace } from './instructions-controller.ts'
import { formLabels, type InstructionsLocaleKey } from './locales.ts'
import css from './InstructionsSection.module.css'

/** Props the renderer binds for the Instructions page. */
export type InstructionsSectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'settings.instructions'>
  & InjectFace<InstructionsFace>

type Translate = (key: InstructionsLocaleKey) => string

const HINTS: Record<InstructionFileKind, InstructionsLocaleKey> = { user: 'userHint', project: 'projectHint', local: 'localHint' }

function Notice({ text, action, onAction }: { text: string; action: string; onAction: () => void }) {
  return (
    <div className={css.conflict} role="alert">
      <p>{text}</p>
      <Button variant="outline" size="sm" onClick={onAction}>{action}</Button>
    </div>
  )
}

interface FileFormProps {
  entry: InstructionFileDraft
  t: Translate
  edit: InstructionsFace['edit']
  save: InstructionsFace['save']
  discard: InstructionsFace['discard']
  reload: () => void
}

function FileForm({ entry, t, edit, save, discard, reload }: FileFormProps) {
  const { kind, absolutePath, exists } = entry.file
  const id = `settings-instructions-${kind}`
  const dirty = entry.draft !== entry.file.text
  const onChange = useCallback((event: ChangeEvent<HTMLTextAreaElement>): void => { edit(kind, event.target.value) }, [edit, kind])
  const onSave = useCallback((): void => { void save(kind) }, [save, kind])
  const state = { available: true, writable: true, dirty, invalid: false, saving: entry.saving, failed: entry.failed }
  return (
    <section className={css.file}>
      <div className={css.head}>
        <label htmlFor={id} className={css.label}>{t(kind)}</label>
        {dirty ? <Tag tone="quiet">{t('unsaved')}</Tag> : null}
      </div>
      <code className={css.path}>{absolutePath}</code>
      <p className={css.hint}>{t(HINTS[kind])}</p>
      {exists ? null : <p className={css.hint}>{t('missing')}</p>}
      <SettingsForm labels={formLabels(t)} state={state} onSave={onSave} onDiscard={discard}>
        <textarea id={id} className={css.editor} value={entry.draft} onChange={onChange} spellCheck={false} rows={10} />
        {entry.conflict ? <Notice text={t('conflict')} action={t('reload')} onAction={reload} /> : null}
      </SettingsForm>
    </section>
  )
}

/**
 * Render the instruction file editors, reading the files when the page opens.
 * @param props - locale copy, the page snapshot, and its actions.
 * @returns the page.
 */
export function InstructionsSection(props: InstructionsSectionProps) {
  const { t, load, edit, save, discard } = props
  const state = props.useInstructions(snapshot => snapshot)
  useEffect(() => { void load() }, [load])
  const reload = useCallback((): void => { void load() }, [load])
  return (
    <div className={css.page}>
      <p className={css.description}>{t('description')}</p>
      {state.status === 'loading' ? <p role="status">{t('loading')}</p> : null}
      {state.status === 'failed' ? <Notice text={t('loadFailed')} action={t('reload')} onAction={reload} /> : null}
      {state.files.map(entry => (
        <FileForm key={entry.file.kind} entry={entry} t={t} edit={edit} save={save} discard={discard} reload={reload} />
      ))}
      {state.status === 'ready' && state.files.length === 1 ? <p className={css.hint}>{t('noProject')}</p> : null}
    </div>
  )
}
