import { describe, expect, it, vi } from 'vitest'
import {
  comfyVersionLabel,
  creditsFromMicroUsd,
  loadCloudBuildContents,
  loadCloudBuildDetails,
  newerVersion,
  spendWindow,
  updateCloudBuild
} from './cloudBuildDetails'
import type { DeploymentDetail } from '../comfydeploy/client'
import { ComfyBuilderApiError } from '../comfybuilder/client'
import type { BaseImage } from '../comfybuilder/types'

function deployment(extra: Partial<DeploymentDetail> = {}): DeploymentDetail {
  return {
    id: 'd1',
    status: 'ready',
    releaseId: 'r2',
    createdAt: '',
    updatedAt: '',
    revision: 4,
    editor: true,
    computeConfig: {
      gpuClass: 'rtx6000',
      region: 'us-ks-2',
      min: 0,
      max: 3,
      keepWarmSeconds: 180,
      startupArgs: ['--highvram']
    },
    ...extra
  }
}

function builder() {
  return {
    getReleaseOwner: vi.fn(async (releaseId: string) =>
      releaseId === 'other'
        ? { buildId: 'b2', version: 9 }
        : { buildId: 'b1', version: Number(releaseId.slice(1)) }
    ),
    getBuildDefinition: vi.fn(
      async (): Promise<{ baseImage?: string; baseComfyVersion?: string }> => ({
        baseImage: 'cu128',
        baseComfyVersion: 'v0.3.76'
      })
    ),
    listBaseImages: vi.fn(async (): Promise<BaseImage[]> => [
      { id: 'cu128', cuda: '12.8', python: '3.12', torch: '2.8.0' }
    ]),
    listVersions: vi.fn(async () => [
      { id: 'r1', version: 1, status: 'ready', deployable: true },
      { id: 'r2', version: 2, status: 'ready', deployable: true },
      { id: 'r3', version: 3, status: 'ready', deployable: true },
      { id: 'r4', version: 4, status: 'building', deployable: false }
    ]),
    getReleaseContents: vi.fn(async () => ({
      comfyuiCommit: 'abc',
      models: [{ type: 'checkpoints', filename: 'model.safetensors' }],
      customNodes: [
        { name: 'comfyui-kjnodes', version: '1.1.0' },
        { name: 'git-pack', commit: '0123456789abcdef0123456789abcdef01234567' },
        { name: 'tag-pack', commit: 'release-2024' },
        { name: 'unpinned' }
      ]
    }))
  }
}

function deploy(detail = deployment()) {
  return {
    getDeployment: vi.fn(async () => detail),
    getComputeCatalog: vi.fn(async () => ({
      regions: [
        {
          region: 'us-ks-2',
          label: 'US (Kansas)',
          gpus: [{ gpuClass: 'rtx6000', label: 'RTX 6000 Ada' }]
        }
      ]
    })),
    deploymentChargedMicroUsd: vi.fn(async () => 5_876_777),
    moveDeployment: vi.fn(async () => {})
  }
}

describe('cloud build details', () => {
  it('reads seven whole UTC days ending tonight', () => {
    expect(spendWindow(new Date('2026-12-09T22:15:00Z'))).toEqual({
      startingOn: '2026-12-03T00:00:00.000Z',
      endingBefore: '2026-12-10T00:00:00.000Z'
    })
  })

  it('turns charged micro-dollars into credits', () => {
    expect(creditsFromMicroUsd(5_876_777)).toBe(1240)
    expect(creditsFromMicroUsd(0)).toBe(0)
  })

  it('shortens a full commit and keeps a tag', () => {
    expect(comfyVersionLabel('0123456789abcdef0123456789abcdef01234567')).toBe('0123456')
    expect(comfyVersionLabel('v0.3.76')).toBe('v0.3.76')
    expect(comfyVersionLabel(undefined)).toBeUndefined()
  })

  it('offers only the newest deployable version above the current one', () => {
    const versions = [
      { id: 'r3', version: 3, status: 'ready', deployable: true },
      { id: 'r5', version: 5, status: 'building', deployable: false },
      { id: 'r4', version: 4, status: 'ready', deployable: true }
    ]
    expect(newerVersion(versions, 2)).toEqual({ releaseId: 'r4', version: 4 })
    expect(newerVersion(versions, 4)).toBeUndefined()
    expect(newerVersion(versions, undefined)).toBeUndefined()
  })

  it('puts versions, spend, settings and the update together', async () => {
    await expect(loadCloudBuildDetails(builder(), deploy(), 'd1')).resolves.toEqual({
      releaseId: 'r2',
      updateChecked: true,
      comfyuiVersion: 'v0.3.76',
      torchVersion: '2.8.0',
      cudaVersion: '12.8',
      pythonVersion: '3.12',
      spendCredits7d: 1240,
      canReadSpend: true,
      deployment: {
        gpu: 'RTX 6000 Ada',
        region: 'US (Kansas)',
        minWorkers: 0,
        maxWorkers: 3,
        keepWarmSeconds: 180,
        startupArgs: ['--highvram'],
        editor: true
      },
      update: { releaseId: 'r3', version: 3 }
    })
  })

  it('reports a running update instead of offering another', async () => {
    const details = await loadCloudBuildDetails(
      builder(),
      deploy(deployment({ pendingUpdate: { releaseId: 'r3' } })),
      'd1'
    )
    expect(details.pendingUpdate).toEqual({ releaseId: 'r3', version: 3 })
    expect(details.update).toBeUndefined()
  })

  it('reports a running update with no release id instead of offering another', async () => {
    const details = await loadCloudBuildDetails(
      builder(),
      deploy(deployment({ pendingUpdate: {} })),
      'd1'
    )
    expect(details.pendingUpdate).toEqual({})
    expect(details.update).toBeUndefined()
  })

  it('says when a waiting update failed', async () => {
    const details = await loadCloudBuildDetails(
      builder(),
      deploy(deployment({ pendingUpdate: { releaseId: 'r3', status: 'failed' } })),
      'd1'
    )
    expect(details.pendingUpdate).toEqual({ releaseId: 'r3', version: 3, failed: true })
    expect(details.update).toBeUndefined()
  })

  it('says the update check did not happen when versions could not be read', async () => {
    const b = builder()
    b.listVersions.mockRejectedValueOnce(new Error('down'))
    const details = await loadCloudBuildDetails(b, deploy(), 'd1')
    expect(details.updateChecked).toBe(false)
    expect(details.update).toBeUndefined()
  })

  it('leaves out what it could not read instead of failing the page', async () => {
    const b = builder()
    const d = deploy()
    b.getBuildDefinition.mockRejectedValueOnce(new Error('down'))
    d.deploymentChargedMicroUsd.mockRejectedValueOnce(new Error('down'))
    d.getComputeCatalog.mockRejectedValueOnce(new Error('down'))
    const details = await loadCloudBuildDetails(b, d, 'd1')
    expect(details.comfyuiVersion).toBeUndefined()
    expect(details.torchVersion).toBeUndefined()
    expect(details.spendCredits7d).toBeUndefined()
    expect(details.canReadSpend).toBeUndefined()
    expect(details.deployment.gpu).toBe('rtx6000')
    expect(details.deployment.region).toBe('us-ks-2')
  })

  it('reads the default base image when the build names none', async () => {
    const b = builder()
    b.getBuildDefinition.mockResolvedValueOnce({ baseComfyVersion: 'v0.3.76' })
    b.listBaseImages.mockResolvedValueOnce([
      { id: 'cu128', cuda: '12.8', python: '3.12', torch: '2.8.0' },
      { id: 'cu130', cuda: '13.0', python: '3.13', torch: '2.12.1', isDefault: true }
    ])
    const details = await loadCloudBuildDetails(b, deploy(), 'd1')
    expect(details.torchVersion).toBe('2.12.1')
    expect(details.cudaVersion).toBe('13.0')
    expect(details.pythonVersion).toBe('3.13')
  })

  it('names no image when the build names one the catalog lacks', async () => {
    const b = builder()
    b.getBuildDefinition.mockResolvedValueOnce({ baseImage: 'gone', baseComfyVersion: 'v0.3.76' })
    const details = await loadCloudBuildDetails(b, deploy(), 'd1')
    expect(details.torchVersion).toBeUndefined()
    expect(details.pythonVersion).toBeUndefined()
  })

  it('names a commit pin by the ComfyUI version tagged on it', async () => {
    const sha = '2255709abcdef0123456789abcdef0123456789a'
    const b = builder()
    b.getBuildDefinition.mockResolvedValueOnce({ baseImage: 'cu128', baseComfyVersion: sha })
    const tagOf = vi.fn(async () => 'v0.4.2')
    const details = await loadCloudBuildDetails(b, deploy(), 'd1', new Date(), tagOf)
    expect(tagOf).toHaveBeenCalledWith(sha)
    expect(details.comfyuiVersion).toBe('v0.4.2')
    expect(details.comfyuiCommit).toBeUndefined()
  })

  it('names an untagged commit pin as a short commit, not a version', async () => {
    const b = builder()
    b.getBuildDefinition.mockResolvedValueOnce({
      baseImage: 'cu128',
      baseComfyVersion: '2255709abcdef0123456789abcdef0123456789a'
    })
    const details = await loadCloudBuildDetails(b, deploy(), 'd1', new Date(), async () => {
      throw new Error('offline')
    })
    expect(details.comfyuiVersion).toBeUndefined()
    expect(details.comfyuiCommit).toBe('2255709')
  })

  it('shows the short commit when the tag lookup takes longer than 3 seconds', async () => {
    vi.useFakeTimers()
    try {
      const b = builder()
      b.getBuildDefinition.mockResolvedValueOnce({
        baseImage: 'cu128',
        baseComfyVersion: '2255709abcdef0123456789abcdef0123456789a'
      })
      const pending = loadCloudBuildDetails(
        b,
        deploy(),
        'd1',
        new Date(),
        () => new Promise(() => {})
      )
      await vi.advanceTimersByTimeAsync(3000)
      const details = await pending
      expect(details.comfyuiVersion).toBeUndefined()
      expect(details.comfyuiCommit).toBe('2255709')
    } finally {
      vi.useRealTimers()
    }
  })

  it('looks up the tag while the other reads are still out', async () => {
    const b = builder()
    b.getBuildDefinition.mockResolvedValueOnce({
      baseImage: 'cu128',
      baseComfyVersion: '2255709abcdef0123456789abcdef0123456789a'
    })
    let releaseVersions: (value: never[]) => void = () => undefined
    b.listVersions.mockReturnValueOnce(new Promise((resolve) => (releaseVersions = resolve)))
    const tagOf = vi.fn(async () => 'v0.4.2')
    const pending = loadCloudBuildDetails(b, deploy(), 'd1', new Date(), tagOf)
    await vi.waitFor(() => expect(tagOf).toHaveBeenCalled())
    releaseVersions([])
    expect((await pending).comfyuiVersion).toBe('v0.4.2')
  })

  it('names a short commit pin as a commit without looking up a tag', async () => {
    const b = builder()
    b.getBuildDefinition.mockResolvedValueOnce({
      baseImage: 'cu128',
      baseComfyVersion: '2255709ab'
    })
    const tagOf = vi.fn(async () => 'v0.4.2')
    const details = await loadCloudBuildDetails(b, deploy(), 'd1', new Date(), tagOf)
    expect(tagOf).not.toHaveBeenCalled()
    expect(details.comfyuiVersion).toBeUndefined()
    expect(details.comfyuiCommit).toBe('2255709')
  })

  it('says spend is not readable when Cloud refuses it', async () => {
    const d = deploy()
    d.deploymentChargedMicroUsd.mockRejectedValueOnce(
      new ComfyBuilderApiError('forbidden', 'no', 403)
    )
    const details = await loadCloudBuildDetails(builder(), d, 'd1')
    expect(details.canReadSpend).toBe(false)
    expect(details.spendCredits7d).toBeUndefined()
  })

  it('names each pack by version, else by short commit', async () => {
    await expect(loadCloudBuildContents(builder(), deploy(), 'd1')).resolves.toEqual({
      customNodes: [
        { name: 'comfyui-kjnodes', version: '1.1.0' },
        { name: 'git-pack', version: '0123456' },
        { name: 'tag-pack', version: 'release-2024' },
        { name: 'unpinned' }
      ],
      models: [{ type: 'checkpoints', filename: 'model.safetensors' }]
    })
  })

  it('moves the deployment to a newer version of the same build', async () => {
    const d = deploy()
    await expect(updateCloudBuild(builder(), d, 'd1', 'r3')).resolves.toBe('updated')
    expect(d.moveDeployment).toHaveBeenCalledWith('d1', 4, 'r3')
  })

  it('refuses an older version, another build or a version still building', async () => {
    const d = deploy()
    await expect(updateCloudBuild(builder(), d, 'd1', 'r1')).resolves.toBe('not-newer')
    await expect(updateCloudBuild(builder(), d, 'd1', 'other')).resolves.toBe('other-build')
    await expect(updateCloudBuild(builder(), d, 'd1', 'r4')).resolves.toBe('not-deployable')
    expect(d.moveDeployment).not.toHaveBeenCalled()
  })

  it('refuses when the running version is unknown', async () => {
    const d = deploy()
    const b = builder()
    b.getReleaseOwner.mockResolvedValueOnce({ buildId: 'b1' } as never)
    await expect(updateCloudBuild(b, d, 'd1', 'r3')).resolves.toBe('unknown-state')
    expect(d.moveDeployment).not.toHaveBeenCalled()
  })

  it('refuses without the deployment revision', async () => {
    const d = deploy()
    d.getDeployment.mockResolvedValueOnce(deployment({ revision: null }))
    await expect(updateCloudBuild(builder(), d, 'd1', 'r3')).resolves.toBe('unknown-state')
    expect(d.moveDeployment).not.toHaveBeenCalled()
  })

  it('repeats a waiting update from its own revision so Deploy can resume it', async () => {
    const d = deploy(
      deployment({ revision: 9, pendingUpdate: { releaseId: 'r3', baseRevision: 7 } })
    )
    await expect(updateCloudBuild(builder(), d, 'd1', 'r3')).resolves.toBe('updated')
    expect(d.moveDeployment).toHaveBeenCalledWith('d1', 7, 'r3')
  })

  it('stops before moving when the workspace session changed', async () => {
    const d = deploy()
    await expect(updateCloudBuild(builder(), d, 'd1', 'r3', () => false)).resolves.toBe(
      'stale-session'
    )
    expect(d.moveDeployment).not.toHaveBeenCalled()
  })

  it('hides Builder request detail from update failures', async () => {
    const b = builder()
    b.listVersions.mockRejectedValueOnce(
      new ComfyBuilderApiError('server', '/v1/builds/b1/releases failed: HTTP 500', 500)
    )
    await expect(updateCloudBuild(b, deploy(), 'd1', 'r3')).rejects.toMatchObject({
      kind: 'server',
      message: ''
    })
  })
})
