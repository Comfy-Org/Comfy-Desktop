// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { bootInLinkWorkspace } from './cloudLinkWorkspace'

function fakeStorage(
  entries: Record<string, string> = {}
): Storage & { entries: Map<string, string> } {
  const map = new Map(Object.entries(entries))
  return {
    entries: map,
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key)
    },
    setItem: (key: string, value: string) => {
      map.set(key, value)
    }
  }
}

const TAB_IN_COMFY = {
  'Comfy.Workspace.Current': JSON.stringify({ id: 'ws-comfy', name: 'Comfy' }),
  'Comfy.Workspace.Token': 'token',
  'Comfy.Workspace.ExpiresAt': '1',
  'Comfy.Workspace.OwnerUid': 'uid',
  'Comfy.Workflow.Other': 'kept'
}

describe('booting a Cloud deployment link in its workspace', () => {
  it('moves a tab from another workspace to the link workspace before the page boots', () => {
    const storage = fakeStorage(TAB_IN_COMFY)

    expect(
      bootInLinkWorkspace('https://cloud.comfy.org/?workspace=ws-personal&deployment=d1', storage)
    ).toBe(true)

    expect(Object.fromEntries(storage.entries)).toEqual({
      'Comfy.Workspace.SwitchTargetId': 'ws-personal',
      'Comfy.Workflow.Other': 'kept'
    })
  })

  it('keeps the tab workspace when the switch target cannot be written', () => {
    const storage = fakeStorage(TAB_IN_COMFY)
    storage.setItem = () => {
      throw new Error('QuotaExceededError')
    }

    expect(
      bootInLinkWorkspace('https://cloud.comfy.org/?workspace=ws-personal&deployment=d1', storage)
    ).toBe(false)
    expect(Object.fromEntries(storage.entries)).toEqual(TAB_IN_COMFY)
  })

  it('sends a fresh tab to the link workspace', () => {
    const storage = fakeStorage()

    expect(
      bootInLinkWorkspace('https://cloud.comfy.org/?workspace=ws-personal&deployment=d1', storage)
    ).toBe(true)

    expect(storage.getItem('Comfy.Workspace.SwitchTargetId')).toBe('ws-personal')
  })

  it('leaves a tab already in the link workspace alone', () => {
    const storage = fakeStorage(TAB_IN_COMFY)

    expect(
      bootInLinkWorkspace('https://cloud.comfy.org/?workspace=ws-comfy&deployment=d1', storage)
    ).toBe(false)

    expect(Object.fromEntries(storage.entries)).toEqual(TAB_IN_COMFY)
  })

  it('leaves the tab alone for a link without a deployment', () => {
    const storage = fakeStorage(TAB_IN_COMFY)

    expect(bootInLinkWorkspace('https://cloud.comfy.org/?workspace=ws-personal', storage)).toBe(
      false
    )

    expect(Object.fromEntries(storage.entries)).toEqual(TAB_IN_COMFY)
  })

  it('leaves pages that are not Comfy Cloud alone', () => {
    const storage = fakeStorage(TAB_IN_COMFY)

    expect(
      bootInLinkWorkspace('http://127.0.0.1:8188/?workspace=ws-personal&deployment=d1', storage)
    ).toBe(false)
    expect(
      bootInLinkWorkspace('https://example.com/?workspace=ws-personal&deployment=d1', storage)
    ).toBe(false)

    expect(Object.fromEntries(storage.entries)).toEqual(TAB_IN_COMFY)
  })
})
