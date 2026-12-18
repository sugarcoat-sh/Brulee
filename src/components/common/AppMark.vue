<script setup lang="ts">
defineProps<{ spinning?: boolean }>()
</script>

<template>
  <img src="/icons/brulee-192.png" alt="" class="rounded-[23%]" :class="{ spinning }" />
</template>

<style scoped>
.spinning { animation: pulse 700ms ease-in-out infinite alternate; }
@keyframes pulse { to { transform: scale(0.82) rotate(-8deg); } }
</style>
