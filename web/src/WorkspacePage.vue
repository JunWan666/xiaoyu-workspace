<script setup>
import { ArrowLeft } from 'lucide-vue-next';
defineProps({ title:String, busy:Boolean });
defineEmits(['back']);
</script>

<template>
  <main class="page-view" :aria-label="title">
    <header class="top">
      <div class="wrap nav">
        <h1>{{ title }}</h1>
        <div class="inline">
          <slot name="actions" />
          <button class="back" :disabled="busy" @click="$emit('back')"><ArrowLeft/>返回创作</button>
        </div>
      </div>
    </header>
    <div class="page-body">
      <slot />
    </div>
  </main>
</template>

<style scoped>
.page-view{min-width:0;display:flex;flex-direction:column;height:100dvh;--gutter:clamp(18px,2vw,38px)}
.top{flex:none}
.nav{padding-inline:var(--gutter)}
h1{font-size:19px;letter-spacing:.2px}
.back{font-size:13px}
.page-body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:var(--gutter)}
.page-body :deep(.fields){padding:0;min-width:0}
.page-body :deep(.item){background:white}
.page-body :deep(footer){display:flex;align-items:center;justify-content:flex-end;gap:10px;margin-top:18px}
@media(max-width:760px){
  .page-view{height:calc(100dvh - 50px);--gutter:12px}
  h1{font-size:16px}
  .nav .inline{gap:4px}
  .nav button,.nav :deep(.primary){padding:7px;font-size:12px;gap:4px}
}
@media(max-width:360px){.nav button svg{display:none}}
</style>
