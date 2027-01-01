import {
  ipcMain,
  nativeTheme,
  sources,
  settings,
  i18n,
  getAppVersion,
  resolveTheme,
  _onLocaleChanged,
  _onThemeChanged,
  _broadcastToRenderer
} from './shared'
import { updateTitleBarOverlay } from '../titleBarOverlay'
import { recordAgentTelemetryConsent } from '../agentTelemetryConsent'
import * as mainTelemetry from '../telemetry'
import { refreshCoreBetaFlags } from '../coreBetaCampaignFlags'
import { detectFirstUseState } from '../firstUseDetection'
import * as updater from '../updater'
import { globalSettingsEvents } from '../globalSettingsEvents'
import { acknowledgeBetaActivationNotice, peekBetaActivationNotice } from '../betaActivationNotice'
import { recordIpcInvocation } from '../e2eOverrides'
import type { SettingsSection } from '@comfyorg/desktop-host-contract/src/types/ipc'
import { isShownDashboardPage } from '@comfyorg/desktop-host-contract/src/shared/dashboardPages'
import { catalogWorkflowsEnabled } from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflows'

export function buildSettingsSections(): SettingsSection[] {
  const s = settings.getAll()
  const chineseMirrorsField = {
    id: 'useChineseMirrors',
    label: i18n.t('settings.useChineseMirrors'),
    type: 'boolean' as const,
    value: s.useChineseMirrors === true,
    tooltip: i18n.t('settings.chineseMirrorsDescription'),
    ...(s.useChineseMirrors === true
      ? { description: i18n.t('settings.chineseMirrorsDescription') }
      : {})
  }
  const showMirrorsInGeneral = i18n.getLocale() === 'zh'
  const appSections: SettingsSection[] = [
    {
      title: i18n.t('settings.general'),
      fields: [
        {
          id: 'language',
          label: i18n.t('settings.language'),
          type: 'select',
          value: s.language || i18n.getLocale(),
          options: i18n.getAvailableLocales()
        },
        {
          id: 'startPage',
          label: i18n.t('settings.startPage'),
          type: 'select',
          value: isShownDashboardPage(s.startPage) ? s.startPage : 'home',
          options: [
            { value: 'home', label: i18n.t('sidebar.home') },
            { value: 'chooser', label: i18n.t('sidebar.builds') },
            ...(catalogWorkflowsEnabled()
              ? [{ value: 'workflows', label: i18n.t('sidebar.workflows') }]
              : []),
            { value: 'apps', label: i18n.t('sidebar.apps') },
            { value: 'assets', label: i18n.t('sidebar.assets') }
          ],
          tooltip: i18n.t('settings.startPageDescription')
        },

        {
          id: 'openComfyInNewWindow',
          label: i18n.t('settings.openComfyInNewWindow'),
          type: 'boolean',
          value: s.openComfyInNewWindow !== false,
          tooltip: i18n.t('settings.openComfyInNewWindowDescription')
        },
        {
          id: 'confirmBeforeClosingWindow',
          label: i18n.t('settings.confirmBeforeClosingWindow'),
          type: 'boolean',
          value: s.confirmBeforeClosingWindow === true,
          tooltip: i18n.t('settings.confirmBeforeClosingWindowDescription')
        },
        {
          id: 'warnBeforeRunningMultipleInstances',
          label: i18n.t('settings.warnBeforeRunningMultipleInstances'),
          type: 'boolean',
          value: s.warnBeforeRunningMultipleInstances !== false,
          tooltip: i18n.t('settings.warnBeforeRunningMultipleInstancesDescription')
        },

        {
          id: 'hideCloudFromPicker',
          label: i18n.t('settings.hideCloudFromPicker'),
          type: 'boolean',
          value: s.hideCloudFromPicker === true,
          tooltip: i18n.t('settings.hideCloudFromPickerDescription')
        },
        {
          id: 'agentEnabled',
          label: i18n.t('settings.agentEnabled'),
          type: 'boolean',
          value: s.agentEnabled !== false,
          tooltip: i18n.t('settings.agentEnabledDescription')
        },

        {
          id: 'autoInstallUpdates',
          label: i18n.t('settings.autoInstallUpdates'),
          type: 'boolean',
          value: s.autoInstallUpdates !== false
        },
        ...(showMirrorsInGeneral ? [chineseMirrorsField] : [])
      ]
    },
    {
      title: i18n.t('settings.telemetry'),
      fields: [
        {
          id: 'telemetryEnabled',
          label: i18n.t('settings.telemetryEnabled'),
          type: 'boolean',
          value: s.telemetryEnabled !== false
        },
        {
          id: 'betaFeaturesEnabled',
          label: i18n.t('settings.betaFeaturesEnabled'),
          type: 'boolean',
          value: settings.resolveBetaFeaturesEnabled()
        }
      ]
    },
    {
      title: i18n.t('settings.cache'),
      fields: [
        {
          id: 'cacheDir',
          label: i18n.t('settings.cacheDir'),
          type: 'path',
          value: s.cacheDir,
          openable: true
        }
      ]
    },
    {
      title: i18n.t('settings.advanced'),
      fields: [
        {
          id: 'pypiMirror',
          label: i18n.t('settings.pypiMirror'),
          type: 'text' as const,
          value: s.pypiMirror || '',
          placeholder: i18n.t('settings.pypiMirrorPlaceholder')
        },
        ...(!showMirrorsInGeneral ? [chineseMirrorsField] : []),
        {
          id: 'hardwareAcceleration',
          label: i18n.t('settings.hardwareAcceleration'),
          type: 'boolean',
          value: s.hardwareAcceleration !== false,
          tooltip: i18n.t('settings.hardwareAccelerationDescription')
        }
      ]
    }
  ]
  const sourceSections = sources.flatMap((src) => {
    const plugin = src as unknown as Record<string, unknown>
    if (typeof plugin.getSettingsSections === 'function') {
      return (plugin.getSettingsSections as (s: Record<string, unknown>) => SettingsSection[])(
        s as Record<string, unknown>
      )
    }
    return []
  })
  const version = getAppVersion()
  const aboutSection: SettingsSection = {
    title: i18n.t('settings.about'),
    fields: [
      {
        id: 'about-version',
        label: i18n.t('settings.version'),
        type: 'text',
        value: version,
        readonly: true
      },
      {
        id: 'about-platform',
        label: i18n.t('settings.platform'),
        type: 'text',
        value: `${process.platform} (${process.arch})`,
        readonly: true
      }
    ],
    actions: [{ label: 'GitHub', url: 'https://github.com/Comfy-Org/Comfy-Desktop' }]
  }
  return [...appSections, ...sourceSections, aboutSection]
}

export function buildModelsPayload(): { systemDefault: string; sections: SettingsSection[] } {
  const s = settings.getAll()
  return {
    systemDefault: settings.defaults.modelsDirs[0] ?? '',
    sections: [
      {
        title: i18n.t('models.directories'),
        fields: [
          {
            id: 'modelsDirs',
            label: i18n.t('models.directoriesDesc'),
            type: 'pathList',
            value: s.modelsDirs || []
          }
        ]
      }
    ]
  }
}

export function buildInstallLocationFields(): SettingsSection[] {
  const s = settings.getAll()
  return [
    {
      fields: [
        {
          id: 'installDir',
          label: '',
          type: 'path' as const,
          value: s.installDir || settings.defaults.installDir,
          openable: true
        }
      ]
    }
  ]
}

export function buildMediaSections(): SettingsSection[] {
  const s = settings.getAll()
  return [
    {
      title: i18n.t('media.sharedDirs'),
      fields: [
        {
          id: 'inputDir',
          label: i18n.t('media.inputDir'),
          type: 'path' as const,
          value: s.inputDir || settings.defaults.inputDir,
          openable: true,
          tooltip: i18n.t('tooltips.inputDir')
        },
        {
          id: 'outputDir',
          label: i18n.t('media.outputDir'),
          type: 'path' as const,
          value: s.outputDir || settings.defaults.outputDir,
          openable: true,
          tooltip: i18n.t('tooltips.outputDir')
        }
      ]
    }
  ]
}

export function applySettingSet(key: string, value: unknown): void {
  if (
    key === 'betaFeaturesEnabled' &&
    value === true &&
    settings.get('betaFeaturesEnabled') !== true &&
    settings.telemetryConsent() !== true
  ) {
    return
  }
  settings.set(key, value)
  if (key === 'theme') {
    _broadcastToRenderer('theme-changed', resolveTheme())
    updateTitleBarOverlay()
    if (_onThemeChanged) _onThemeChanged()
  }
  if (key === 'language') {
    i18n.init(value as string)
    _broadcastToRenderer('locale-changed', {
      locale: i18n.getLocale(),
      messages: i18n.getMessages()
    })
    if (_onLocaleChanged) _onLocaleChanged()
  }
  if (key === 'telemetryEnabled') {
    _broadcastToRenderer('telemetry-setting-changed', value)
    const state: mainTelemetry.ConsentState =
      value === true ? 'granted' : value === false ? 'denied' : 'undecided'
    mainTelemetry.setConsentState(state)
    recordAgentTelemetryConsent(value === true && settings.telemetryConsent() === true)
  }
  if (key === 'betaFeaturesEnabled' || key === 'telemetryEnabled') {
    mainTelemetry.setFlagEvaluationBetaFeatures(settings.peekBetaFeaturesEnabled())
    void refreshCoreBetaFlags()
  }
  if (key === 'autoInstallUpdates' || key === 'autoUpdate') {
    updater.notifyAutoUpdateChanged()
  }
  const trackedProps = settings.getTrackedSettingsTelemetryProperties([key])
  if (Object.keys(trackedProps).length > 0) {
    mainTelemetry.registerPersonProperties(trackedProps)
  }
  _broadcastToRenderer('settings-changed', { key })
  globalSettingsEvents.emit('changed', key)
}

export function registerSettingsHandlers(): void {
  ipcMain.handle('get-settings-sections', () => buildSettingsSections())
  ipcMain.handle('get-models-sections', () => buildModelsPayload())
  ipcMain.handle('get-media-sections', () => buildMediaSections())

  ipcMain.handle('set-setting', (_event, key: string, value: unknown) => {
    recordIpcInvocation('set-setting', { key, value })
    if (key === 'autoLaunchOnStartup') settings.set('autoStartAwaitingFirstStart', undefined)
    applySettingSet(key, value)
  })

  ipcMain.handle('get-setting', (_event, key: string) => {
    return key === 'telemetryEnabled' ? settings.telemetryConsent() : settings.get(key)
  })

  ipcMain.handle('get-pending-beta-notice', (_event, installationId: unknown) => {
    if (typeof installationId !== 'string' || installationId === '') return null
    return peekBetaActivationNotice(installationId)
  })

  ipcMain.handle(
    'acknowledge-beta-notice',
    (_event, installationId: unknown, shownArgs?: unknown) => {
      if (typeof installationId !== 'string' || installationId === '') return
      recordIpcInvocation('acknowledge-beta-notice', { installationId })
      const isStringArray = (v: unknown): v is string[] =>
        Array.isArray(v) && v.length > 0 && v.every((a) => typeof a === 'string')
      if (shownArgs !== undefined && !isStringArray(shownArgs)) return
      acknowledgeBetaActivationNotice(installationId, shownArgs)
    }
  )

  ipcMain.handle('get-locale-messages', () => i18n.getMessages())
  ipcMain.handle('get-available-locales', () => i18n.getAvailableLocales())
  ipcMain.handle('get-locale', () => i18n.getLocale())

  ipcMain.handle('get-first-use-state', () => detectFirstUseState())

  ipcMain.handle('get-resolved-theme', () => resolveTheme())

  nativeTheme.on('updated', () => {
    if (((settings.get('theme') as string | undefined) || 'system') !== 'system') return
    _broadcastToRenderer('theme-changed', resolveTheme())
    updateTitleBarOverlay()
    if (_onThemeChanged) _onThemeChanged()
  })
}
