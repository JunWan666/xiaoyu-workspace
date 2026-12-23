<script setup>
defineProps({
  modelValue:Boolean,
  label:{type:String,required:true},
  description:{type:String,default:''},
  disabled:Boolean,
});
defineEmits(['update:modelValue']);
</script>

<template>
  <div class="switch-setting" :class="{disabled}">
    <button type="button" role="switch" :aria-label="label" :aria-checked="modelValue"
      :disabled="disabled" @click="$emit('update:modelValue',!modelValue)">
      <span class="track" aria-hidden="true"><span/></span>
    </button>
    <span class="copy">
      <b>{{label}}</b>
      <small>{{description}}</small>
    </span>
  </div>
</template>

<style scoped>
.switch-setting{display:grid;grid-template-columns:38px minmax(0,1fr);gap:10px;align-items:start;margin:7px 0}
button{display:grid;place-items:center;width:38px;height:26px;margin:-2px 0 0;padding:0;border:0;border-radius:999px;background:transparent;cursor:pointer}
button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.track{position:relative;display:block;width:34px;height:20px;border-radius:999px;background:#b6c1c7;transition:background .16s ease}
.track>span{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 3px #172b3938;transition:transform .16s ease}
button[aria-checked=true] .track{background:#078675}
button[aria-checked=true] .track>span{transform:translateX(14px)}
.copy{display:grid;gap:3px;min-width:0}
.copy b{font-size:13px;font-weight:600;color:#283d47}
.copy small{margin:0;color:#627682;font-size:12px;line-height:1.55}
.disabled .copy{opacity:.58}
button:disabled{cursor:default}
@media(prefers-reduced-motion:reduce){.track,.track>span{transition:none}}
</style>
