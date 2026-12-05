import { computed, onScopeDispose, ref, watch } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import { useI18n } from 'vue-i18n'

export interface BuildNameCheck {
  nameError: ComputedRef<string>
  flagNameTaken: (typedName: string) => void
}

export function useBuildNameCheck(name: Ref<string>): BuildNameCheck {
  const { t } = useI18n()
  const nameTaken = ref(false)
  let nameCheck = 0

  function checkName(typed: string): void {
    const check = ++nameCheck
    nameTaken.value = false
    if (!typed) return
    void window.api
      .getUniqueName(typed)
      .then((unique) => {
        if (check === nameCheck) nameTaken.value = unique !== typed
      })
      .catch(() => {})
  }

  watch(() => name.value.trim(), checkName, { immediate: true })

  const stopWatchingInstallations = window.api.onInstallationsChanged(() =>
    checkName(name.value.trim())
  )
  onScopeDispose(stopWatchingInstallations)

  const nameError = computed(() => {
    if (name.value.length > 0 && name.value.trim().length === 0)
      return t('newInstall.nameWhitespace')
    if (nameTaken.value) return t('errors.duplicateName', { name: name.value.trim() })
    return ''
  })

  function flagNameTaken(typedName: string): void {
    if (name.value.trim() !== typedName) return
    nameCheck++
    nameTaken.value = true
  }

  return { nameError, flagNameTaken }
}
