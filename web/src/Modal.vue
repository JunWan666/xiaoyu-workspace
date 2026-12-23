<script setup>
import { onMounted, ref } from 'vue';
import { X } from 'lucide-vue-next';
import { notice } from './ui.js';
defineProps({ title: String, busy: Boolean });
defineEmits(['close']);
const el = ref();
onMounted(() => el.value.showModal());
</script>

<template>
  <dialog ref="el" :aria-label="title" @cancel.prevent="!busy && $emit('close')">
    <header class="modal-head">
      <h2>{{ title }}</h2>
      <button type="button" class="icon" :disabled="busy" aria-label="关闭" @click="$emit('close')"><X /></button>
    </header>
    <div v-if="notice" class="message" role="status" :class="{ error: notice.error }">{{ notice.message }}</div>
    <slot />
  </dialog>
</template>
