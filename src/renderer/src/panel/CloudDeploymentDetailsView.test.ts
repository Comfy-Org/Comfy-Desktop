import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import '../assets/main.css'
import CloudDeploymentDetailsView from './CloudDeploymentDetailsView.vue'
import { useAuthStore } from '../stores/authStore'
import { useManagedBuildsStore } from '../stores/managedBuildsStore'

const comfybuilder = {
  getAuthStatus: vi.fn(),
  onAuthChanged: vi.fn(() => () => {}),
  listCloudBuilds: vi.fn(),
  hasWorkspaceBuilds: vi.fn().mockResolvedValue(true),
  listWorkspaces: vi.fn().mockResolvedValue([]),
  openCloudBuild: vi.fn().mockResolvedValue(undefined),
  openOnPlatform: vi.fn().mockResolvedValue(undefined),
  cloudBuildLink: vi
    .fn()
    .mockResolvedValue('https://cloud.comfy.org/?workspace=ws-me&deployment=d1'),
  runCloudBuildAction: vi.fn().mockResolvedValue({ ok: true }),
  listBuilds: vi.fn().mockResolvedValue([])
}

function deployment(status = 'running') {
  return {
    deploymentId: 'd1',
    buildId: 'b1',
    name: 'Face Swap',
    deploymentName: 'face-replacement-test-2',
    version: 3,
    status,
    updatedAt: '2026-12-01T00:00:00Z'
  }
}

async function mountPage(status = 'running', role = 'owner') {
  comfybuilder.getAuthStatus.mockResolvedValue({
    signedIn: true,
    workspaceId: 'ws-me',
    workspaceType: 'personal',
    role
  })
  comfybuilder.listCloudBuilds.mockResolvedValue([deployment(status)])
  await useAuthStore().fetchStatus()
  const store = useManagedBuildsStore()
  await store.resolveEnabled()
  await store.fetchCloudBuilds()
  const wrapper = mount(CloudDeploymentDetailsView, { props: { deploymentId: 'd1' } })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  comfybuilder.listBuilds.mockResolvedValue([])
  ;(window as unknown as { api: unknown }).api = {
    getManagedBuildsEnabled: vi.fn().mockResolvedValue(true),
    getSetting: vi.fn().mockResolvedValue(undefined),
    onSettingsChanged: vi.fn(() => () => {}),
    comfybuilder
  }
  setActivePinia(createPinia())
})

describe('a Cloud deployment page', () => {
  it('names the deployment, its status, build, version and link', async () => {
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="cloud-deployment-details-title"]').text()).toBe(
      'face-replacement-test-2'
    )
    expect(wrapper.get('[data-testid="cloud-deployment-details-status"]').text()).toBe('Running')
    expect(wrapper.get('[data-testid="cloud-deployment-details-meta"]').text()).toBe(
      'Comfy Cloud · Version 3'
    )
    expect(wrapper.get('[data-testid="cloud-deployment-details-build-name"]').text()).toBe(
      'Face Swap'
    )
    expect(wrapper.get('[data-testid="cloud-deployment-details-link-value"]').text()).toBe(
      'https://cloud.comfy.org/?workspace=ws-me&deployment=d1'
    )
  })

  it("leaves out the editable build's contents, which may not match the deployed version", async () => {
    comfybuilder.listBuilds.mockResolvedValue([
      { id: 'b1', name: 'Face Swap', state: 'installable', numModels: 124, numCustomNodes: 2 }
    ])
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="cloud-deployment-details-overview"]').text()).not.toContain(
      'models'
    )
  })

  it('stays on the deployment when a refresh fails, and leaves once a listing no longer has it', async () => {
    const wrapper = await mountPage()
    const store = useManagedBuildsStore()

    comfybuilder.listCloudBuilds.mockRejectedValue(
      new Error('Could not list Comfy Cloud deployments')
    )
    await store.fetchCloudBuilds()
    await flushPromises()

    expect(wrapper.get('[data-testid="cloud-deployment-details-title"]').text()).toBe(
      'face-replacement-test-2'
    )
    expect(wrapper.emitted('back')).toBeUndefined()

    comfybuilder.listCloudBuilds.mockResolvedValue([])
    await store.fetchCloudBuilds()
    await flushPromises()

    expect(wrapper.emitted('back')).toHaveLength(1)
  })

  it('goes back when the person signs out', async () => {
    const wrapper = await mountPage()

    comfybuilder.getAuthStatus.mockResolvedValue({ signedIn: false })
    await useAuthStore().fetchStatus()
    await flushPromises()

    expect(wrapper.emitted('back')).toHaveLength(1)
  })

  it('opens the deployment in Comfy Cloud', async () => {
    const wrapper = await mountPage()

    await wrapper.get('[data-testid="cloud-deployment-details-open"]').trigger('click')
    await flushPromises()

    expect(comfybuilder.openCloudBuild).toHaveBeenCalledWith('d1', 'face-replacement-test-2')
  })

  it('offers Stop on a running deployment and Start on a stopped one', async () => {
    const running = await mountPage('running')
    expect(running.find('[data-testid="cloud-deployment-details-stop"]').exists()).toBe(true)
    expect(running.find('[data-testid="cloud-deployment-details-start"]').exists()).toBe(false)
    running.unmount()

    setActivePinia(createPinia())
    const stopped = await mountPage('stopped')
    expect(stopped.find('[data-testid="cloud-deployment-details-start"]').exists()).toBe(true)
    expect(stopped.find('[data-testid="cloud-deployment-details-stop"]').exists()).toBe(false)
  })

  it('shows Stopping after a Stop, even when the refreshes around it fail', async () => {
    const wrapper = await mountPage('running')
    comfybuilder.listCloudBuilds.mockRejectedValue(
      new Error('Could not list Comfy Cloud deployments')
    )
    await useManagedBuildsStore().fetchCloudBuilds()
    await flushPromises()

    await wrapper.get('[data-testid="cloud-deployment-details-stop"]').trigger('click')
    await flushPromises()

    expect(comfybuilder.runCloudBuildAction).toHaveBeenCalledWith('d1', 'stop')
    expect(wrapper.get('[data-testid="cloud-deployment-details-status"]').text()).toBe('Stopping')
  })

  it('gives members no Start or Stop', async () => {
    const wrapper = await mountPage('running', 'member')

    expect(wrapper.find('[data-testid="cloud-deployment-details-stop"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="cloud-deployment-details-start"]').exists()).toBe(false)
    expect(
      wrapper.get('[data-testid="cloud-deployment-details-open"]').attributes('disabled')
    ).toBeUndefined()
  })

  it('asks for the Install dialog from Install on this computer', async () => {
    const wrapper = await mountPage()
    useAuthStore().builds = [{ id: 'b1', name: 'Face Swap', state: 'installable' } as never]
    await flushPromises()

    wrapper.findComponent({ name: 'Menu' }).vm.$emit('update:open', true)
    await flushPromises()
    const install = document.querySelector<HTMLElement>(
      '[data-testid="cloud-deployment-details-menu-install"]'
    )
    expect(install).not.toBeNull()
    install!.click()
    await flushPromises()

    expect(wrapper.emitted('install')).toHaveLength(1)
    expect(useManagedBuildsStore().takePendingInstall()).toBe('b1')
    wrapper.unmount()
  })

  it('stays when the list could not be fetched', async () => {
    const wrapper = await mountPage()
    comfybuilder.listCloudBuilds.mockRejectedValue(new Error('offline'))
    await useManagedBuildsStore().fetchCloudBuilds()
    await flushPromises()

    expect(wrapper.emitted('back')).toBeUndefined()
  })

  it('shows a dash when the link cannot be read', async () => {
    comfybuilder.cloudBuildLink.mockRejectedValueOnce(new Error('ipc'))
    const wrapper = await mountPage()

    expect(wrapper.get('[data-testid="cloud-deployment-details-link-value"]').text()).toBe('—')
  })

  it('goes back when the deployment is gone', async () => {
    comfybuilder.getAuthStatus.mockResolvedValue({
      signedIn: true,
      workspaceId: 'ws-me',
      workspaceType: 'personal',
      role: 'owner'
    })
    comfybuilder.listCloudBuilds.mockResolvedValue([])
    await useAuthStore().fetchStatus()
    const store = useManagedBuildsStore()
    await store.resolveEnabled()
    await store.fetchCloudBuilds()

    const wrapper = mount(CloudDeploymentDetailsView, { props: { deploymentId: 'd1' } })
    await flushPromises()

    expect(wrapper.emitted('back')).toHaveLength(1)
  })
})
