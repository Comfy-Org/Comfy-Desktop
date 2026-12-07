import * as i18n from './i18n'

export function appUpdateReadyTitle(version: string | null): string {
  return version
    ? i18n.t('appUpdate.readyTitle', { version })
    : i18n.t('appUpdate.readyTitleNoVersion')
}

export function appUpdateReadyMessage(buildsWillStop: boolean): string {
  return buildsWillStop
    ? i18n.t('appUpdate.readyMessageStopsBuilds')
    : i18n.t('appUpdate.readyMessage')
}
