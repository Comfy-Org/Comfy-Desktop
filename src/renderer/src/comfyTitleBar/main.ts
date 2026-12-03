import '@renderer/assets/main.css'
import { loadProprietaryFonts } from '@renderer/assets/proprietaryFonts'

import { createApp } from 'vue'
import TitleBarApp from './TitleBarApp.vue'
import { initializeRendererBootstrap } from '@renderer/lib/rendererBootstrap'
import { createChromeI18n } from '../chromeI18n'

initializeRendererBootstrap('title-bar')

document.documentElement.setAttribute('data-theme', 'dark')

loadProprietaryFonts()

createApp(TitleBarApp).use(createChromeI18n()).mount('#app')
