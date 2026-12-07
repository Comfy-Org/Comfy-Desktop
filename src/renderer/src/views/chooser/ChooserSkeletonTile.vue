<script setup lang="ts">
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
</script>

<template>
  <div
    class="flex h-25 min-w-0 items-center gap-[18px] rounded-2xl bg-card bg-[linear-gradient(180deg,var(--build-card-sheen),transparent_40%)] [box-shadow:var(--build-card-highlight)] px-[18px]"
    data-testid="managed-build-loading"
    aria-hidden="true"
  >
    <Skeleton class="h-[57px] w-[88px] shrink-0 rounded-lg motion-reduce:animate-none" />
    <div class="flex min-w-0 flex-1 flex-col">
      <Skeleton class="h-3 w-20 rounded-sm motion-reduce:animate-none" />
      <Skeleton class="mt-2.5 h-4 w-44 max-w-full rounded-sm motion-reduce:animate-none" />
      <Skeleton class="mt-2 h-3 w-32 max-w-full rounded-sm motion-reduce:animate-none" />
    </div>
  </div>
</template>
