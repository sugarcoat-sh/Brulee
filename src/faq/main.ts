import '@fontsource-variable/geist'
import { useColorMode } from '@vueuse/core'
import { createApp } from 'vue'
import '../style.css'
import FaqPage from './FaqPage.vue'

// Same theme preference as the app.
useColorMode({ storageKey: 'brulee.theme' })
createApp(FaqPage).mount('#faq')
