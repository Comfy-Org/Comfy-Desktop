// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const jar = new Map<string, { value: string; expirationDate?: number }>()
  const records = new Map<string, Record<string, unknown>>()
  return {
    jar,
    records,
    onRecordWrite: null as null | (() => void),
    setCookie: vi.fn(async (cookie: Record<string, unknown>) => {
      jar.set(cookie['name'] as string, {
        value: cookie['value'] as string,
        expirationDate: cookie['expirationDate'] as number
      })
    }),
    getCookies: vi.fn(
      async (
        filter: Record<string, unknown>
      ): Promise<Array<{ value: string; expirationDate?: number }>> => {
        const cookie = jar.get(filter['name'] as string)
        return cookie ? [cookie] : []
      }
    ),
    removeCookie: vi.fn(async (_url: string, name: string) => {
      jar.delete(name)
    }),
    fromPartition: vi.fn()
  }
})

vi.mock('electron', () => ({
  session: {
    fromPartition: (partition: string) => {
      mocks.fromPartition(partition)
      return {
        cookies: { set: mocks.setCookie, get: mocks.getCookies, remove: mocks.removeCookie }
      }
    }
  }
}))

vi.mock('../installations', () => ({
  get: async (id: string) => mocks.records.get(id) ?? null,
  update: async (id: string, data: Record<string, unknown>) => {
    mocks.onRecordWrite?.()
    const existing = mocks.records.get(id)
    if (!existing) return null
    const updated = { ...existing, ...data }
    mocks.records.set(id, updated)
    return updated
  }
}))

import {
  pickDeploymentForLaunch,
  presetCloudDeploymentPick,
  reapplyDesktopDeploymentPicks,
  restoreCloudDeploymentPick,
  savedCloudDeploymentPick,
  undoDesktopDeploymentPicks
} from './deploymentPick'
import type { InstallationRecord } from '../installations'

const CLOUD = {
  id: 'cloud-1',
  name: 'Comfy Cloud',
  sourceId: 'cloud'
} as unknown as InstallationRecord

beforeEach(() => {
  vi.clearAllMocks()
  mocks.jar.clear()
  mocks.records.clear()
  mocks.onRecordWrite = null
  mocks.records.set(CLOUD.id, { ...CLOUD })
})

describe('picking a deployment for the Comfy Cloud page', () => {
  it('sets the workspace pick cookie in the Cloud window session', async () => {
    expect(
      await presetCloudDeploymentPick(CLOUD, 'https://cloud.comfy.org/?workspace=w-1', 'w-1', 'd-2')
    ).toBe(true)

    expect(mocks.fromPartition).toHaveBeenCalledWith('persist:shared')
    expect(mocks.setCookie).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        url: 'https://cloud.comfy.org',
        name: 'comfy_deployment_w-1',
        value: 'w-1|d-2',
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'strict'
      })
    )
  })

  it('keeps the deployment pick in the pinned preview session for a retry', async () => {
    const preview = 'https://pr-42.testenvs.comfy.org'
    vi.stubGlobal('__STAGING_CLOUD_PREVIEW_ORIGIN__', preview)
    vi.resetModules()
    try {
      const { pickDeploymentForLaunch, savedCloudDeploymentPick, presetCloudDeploymentPick } =
        await import('./deploymentPick')
      await pickDeploymentForLaunch(CLOUD, preview + '/?workspace=w-1', 'w-1', 'd-2', () => true)

      expect(await savedCloudDeploymentPick(CLOUD, preview, 'w-1')).toMatchObject({
        value: 'w-1|d-2'
      })
      expect(mocks.setCookie).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ url: preview, secure: true, httpOnly: true })
      )
      expect(
        await presetCloudDeploymentPick(CLOUD, 'https://pr-43.testenvs.comfy.org', 'w-1', 'd-2')
      ).toBe(false)
    } finally {
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })

  it('leaves the pick alone for ids that are not plain', async () => {
    expect(await presetCloudDeploymentPick(CLOUD, 'https://cloud.comfy.org/', 'w-1', 'd;2')).toBe(
      false
    )
    expect(await presetCloudDeploymentPick(CLOUD, 'https://cloud.comfy.org/', 'w|1', 'd-2')).toBe(
      false
    )
    expect(mocks.setCookie).not.toHaveBeenCalled()
  })

  it('leaves the pick alone for a page that is not https', async () => {
    expect(await presetCloudDeploymentPick(CLOUD, 'http://127.0.0.1:8188/', 'w-1', 'd-2')).toBe(
      false
    )
    expect(mocks.setCookie).not.toHaveBeenCalled()
  })

  it('leaves the pick alone on an https page that is not Comfy Cloud', async () => {
    expect(await presetCloudDeploymentPick(CLOUD, 'https://comfy.example.com/', 'w-1', 'd-2')).toBe(
      false
    )
    expect(mocks.setCookie).not.toHaveBeenCalled()
  })

  it('says no when the session refuses the cookie', async () => {
    mocks.setCookie.mockRejectedValueOnce(new Error('refused'))
    expect(await presetCloudDeploymentPick(CLOUD, 'https://cloud.comfy.org/', 'w-1', 'd-2')).toBe(
      false
    )
  })
})

describe('putting back the pick when the person stays on their work', () => {
  const PAGE = 'https://cloud.comfy.org/?workspace=w-1'

  it('reads the pick the workspace had before', async () => {
    mocks.getCookies.mockResolvedValueOnce([{ value: 'w-1|d-old', expirationDate: 1900000000 }])

    expect(await savedCloudDeploymentPick(CLOUD, PAGE, 'w-1')).toEqual({
      value: 'w-1|d-old',
      expirationDate: 1900000000
    })
    expect(mocks.getCookies).toHaveBeenCalledWith({
      url: 'https://cloud.comfy.org',
      name: 'comfy_deployment_w-1'
    })
  })

  it('restores the earlier pick', async () => {
    await restoreCloudDeploymentPick(CLOUD, PAGE, 'w-1', {
      value: 'w-1|d-old',
      expirationDate: 1900000000
    })

    expect(mocks.setCookie).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        name: 'comfy_deployment_w-1',
        value: 'w-1|d-old',
        expirationDate: 1900000000
      })
    )
    expect(mocks.removeCookie).not.toHaveBeenCalled()
  })

  it('restores an explicit Comfy Cloud pick exactly as it was', async () => {
    mocks.getCookies.mockResolvedValueOnce([{ value: 'w-1|' }])
    const saved = await savedCloudDeploymentPick(CLOUD, PAGE, 'w-1')

    await restoreCloudDeploymentPick(CLOUD, PAGE, 'w-1', saved)

    expect(saved).toEqual({ value: 'w-1|' })
    expect(mocks.setCookie).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'comfy_deployment_w-1', value: 'w-1|' })
    )
    expect(mocks.removeCookie).not.toHaveBeenCalled()
  })

  it('removes the pick when the workspace had none', async () => {
    await restoreCloudDeploymentPick(CLOUD, PAGE, 'w-1', null)

    expect(mocks.removeCookie).toHaveBeenCalledExactlyOnceWith(
      'https://cloud.comfy.org',
      'comfy_deployment_w-1'
    )
    expect(mocks.setCookie).not.toHaveBeenCalled()
  })

  it('reports an unreadable pick, and then leaves the cookie alone', async () => {
    mocks.getCookies.mockRejectedValueOnce(new Error('session gone'))

    const earlier = await savedCloudDeploymentPick(CLOUD, PAGE, 'w-1')
    await restoreCloudDeploymentPick(CLOUD, PAGE, 'w-1', earlier)

    expect(earlier).toBe('unreadable')
    expect(mocks.setCookie).not.toHaveBeenCalled()
    expect(mocks.removeCookie).not.toHaveBeenCalled()
  })
})

describe('picking a deployment for a Cloud launch', () => {
  const PAGE = 'https://cloud.comfy.org/?workspace=w-1'

  it('keeps the new pick while the launch still wants it', async () => {
    expect(await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-new', () => true)).toBe('picked')

    expect(mocks.setCookie).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ value: 'w-1|d-new' })
    )
  })

  it('puts the earlier pick back when the launch moved on during the write', async () => {
    mocks.jar.set('comfy_deployment_w-1', { value: 'w-1|d-old', expirationDate: 1900000000 })
    let wanted = true
    mocks.setCookie.mockImplementationOnce(async (cookie) => {
      mocks.jar.set(cookie['name'] as string, { value: cookie['value'] as string })
      wanted = false
    })

    expect(await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-new', () => wanted)).toBe(
      'abandoned'
    )

    expect(mocks.setCookie).toHaveBeenLastCalledWith(
      expect.objectContaining({ value: 'w-1|d-old', expirationDate: 1900000000 })
    )
  })

  it('keeps a Cloud pick made during the write when the launch moved on', async () => {
    mocks.jar.set('comfy_deployment_w-1', { value: 'w-1|d-old', expirationDate: 1900000000 })
    let wanted = true
    mocks.setCookie.mockImplementationOnce(async (cookie) => {
      mocks.jar.set(cookie['name'] as string, { value: cookie['value'] as string })
      mocks.jar.set('comfy_deployment_w-1', { value: 'w-1|d-mine' })
      wanted = false
    })

    expect(await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-new', () => wanted)).toBe(
      'abandoned'
    )

    expect(mocks.jar.get('comfy_deployment_w-1')?.value).toBe('w-1|d-mine')
    expect(mocks.setCookie).toHaveBeenCalledOnce()
  })

  it('does not pick when the earlier pick cannot be read', async () => {
    mocks.getCookies.mockRejectedValueOnce(new Error('session gone'))

    expect(await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-new', () => true)).toBe(
      'unreadable'
    )

    expect(mocks.setCookie).not.toHaveBeenCalled()
  })
})

describe('undoing the build pick Desktop made when plain Comfy Cloud opens', () => {
  const PAGE = 'https://cloud.comfy.org/?workspace=w-1'
  const PICK = 'comfy_deployment_w-1'

  function desktopPicks(): unknown {
    return mocks.records.get(CLOUD.id)?.['desktopDeploymentPicks']
  }

  it('puts back the pick the workspace had before Desktop opened a build', async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)

    expect(Object.keys(await undoDesktopDeploymentPicks(CLOUD))).toEqual(['w-1'])

    expect(mocks.jar.get(PICK)).toEqual({ value: 'w-1|d-old', expirationDate: 1900000000 })
    expect(desktopPicks()).toBeUndefined()
  })

  it('removes the pick when the workspace followed its default before the build opened', async () => {
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)

    expect(Object.keys(await undoDesktopDeploymentPicks(CLOUD))).toEqual(['w-1'])

    expect(mocks.removeCookie).toHaveBeenCalledExactlyOnceWith('https://cloud.comfy.org', PICK)
    expect(mocks.jar.has(PICK)).toBe(false)
  })

  it('puts back an explicit Comfy Cloud pick', async () => {
    mocks.jar.set(PICK, { value: 'w-1|', expirationDate: 1900000000 })
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)

    await undoDesktopDeploymentPicks(CLOUD)

    expect(mocks.jar.get(PICK)?.value).toBe('w-1|')
  })

  it("keeps a pick the person made in Cloud's own build switcher afterwards", async () => {
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)
    mocks.jar.set(PICK, { value: 'w-1|d-mine', expirationDate: 1900000000 })
    mocks.setCookie.mockClear()

    expect(await undoDesktopDeploymentPicks(CLOUD)).toEqual({})

    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-mine')
    expect(mocks.setCookie).not.toHaveBeenCalled()
    expect(mocks.removeCookie).not.toHaveBeenCalled()
    expect(desktopPicks()).toBeUndefined()
  })

  it('undoes a pick Desktop made before it restarted', async () => {
    mocks.records.set(CLOUD.id, {
      ...CLOUD,
      desktopDeploymentPicks: {
        'w-1': { origin: 'https://cloud.comfy.org', value: 'w-1|d-build', earlier: null }
      }
    })
    mocks.jar.set(PICK, { value: 'w-1|d-build', expirationDate: 1900000000 })

    expect(Object.keys(await undoDesktopDeploymentPicks(CLOUD))).toEqual(['w-1'])

    expect(mocks.jar.has(PICK)).toBe(false)
  })

  it('goes back to the pick from before the first build when Desktop opened a second one', async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-first', () => true)
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-second', () => true)

    await undoDesktopDeploymentPicks(CLOUD)

    expect(mocks.jar.get(PICK)).toEqual({ value: 'w-1|d-old', expirationDate: 1900000000 })
  })

  it('undoes the picks Desktop made in each workspace', async () => {
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)
    await pickDeploymentForLaunch(
      CLOUD,
      'https://cloud.comfy.org/?workspace=w-2',
      'w-2',
      'd-other',
      () => true
    )

    expect(Object.keys(await undoDesktopDeploymentPicks(CLOUD))).toEqual(['w-1', 'w-2'])

    expect(mocks.jar.size).toBe(0)
  })

  it('keeps the record for a later open when the pick cannot be read', async () => {
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)
    mocks.getCookies.mockRejectedValueOnce(new Error('session gone'))

    expect(await undoDesktopDeploymentPicks(CLOUD)).toEqual({})

    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-build')
    expect(desktopPicks()).toEqual({
      'w-1': { origin: 'https://cloud.comfy.org', value: 'w-1|d-build', earlier: null }
    })
  })

  it('remembers nothing when the launch moved on and the earlier pick went back', async () => {
    let wanted = true
    mocks.setCookie.mockImplementationOnce(async () => {
      wanted = false
    })

    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => wanted)

    expect(desktopPicks()).toBeUndefined()
  })

  it('rolls back pick and record when the launch is cancelled while recording', async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    let wanted = true
    mocks.onRecordWrite = () => {
      wanted = false
    }

    expect(await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => wanted)).toBe(
      'abandoned'
    )

    expect(mocks.jar.get(PICK)).toEqual({ value: 'w-1|d-old', expirationDate: 1900000000 })
    expect(desktopPicks()).toBeUndefined()
  })

  it("keeps the earlier build's record when cancelled while recording the next", async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-first', () => true)
    const firstRecord = desktopPicks()
    let wanted = true
    mocks.onRecordWrite = () => {
      wanted = false
    }

    expect(await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-second', () => wanted)).toBe(
      'abandoned'
    )

    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-first')
    expect(desktopPicks()).toEqual(firstRecord)
    await undoDesktopDeploymentPicks(CLOUD)
    expect(mocks.jar.get(PICK)).toEqual({ value: 'w-1|d-old', expirationDate: 1900000000 })
  })

  it('keeps a pick made in Cloud while recording when the launch is cancelled', async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    let wanted = true
    mocks.onRecordWrite = () => {
      mocks.jar.set(PICK, { value: 'w-1|d-mine', expirationDate: 1900000000 })
      wanted = false
    }

    expect(await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => wanted)).toBe(
      'abandoned'
    )

    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-mine')
    expect(desktopPicks()).toBeUndefined()
  })

  it("keeps a Cloud pick and the first build's record when cancelled recording the next", async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-first', () => true)
    const firstRecord = desktopPicks()
    let wanted = true
    mocks.onRecordWrite = () => {
      mocks.jar.set(PICK, { value: 'w-1|d-mine', expirationDate: 1900000000 })
      wanted = false
    }

    expect(await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-second', () => wanted)).toBe(
      'abandoned'
    )

    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-mine')
    expect(desktopPicks()).toEqual(firstRecord)
    mocks.onRecordWrite = null
    expect(await undoDesktopDeploymentPicks(CLOUD)).toEqual({})
    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-mine')
  })

  it('remembers nothing when the pick could not be written', async () => {
    mocks.setCookie.mockRejectedValueOnce(new Error('refused'))

    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)

    expect(desktopPicks()).toBeUndefined()
  })

  it('puts the build pick and its record back when the person stays on the build', async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)
    const record = desktopPicks()
    const undone = await undoDesktopDeploymentPicks(CLOUD)

    await reapplyDesktopDeploymentPicks(CLOUD, undone)

    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-build')
    expect(desktopPicks()).toEqual(record)
    expect(Object.keys(await undoDesktopDeploymentPicks(CLOUD))).toEqual(['w-1'])
    expect(mocks.jar.get(PICK)).toEqual({ value: 'w-1|d-old', expirationDate: 1900000000 })
  })

  it('keeps the record when the earlier pick cannot be written back', async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)
    mocks.setCookie.mockRejectedValueOnce(new Error('cookie store busy'))

    expect(await undoDesktopDeploymentPicks(CLOUD)).toEqual({})

    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-build')
    expect(Object.keys(desktopPicks() as object)).toEqual(['w-1'])
    expect(Object.keys(await undoDesktopDeploymentPicks(CLOUD))).toEqual(['w-1'])
    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-old')
  })

  it('reports the undo when the record cannot be saved afterwards', async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)
    mocks.onRecordWrite = () => {
      throw new Error('disk full')
    }

    expect(Object.keys(await undoDesktopDeploymentPicks(CLOUD))).toEqual(['w-1'])

    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-old')
  })

  it('leaves the earlier pick when the build record cannot be saved on Stay', async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)
    const undone = await undoDesktopDeploymentPicks(CLOUD)
    mocks.onRecordWrite = () => {
      throw new Error('disk full')
    }
    mocks.setCookie.mockClear()

    await reapplyDesktopDeploymentPicks(CLOUD, undone)

    expect(mocks.setCookie).not.toHaveBeenCalled()
    expect(mocks.jar.get(PICK)).toEqual({ value: 'w-1|d-old', expirationDate: 1900000000 })
    expect(desktopPicks()).toBeUndefined()
  })

  it('puts the build pick back on Stay when the undo could not save the record', async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)
    const record = desktopPicks()
    mocks.onRecordWrite = () => {
      mocks.onRecordWrite = null
      throw new Error('disk full')
    }
    const undone = await undoDesktopDeploymentPicks(CLOUD)
    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-old')

    await reapplyDesktopDeploymentPicks(CLOUD, undone)

    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-build')
    expect(desktopPicks()).toEqual(record)
  })

  it('leaves a newer build record and the earlier pick alone on Stay', async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)
    mocks.onRecordWrite = () => {
      mocks.onRecordWrite = null
      throw new Error('disk full')
    }
    const undone = await undoDesktopDeploymentPicks(CLOUD)
    const newer = {
      'w-1': {
        origin: 'https://cloud.comfy.org',
        value: 'w-1|d-newer',
        earlier: { value: 'w-1|d-old', expirationDate: 1900000000 }
      }
    }
    mocks.records.set(CLOUD.id, { ...CLOUD, desktopDeploymentPicks: newer })
    mocks.setCookie.mockClear()

    await reapplyDesktopDeploymentPicks(CLOUD, undone)

    expect(mocks.setCookie).not.toHaveBeenCalled()
    expect(mocks.jar.get(PICK)).toEqual({ value: 'w-1|d-old', expirationDate: 1900000000 })
    expect(desktopPicks()).toEqual(newer)
  })

  it('keeps a Cloud pick made while the build record is saved on Stay', async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)
    const undone = await undoDesktopDeploymentPicks(CLOUD)
    mocks.onRecordWrite = () => {
      mocks.onRecordWrite = null
      mocks.jar.set(PICK, { value: 'w-1|d-mine', expirationDate: 1900000000 })
    }

    await reapplyDesktopDeploymentPicks(CLOUD, undone)

    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-mine')
    expect(desktopPicks()).toBeUndefined()
  })

  it('keeps a Cloud pick made while the build record fails to save on Stay', async () => {
    mocks.jar.set(PICK, { value: 'w-1|d-old', expirationDate: 1900000000 })
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)
    const undone = await undoDesktopDeploymentPicks(CLOUD)
    mocks.onRecordWrite = () => {
      mocks.jar.set(PICK, { value: 'w-1|d-mine', expirationDate: 1900000000 })
      throw new Error('disk full')
    }

    await reapplyDesktopDeploymentPicks(CLOUD, undone)

    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-mine')
    expect(desktopPicks()).toBeUndefined()
  })

  it('leaves a pick made after the undo when the person stays on the build', async () => {
    await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-build', () => true)
    const undone = await undoDesktopDeploymentPicks(CLOUD)
    mocks.jar.set(PICK, { value: 'w-1|d-mine', expirationDate: 1900000000 })

    await reapplyDesktopDeploymentPicks(CLOUD, undone)

    expect(mocks.jar.get(PICK)?.value).toBe('w-1|d-mine')
    expect(desktopPicks()).toBeUndefined()
  })

  it('touches no cookie when Desktop picked nothing', async () => {
    expect(await undoDesktopDeploymentPicks(CLOUD)).toEqual({})

    expect(mocks.getCookies).not.toHaveBeenCalled()
  })

  it('ignores a damaged record', async () => {
    mocks.records.set(CLOUD.id, {
      ...CLOUD,
      desktopDeploymentPicks: { 'w-1': 'w-1|d-build', 'w|2': { value: 'w|2|d' } }
    })

    expect(await undoDesktopDeploymentPicks(CLOUD)).toEqual({})

    expect(mocks.getCookies).not.toHaveBeenCalled()
  })
})
