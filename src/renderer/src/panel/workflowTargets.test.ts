import { describe, expect, it } from 'vitest'
import type { CatalogWorkflow, CatalogWorkflowNeeds, Installation } from '../types/ipc'
import {
  bestChoice,
  knownBytes,
  missingFiles,
  prefersCloud,
  targetChoices,
  type TargetContext
} from './workflowTargets'

const WORKFLOW = {
  id: 'ltx',
  canOpenLocal: true,
  canOpenCloud: true,
  minComfyUIVersion: '0.3.66'
} as CatalogWorkflow

function local(id: string, lastLaunchedAt = 0): Installation {
  return {
    id,
    name: id,
    sourceId: 'standalone',
    sourceLabel: 'Local',
    sourceCategory: 'local',
    status: 'installed',
    lastLaunchedAt
  }
}
const CLOUD: Installation = {
  id: 'cloud',
  name: 'Comfy Cloud',
  sourceId: 'cloud',
  sourceLabel: 'Comfy Cloud',
  sourceCategory: 'cloud'
}
const NEEDS: CatalogWorkflowNeeds = {
  graph: null,
  models: [
    { filename: 'ltx_fp8.safetensors', directory: 'diffusion_models', sizeBytes: 33_700_000_000 },
    { filename: 'ltx_vae.safetensors', directory: 'vae', sizeBytes: 300_000_000 }
  ],
  inputs: [],
  missingByBuild: {
    lab: [],
    sandbox: ['diffusion_models/ltx_fp8.safetensors', 'vae/ltx_vae.safetensors'],
    old: []
  },
  missingInputsByBuild: { lab: [], sandbox: [], old: [] }
}

function context(over: Partial<TargetContext> = {}): TargetContext {
  return {
    workflow: WORKFLOW,
    installations: [local('sandbox', 3), local('lab', 2), local('old', 1), CLOUD],
    versions: { sandbox: '0.3.70', lab: '0.3.66', old: '0.3.60' },
    needs: NEEDS,
    isRunning: () => false,
    signedIn: true,
    online: true,
    ...over
  }
}

describe('where a catalog workflow can open', () => {
  it('lists local builds by last use, then Comfy Cloud, each with what it lacks', () => {
    const choices = targetChoices(context())

    expect(choices.map(({ key, state }) => [key, state])).toEqual([
      ['local:sandbox', 'missing'],
      ['local:lab', 'ready'],
      ['local:old', 'outdated'],
      ['cloud', 'cloud-ready']
    ])
    expect(knownBytes(choices[0]!.missing)).toBe(34_000_000_000)
    expect(choices[2]!.disabled).toBe(true)
  })

  it('offers to update a build that is too old only when its update reaches the workflow’s minimum', () => {
    const withUpdate = (id: string, version: string): Installation => ({
      ...local(id),
      statusTag: { style: 'update', label: `Update to ${version}`, version }
    })
    const choices = targetChoices(
      context({
        installations: [withUpdate('old', 'v0.3.66'), withUpdate('older', 'v0.3.65'), local('lab')],
        versions: { old: '0.3.60', older: '0.3.50', lab: '0.3.60' }
      })
    )

    expect(
      choices.map(({ key, state, disabled, updateTo }) => [key, state, disabled, updateTo])
    ).toEqual([
      ['local:old', 'outdated', true, 'v0.3.66'],
      ['local:older', 'outdated', true, null],
      ['local:lab', 'outdated', true, null]
    ])
    expect(bestChoice(choices)).toBeNull()
  })

  it('offers no update when the update tag is not a ComfyUI version', () => {
    const tagged = (id: string, sourceId: string, version: string): Installation => ({
      ...local(id),
      sourceId,
      statusTag: { style: 'update', label: `Update to ${version}`, version }
    })
    const choices = targetChoices(
      context({
        installations: [
          tagged('platform', 'comfybuilder', 'v7'),
          tagged('latest', 'standalone', 'abc1234'),
          tagged('dev', 'standalone', 'v0.3.70 (abc123d)')
        ],
        versions: { platform: '0.3.60', latest: '0.3.60', dev: '0.3.60' }
      })
    )

    expect(choices.map(({ key, updateTo }) => [key, updateTo])).toEqual([
      ['local:platform', null],
      ['local:latest', null],
      ['local:dev', null]
    ])
  })

  it('tells apart two models that share a filename in different folders', () => {
    const shared = 'diffusion_pytorch_model.safetensors'
    const [sandbox] = targetChoices(
      context({
        needs: {
          graph: null,
          models: [
            { filename: shared, directory: 'vae', sizeBytes: 300 },
            { filename: shared, directory: 'controlnet', sizeBytes: 2_000 }
          ],
          inputs: [],
          missingByBuild: { sandbox: [`controlnet/${shared}`], lab: [], old: [] },
          missingInputsByBuild: {}
        }
      })
    )

    expect(sandbox!.missing).toEqual([
      { filename: shared, directory: 'controlnet', sizeBytes: 2_000 }
    ])
  })

  it('counts an input file a build lacks as missing, like a model, with its size', () => {
    const choices = targetChoices(
      context({
        needs: {
          ...NEEDS,
          inputs: [
            {
              filename: 'leather_sofa.png',
              mediaType: 'image',
              previewUrl: 'https://raw.example.test/input/leather_sofa.png',
              sizeBytes: 800_000
            },
            {
              filename: 'texture_fur.png',
              mediaType: 'image',
              previewUrl: 'https://raw.example.test/input/texture_fur.png',
              sizeBytes: 1_200_000
            }
          ],
          missingInputsByBuild: {
            lab: ['leather_sofa.png', 'texture_fur.png'],
            sandbox: ['texture_fur.png'],
            old: []
          }
        }
      })
    )
    const lab = choices.find(({ key }) => key === 'local:lab')!
    const sandbox = choices.find(({ key }) => key === 'local:sandbox')!

    expect(lab).toMatchObject({ state: 'missing', missing: [] })
    expect(lab.missingInputs.map(({ filename }) => filename)).toEqual([
      'leather_sofa.png',
      'texture_fur.png'
    ])
    expect(knownBytes(missingFiles(lab))).toBe(2_000_000)
    expect(missingFiles(sandbox)).toHaveLength(3)
    expect(knownBytes(missingFiles(sandbox))).toBe(34_001_200_000)
    expect(
      bestChoice(choices)?.key,
      'a build that lacks only input files is picked before Comfy Cloud'
    ).toBe('local:lab')
  })

  it('picks a running build with every model, then one with every model', () => {
    expect(bestChoice(targetChoices(context()))?.key).toBe('local:lab')
    expect(bestChoice(targetChoices(context({ isRunning: (id) => id === 'sandbox' })))?.key).toBe(
      'local:lab'
    )
  })

  it('picks a build on this computer that lacks models before Comfy Cloud', () => {
    const lacking = (over: Partial<TargetContext> = {}) =>
      targetChoices(
        context({
          needs: {
            ...NEEDS,
            missingByBuild: {
              lab: ['vae/ltx_vae.safetensors'],
              sandbox: ['diffusion_models/ltx_fp8.safetensors', 'vae/ltx_vae.safetensors'],
              old: []
            }
          },
          ...over
        })
      )

    expect(bestChoice(lacking())?.key, 'the build that lacks the fewest files').toBe('local:lab')
    expect(bestChoice(lacking({ signedIn: false }))?.key, 'signed out').toBe('local:lab')
    expect(
      bestChoice(lacking({ online: false }))?.key,
      'offline after the file check finished'
    ).toBe('local:lab')
    expect(
      bestChoice(lacking({ online: false, needs: null }))?.key,
      'offline on first open, so the file check failed'
    ).toBe('cloud')
    expect(bestChoice(lacking(), 'cloud')?.key, 'ran on Comfy Cloud last').toBe('cloud')
  })

  it('picks the most recently used build when every build here lacks only input files', () => {
    const image = (filename: string) => ({
      filename,
      mediaType: 'image' as const,
      previewUrl: `https://raw.example.test/input/${filename}`,
      sizeBytes: 800_000
    })
    const choices = targetChoices(
      context({
        needs: {
          ...NEEDS,
          missingByBuild: { lab: [], sandbox: [], old: [] },
          inputs: [image('leather_sofa.png'), image('texture_fur.png')],
          missingInputsByBuild: {
            lab: ['texture_fur.png'],
            sandbox: ['leather_sofa.png', 'texture_fur.png'],
            old: []
          }
        }
      })
    )

    expect(bestChoice(choices)?.key).toBe('local:sandbox')
  })

  it('keeps the build on this computer picked after the model check finds missing files', () => {
    const fresh = { installations: [local('sandbox', 3), CLOUD], signedIn: false }

    expect(bestChoice(targetChoices(context({ ...fresh, needs: undefined })))?.key).toBe(
      'local:sandbox'
    )
    expect(bestChoice(targetChoices(context(fresh)))?.key).toBe('local:sandbox')
  })

  it('prefers Comfy Cloud on a Mac and on a computer with no graphics card', () => {
    expect(prefersCloud({ platform: 'darwin' }), 'a Mac').toBe(true)
    expect(prefersCloud({ platform: 'win32', noGpu: true }), 'no graphics card').toBe(true)
    expect(prefersCloud({ platform: 'win32', gpuMemoryGb: 4 }), 'a small card').toBe(false)
    expect(prefersCloud({ platform: 'linux' }), 'card memory unknown').toBe(false)
    expect(prefersCloud(null), 'Desktop could not tell').toBe(false)
  })

  it('picks Comfy Cloud first when it prefers Cloud, unless the person ran here last', () => {
    const choices = targetChoices(context())

    expect(bestChoice(choices, null, true)?.key, 'over a build with every model').toBe('cloud')
    expect(
      bestChoice(targetChoices(context({ signedIn: false })), null, true)?.key,
      'signed out'
    ).toBe('cloud')
    expect(
      bestChoice(targetChoices(context({ online: false })), null, true)?.key,
      'offline, so Comfy Cloud cannot open it now'
    ).toBe('local:lab')
    expect(bestChoice(choices, 'local', true)?.key, 'ran on this computer last').toBe('local:lab')
    expect(
      bestChoice(
        targetChoices(context({ workflow: { ...WORKFLOW, canOpenCloud: false } })),
        null,
        true
      )?.key,
      'not on Comfy Cloud'
    ).toBe('local:lab')
  })

  it('picks Comfy Cloud only when no build on this computer can open it', () => {
    expect(bestChoice(targetChoices(context({ installations: [CLOUD] })))?.key, 'no build').toBe(
      'cloud'
    )
    expect(
      bestChoice(targetChoices(context({ installations: [local('old', 1), CLOUD] })))?.key,
      'only a build too old to open it'
    ).toBe('cloud')
  })

  it('says why Cloud cannot run it yet: not published there, offline, or signed out', () => {
    const cloudState = (over: Partial<TargetContext>) =>
      targetChoices(context(over)).find(({ key }) => key === 'cloud')
    expect(cloudState({ workflow: { ...WORKFLOW, canOpenCloud: false } })).toMatchObject({
      state: 'not-on-cloud',
      disabled: true
    })
    expect(cloudState({ online: false })?.state).toBe('offline')
    expect(cloudState({ signedIn: false })?.state).toBe('signed-out')
  })

  it('offers only Comfy Cloud for a partner workflow', () => {
    expect(
      targetChoices(context({ workflow: { ...WORKFLOW, canOpenLocal: false } })).map(
        ({ key }) => key
      )
    ).toEqual(['cloud'])
  })

  it('treats a build the model check never looked at as unchecked, not ready', () => {
    const lateBuild = local('late', 9)
    const choices = targetChoices(
      context({
        installations: [lateBuild, CLOUD],
        versions: { late: '0.3.70' },
        needs: { ...NEEDS, graph: { nodes: [] } }
      })
    )

    expect(choices[0]).toMatchObject({ key: 'local:late', state: 'unchecked' })
  })

  it('does not call a build ready when its input folder could not be read', () => {
    const choices = targetChoices(
      context({
        needs: {
          ...NEEDS,
          inputs: [
            {
              filename: 'leather_sofa.png',
              mediaType: 'image',
              previewUrl: 'https://raw.example.test/input/leather_sofa.png',
              sizeBytes: 800_000
            }
          ],
          missingInputsByBuild: { sandbox: [], old: [] }
        }
      })
    )
    const lab = choices.find(({ key }) => key === 'local:lab')!

    expect(lab.state).toBe('unchecked')
    expect(bestChoice(choices)?.key).not.toBe('local:lab')
    expect(bestChoice(choices, 'local')?.key).not.toBe('local:lab')
  })

  it('picks the place the person ran on last, Comfy Cloud or this computer', () => {
    const choices = targetChoices(context())

    expect(bestChoice(choices, 'cloud')?.key).toBe('cloud')
    expect(bestChoice(choices, 'local')?.key).toBe('local:lab')
    expect(bestChoice(choices, null)?.key).toBe('local:lab')
  })

  it('falls back to the usual pick when the last place cannot run it now', () => {
    expect(
      bestChoice(targetChoices(context({ signedIn: false })), 'cloud')?.key,
      'signed out of Comfy Cloud'
    ).toBe('local:lab')
    expect(bestChoice(targetChoices(context({ online: false })), 'cloud')?.key, 'offline').toBe(
      'local:lab'
    )
    expect(
      bestChoice(
        targetChoices(context({ workflow: { ...WORKFLOW, canOpenCloud: false } })),
        'cloud'
      )?.key,
      'not on Comfy Cloud'
    ).toBe('local:lab')
    expect(
      bestChoice(targetChoices(context({ installations: [local('old', 1), CLOUD] })), 'local')?.key,
      'no build on this computer can open it'
    ).toBe('cloud')
  })

  it('waits for the model check before saying a build is ready', () => {
    expect(targetChoices(context({ needs: undefined }))[1]?.state).toBe('checking')
  })
})
