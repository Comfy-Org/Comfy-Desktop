<script setup lang="ts">
import { h } from 'vue'
import comfyIcon from '@comfyorg/design-system/icons/comfy-c.svg?raw'
import ComfyWordmark from '@comfyorg/shell-ui/renderer/src/components/icons/ComfyWordmark.vue'
import styles from './authorization.css?inline'

defineProps<{ locale: string; title: string; message: string }>()

const PageStyles = () => h('style', { innerHTML: styles })
</script>

<template>
  <html :lang="locale">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{{ title }}</title>
      <link rel="icon" :href="`data:image/svg+xml,${encodeURIComponent(comfyIcon)}`" />
      <PageStyles />
    </head>
    <body class="bg-background font-sans text-foreground antialiased">
      <main
        class="flex min-h-dvh flex-col items-center justify-center px-6 py-12 text-center wrap-anywhere"
      >
        <ComfyWordmark aria-hidden="true" class="mb-8 h-auto w-32 max-w-full text-brand-yellow" />
        <h1 class="text-2xl font-semibold text-balance tracking-tight sm:text-3xl">{{ title }}</h1>
        <p class="mt-3 text-base text-balance text-muted-foreground">{{ message }}</p>
      </main>
    </body>
  </html>
</template>
