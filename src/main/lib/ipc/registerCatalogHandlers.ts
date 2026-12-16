import { ipcMain } from 'electron'
import { usableLocalBuilds } from '../../apps/localBuild'
import { machine } from '../../apps/machine'
import {
  cancelCatalogWorkflowFile,
  downloadCatalogWorkflowFile,
  launchCatalogWorkflow
} from '../../catalog/launchWorkflow'
import { catalogWorkflowNeeds, forgetGatedLookups } from '../../catalog/workflowNeeds'
import {
  hubUrlForListedWorkflow,
  listCatalogWorkflows,
  listHomeWorkflows,
  onCatalogWorkflowsArriving,
  savedCatalogWorkflows,
  warmCatalogWorkflows
} from '../../catalog/workflows'
import { productLink } from '@comfyorg/desktop-host-contract/src/shared/productLink'
import { getLocale } from '../i18n'
import { openWorkflowModelAccessWindow } from '../modelAccessPage'
import { tryOpenExternalUrl } from '../openExternal'

export function registerCatalogHandlers(): void {
  ipcMain.handle('catalog:list-home-workflows', () => {
    const locale = getLocale()
    return listHomeWorkflows(locale).finally(() => warmCatalogWorkflows(locale))
  })

  ipcMain.handle('catalog:list-workflows', (event) => {
    const locale = getLocale()
    const stopForwarding = onCatalogWorkflowsArriving((arrivingIn, cards) => {
      if (arrivingIn !== locale || event.sender.isDestroyed()) return
      event.sender.send('catalog:workflows-arriving', cards)
    })
    return listCatalogWorkflows(locale).finally(stopForwarding)
  })

  ipcMain.handle('catalog:saved-workflows', () => savedCatalogWorkflows(getLocale()))

  ipcMain.handle('catalog:local-build-versions', async () =>
    Object.fromEntries((await usableLocalBuilds()).map((build) => [build.id, build.version]))
  )

  ipcMain.handle(
    'catalog:launch-workflow',
    (event, id: unknown, target: unknown, workspaceId: unknown, options: unknown) =>
      launchCatalogWorkflow(event.sender, id, target, workspaceId, options)
  )

  ipcMain.handle(
    'catalog:download-workflow-file',
    (event, id: unknown, build: unknown, workspaceId: unknown, file: unknown) =>
      downloadCatalogWorkflowFile(id, build, workspaceId, file, (progress) => {
        if (!event.sender.isDestroyed())
          event.sender.send('catalog:workflow-file-progress', progress)
      })
  )

  ipcMain.handle(
    'catalog:cancel-workflow-file',
    (_event, id: unknown, build: unknown, file: unknown) =>
      cancelCatalogWorkflowFile(id, build, file)
  )

  ipcMain.handle('catalog:workflow-needs', (_event, id: unknown) => catalogWorkflowNeeds(id))
  ipcMain.handle('catalog:machine', () => machine())

  ipcMain.handle('catalog:open-model-access', async (event, url: unknown) => {
    const opened = await openWorkflowModelAccessWindow(event.sender, url)
    if (opened) forgetGatedLookups()
    return opened
  })

  ipcMain.handle('catalog:open-workflow', (_event, id: unknown) => {
    const hubUrl = typeof id === 'string' ? hubUrlForListedWorkflow(id) : null
    return hubUrl ? tryOpenExternalUrl(productLink(hubUrl, 'workflow_dialog_hub')) : false
  })
}
