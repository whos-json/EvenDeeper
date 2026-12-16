import { describe, expect, it } from 'vitest'
import { windowsBashUnavailable } from '@deepseek-ai/dsh-tool-bash'

describe('windowsBashUnavailable', () => {
  it('withholds the tool on Windows only when the executor fell back to a bare `bash`', () => {
    expect(windowsBashUnavailable({ dialect: 'bash', executable: 'bash' }, 'win32')).toBe(true)
    expect(windowsBashUnavailable({ dialect: 'bash', executable: 'C:\\Program Files\\Git\\bin\\bash.exe' }, 'win32')).toBe(false)
    expect(windowsBashUnavailable({ dialect: 'bash', executable: 'bash' }, 'linux')).toBe(false)
    expect(windowsBashUnavailable({ dialect: 'bash', executable: 'bash' }, 'darwin')).toBe(false)
    expect(windowsBashUnavailable(undefined, 'win32')).toBe(false)
  })
})
