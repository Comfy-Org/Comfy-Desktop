import '@renderer/assets/main.css'
import { loadProprietaryFonts } from '@renderer/assets/proprietaryFonts'

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import TitlePopupApp from './TitlePopupApp.vue'
import { createChromeI18n } from '../chromeI18n'
import { installPickerSettingsApiShim } from './pickerSettingsApiShim'

document.documentElement.setAttribute('data-theme', 'dark')

installPickerSettingsApiShim()

const pinia = createPinia()

loadProprietaryFonts()

createApp(TitlePopupApp).use(pinia).use(createChromeI18n()).mount('#app')
