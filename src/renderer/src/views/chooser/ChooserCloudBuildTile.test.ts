import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'

import ChooserCloudBuildTile from './ChooserCloudBuildTile.vue'
import type { DevPlatformCloudBuild } from '../../types/ipc'

const RUNNING: DevPlatformCloudBuild = {
  deploymentId: 'd1',
  buildId: 'b1',
  name: 'Hunyuan video',
  deploymentName: 'hunyuan-prod',
  status: 'running',
  version: 3,
  updatedAt: '2026-12-01T00:00:00Z'
} as DevPlatformCloudBuild

const mounted: VueWrapper[] = []

afterEach(() => {
  while (mounted.length) mounted.pop()?.unmount()
})

async function openMenu(startsDeployments: boolean): Promise<string[]> {
  const wrapper = mount(ChooserCloudBuildTile, {
    props: { cloudBuild: RUNNING, startsDeployments },
    attachTo: document.body
  })
  mounted.push(wrapper)
  await wrapper.get('[data-testid="managed-build-cloud-menu"]').trigger('click')
  await flushPromises()
  return [...document.querySelectorAll('[data-testid^="cloud-build-menu-"]')].map(
    (item) => item.getAttribute('data-testid') ?? ''
  )
}

describe('ChooserCloudBuildTile', () => {
  it('offers Stop and Delete to an owner or admin', async () => {
    const items = await openMenu(true)

    expect(items).toContain('cloud-build-menu-stop')
    expect(items).toContain('cloud-build-menu-delete')
  })

  it('leaves Start, Stop and Delete out of a member menu', async () => {
    const items = await openMenu(false)

    expect(items).toEqual([
      'cloud-build-menu-install',
      'cloud-build-menu-manage',
      'cloud-build-menu-copy-link'
    ])
  })

  it('opens a member menu on its first item, with no rule above it', async () => {
    await openMenu(false)

    const menu = document.querySelector('[data-testid="cloud-build-menu"]')
    expect(menu?.firstElementChild?.getAttribute('data-testid')).toBe('cloud-build-menu-install')
  })

  it('keeps the deployment name whole in the meta line, after Comfy Cloud and the version', () => {
    const wrapper = mount(ChooserCloudBuildTile, { props: { cloudBuild: RUNNING } })
    mounted.push(wrapper)

    const meta = wrapper.get('[data-testid="managed-build-cloud-meta"]')
    expect(meta.attributes('title')).toBe('Comfy Cloud · Version 3 · hunyuan-prod')
    expect(meta.text().replace(/\s+/g, ' ')).toBe('Comfy Cloud · Version 3 · hunyuan-prod')
  })
})
