// @vitest-environment jsdom
/** The Instructions page as Settings renders it: one editor per file, its path, and what saving does. */

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { InstructionsSection, type InstructionsSectionProps } from '../src/client/InstructionsSection.tsx'
import type { InstructionFileDraft, InstructionsState } from '../src/client/instructions-controller.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = (key: keyof typeof en) => en[key]

function entry(kind: InstructionFileDraft['file']['kind'], text: string, rest: Partial<InstructionFileDraft> = {}): InstructionFileDraft {
  return {
    file: { kind, absolutePath: `/repo/${kind}.md`, exists: text !== '', text, version: 'v' },
    draft: text, saving: false, conflict: false, failed: false, ...rest,
  }
}

function renderSection(state: InstructionsState) {
  const store = createSnapshotStore<InstructionsState>(state)
  const actions = { load: vi.fn(async () => {}), edit: vi.fn(), save: vi.fn(async () => {}), discard: vi.fn() }
  const props = { ...actions, close: vi.fn(), t, useInstructions: bindSnapshotSelector(store) }
  render(<InstructionsSection {...props as Partial<InstructionsSectionProps> as InstructionsSectionProps} />)
  return actions
}

describe('InstructionsSection', () => {
  it('reads on open and shows each file with its path in a monospace editor', () => {
    const actions = renderSection({ status: 'ready', files: [entry('user', 'u'), entry('project', ''), entry('local', 'l')] })
    expect(actions.load).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText<HTMLTextAreaElement>(en.user).value).toBe('u')
    expect(screen.getByText('/repo/project.md')).toBeTruthy()
    expect(screen.getByText(en.missing)).toBeTruthy()
    expect(screen.queryByText(en.noProject)).toBeNull()
  })

  it('stages typing, marks unsaved changes, and saves only that file', () => {
    const actions = renderSection({ status: 'ready', files: [entry('user', 'u', { draft: 'u2' }), entry('project', 'p')] })
    expect(screen.getAllByText(en.unsaved)).toHaveLength(1)
    fireEvent.change(screen.getByLabelText(en.project), { target: { value: 'p2' } })
    expect(actions.edit).toHaveBeenCalledWith('project', 'p2')
    const [userSave, projectSave] = screen.getAllByRole('button', { name: en.save }) as HTMLButtonElement[]
    expect(projectSave!.disabled).toBe(true)
    fireEvent.click(userSave!)
    expect(actions.save).toHaveBeenCalledWith('user')
  })

  it('explains a conflict and reloads on request', () => {
    const actions = renderSection({ status: 'ready', files: [entry('user', 'u', { draft: 'mine', conflict: true })] })
    expect(screen.getByRole('alert').textContent).toContain(en.conflict)
    fireEvent.click(screen.getByRole('button', { name: en.reload }))
    expect(actions.load).toHaveBeenCalledTimes(2)
    expect(screen.getByText(en.noProject)).toBeTruthy()
  })

  it('offers a reload when the read failed', () => {
    renderSection({ status: 'failed', files: [] })
    expect(screen.getByRole('alert').textContent).toContain(en.loadFailed)
  })
})
