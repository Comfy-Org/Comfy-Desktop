// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  setCookie: vi.fn(async (_cookie: Record<string, unknown>) => undefined),
  getCookies: vi.fn(
    async (
      _filter: Record<string, unknown>
    ): Promise<Array<{ value: string; expirationDate?: number }>> => []
  ),
  removeCookie: vi.fn(async (_url: string, _name: string) => undefined),
  fromPartition: vi.fn()
}))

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

import {
  pickDeploymentForLaunch,
  presetCloudDeploymentPick,
  restoreCloudDeploymentPick,
  savedCloudDeploymentPick
} from './deploymentPick'
import type { InstallationRecord } from '../installations'

const CLOUD = {
  id: 'cloud-1',
  name: 'Comfy Cloud',
  sourceId: 'cloud'
} as unknown as InstallationRecord

beforeEach(() => {
  vi.clearAllMocks()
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
    mocks.getCookies.mockResolvedValueOnce([{ value: 'w-1|d-old', expirationDate: 1900000000 }])
    let wanted = true
    mocks.setCookie.mockImplementationOnce(async () => {
      wanted = false
      return undefined
    })

    expect(await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-new', () => wanted)).toBe(
      'abandoned'
    )

    expect(mocks.setCookie).toHaveBeenLastCalledWith(
      expect.objectContaining({ value: 'w-1|d-old', expirationDate: 1900000000 })
    )
  })

  it('does not pick when the earlier pick cannot be read', async () => {
    mocks.getCookies.mockRejectedValueOnce(new Error('session gone'))

    expect(await pickDeploymentForLaunch(CLOUD, PAGE, 'w-1', 'd-new', () => true)).toBe(
      'unreadable'
    )

    expect(mocks.setCookie).not.toHaveBeenCalled()
  })
})
