// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ANDROID_SHARED_FOLDER, androidStorageBridge, pickAndroidFolder } from '../../lib/androidStorage'

function bridge(overrides: Partial<Parameters<typeof pickAndroidFolder>[0]> = {}) {
  return {
    hasAllFilesAccess: vi.fn(() => true),
    requestAllFilesAccess: vi.fn(),
    ensureFolder: vi.fn(() => true),
    ...overrides,
  }
}

describe('androidStorage', () => {
  const confirm = vi.fn(() => true)
  const prompt = vi.fn<(message: string, value?: string) => string | null>(() => ANDROID_SHARED_FOLDER)

  beforeEach(() => {
    vi.stubGlobal('window', { confirm, prompt })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    confirm.mockClear()
    prompt.mockClear()
  })

  it('has no bridge outside the Android build', () => {
    expect(androidStorageBridge()).toBeNull()
  })

  it('finds the bridge the activity injects', () => {
    const injected = bridge()
    vi.stubGlobal('window', { KandoAndroid: injected })
    expect(androidStorageBridge()).toBe(injected)
  })

  it('opens the system page instead of asking for a path while "All files access" is off', () => {
    const b = bridge({ hasAllFilesAccess: vi.fn(() => false) })
    expect(pickAndroidFolder(b)).toBeNull()
    expect(b.requestAllFilesAccess).toHaveBeenCalledOnce()
    expect(prompt).not.toHaveBeenCalled()
  })

  it('does not open it when the user declines', () => {
    confirm.mockReturnValueOnce(false)
    const b = bridge({ hasAllFilesAccess: vi.fn(() => false) })
    expect(pickAndroidFolder(b)).toBeNull()
    expect(b.requestAllFilesAccess).not.toHaveBeenCalled()
  })

  it('suggests the shared folder, creates it and returns the typed path without a trailing slash', () => {
    prompt.mockReturnValueOnce('/storage/emulated/0/Kan-do-spike/ ')
    const b = bridge()
    expect(pickAndroidFolder(b)).toBe('/storage/emulated/0/Kan-do-spike')
    expect(prompt.mock.calls[0]?.[1]).toBe(ANDROID_SHARED_FOLDER)
    expect(b.ensureFolder).toHaveBeenCalledWith('/storage/emulated/0/Kan-do-spike')
  })

  it('keeps a shared-storage folder that is already in use as the suggestion', () => {
    pickAndroidFolder(bridge(), '/storage/emulated/0/Other')
    expect(prompt.mock.calls[0]?.[1]).toBe('/storage/emulated/0/Other')
  })

  it('takes the suggestion for an empty answer', () => {
    prompt.mockReturnValueOnce('')
    const b = bridge()
    expect(pickAndroidFolder(b)).toBe(ANDROID_SHARED_FOLDER)
    expect(b.ensureFolder).toHaveBeenCalledWith(ANDROID_SHARED_FOLDER)
  })

  it('returns null when cancelled, relative or when the folder cannot be created', () => {
    prompt.mockReturnValueOnce(null)
    expect(pickAndroidFolder(bridge())).toBeNull()
    prompt.mockReturnValueOnce('Kan-do')
    expect(pickAndroidFolder(bridge())).toBeNull()
    expect(pickAndroidFolder(bridge({ ensureFolder: vi.fn(() => false) }))).toBeNull()
  })
})
