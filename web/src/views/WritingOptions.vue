<script setup>
import { writingTypes } from '../../../shared/writing-options.js';
defineProps({genre:String,options:Object});
</script>
<template>
  <div class="writing-fields">
    <label v-for="field in writingTypes[genre].fields" :key="field.key">
      {{field.label}}
      <select :aria-label="field.label" v-model="options.writing[genre][field.key]">
        <option v-for="[key,label] of field.choices" :key="key" :value="key">{{label}}</option>
      </select>
    </label>
    <small>偏好只用于当前类型，随改写请求发送。选「沿用原文」不会额外添加提示词。</small>
  </div>
</template>
<style scoped>
.writing-fields{display:grid;gap:14px}
.writing-fields small{color:#627682;line-height:1.65;font-size:12px}
</style>
