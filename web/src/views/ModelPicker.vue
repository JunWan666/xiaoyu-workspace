<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { Check, ChevronDown, RefreshCw } from 'lucide-vue-next';

const model = defineModel({ type: String, default: '' });
const props = defineProps({ models: Array, loading: Boolean, disabled: Boolean, error: String });
defineEmits(['refresh']);
const input = ref(null);
const open = ref(false);
const active = ref(-1);
const filtering = ref(false);
const options = computed(() => {
  const q = filtering.value ? model.value.trim().toLowerCase() : '';
  const list = props.models || [];
  if (!q) return list;
  const top = [], other = [];
  for (const id of list) {
    const key = id.toLowerCase();
    if (key.startsWith(q)) top.push(id);
    else if (key.includes(q)) other.push(id);
  }
  return top.concat(other);
});
const visible = computed(() => open.value && props.models?.length > 0 && !props.loading);
function showAll() {
  filtering.value = false;
  active.value = -1;
  open.value = true;
}
function search(event) {
  model.value = event.target.value;
  filtering.value = true;
  active.value = -1;
  open.value = true;
}
function close() {
  open.value = false;
  active.value = -1;
}
function choose(id) {
  model.value = id;
  input.value.focus();
  close();
}
function keydown(event) {
  if (event.isComposing || !props.models?.length) return;
  if (event.key === 'Escape' && visible.value) {
    event.preventDefault();
    event.stopPropagation();
    close();
  } else if (event.key === 'Enter' && visible.value) {
    event.preventDefault();
    if (active.value >= 0) choose(options.value[active.value]);
    else if (filtering.value && options.value.length === 1) choose(options.value[0]);
    else close();
  } else if (['ArrowUp','ArrowDown'].includes(event.key)) {
    event.preventDefault();
    if (!visible.value) showAll();
    const n = options.value.length;
    if (!n) return;
    const previous = active.value < 0 && event.key === 'ArrowUp' ? 0 : active.value;
    active.value = (previous + (event.key === 'ArrowUp' ? -1 : 1) + n) % n;
    nextTick(() => document.getElementById('channel-model-' + active.value)?.scrollIntoView({ block: 'nearest' }));
  }
}
watch(() => props.models, async list => {
  close();
  if (!list?.length) return;
  await nextTick();
  input.value?.focus();
  input.value?.select();
  showAll();
});
</script>

<template>
  <div class="model-field">
    <label for="channel-model">模型名称</label>
    <div class="model-row">
      <div class="model-combo">
        <input ref="input" id="channel-model" :value="model" role="combobox" aria-autocomplete="list"
          :aria-expanded="visible" aria-controls="channel-models" autocomplete="off" spellcheck="false"
          :aria-activedescendant="visible && active >= 0 ? 'channel-model-' + active : undefined"
          placeholder="手动填写，或获取后搜索" :disabled="disabled" required
          @focus="showAll" @click="!open && showAll()" @blur="close" @input="search" @keydown="keydown">
        <ChevronDown v-if="models?.length" class="arrow" />
        <div v-if="visible" class="options" id="channel-models" role="listbox" aria-label="可用模型" @mousedown.prevent>
          <div v-for="(id,i) in options" :id="'channel-model-' + i" :key="id" :title="id"
            role="option" :aria-selected="id === model" :class="{ active: i === active }"
            @mousemove="active = i" @click="choose(id)">
            <span>{{ id }}</span><Check v-if="id === model" />
          </div>
          <p v-if="!options.length">没有匹配项，可直接使用输入的名称</p>
        </div>
      </div>
      <button type="button" class="secondary fetch" :disabled="loading || disabled" @click="$emit('refresh')">
        <RefreshCw :class="{ rotating: loading }" />{{ loading ? '获取中…' : models?.length ? '刷新列表' : '获取模型' }}
      </button>
    </div>
    <small v-if="error" class="failure" role="alert">{{ error }}</small>
    <small v-else-if="models" role="status">{{ models.length ? '已获取 ' + models.length + ' 个模型，可输入关键词筛选' : '没有可用模型，请手动输入名称' }}</small>
  </div>
</template>

<style scoped>
.model-field { display:grid; gap:7px; min-width:0; }
.model-row { display:flex; align-items:stretch; gap:8px; }
.model-combo { position:relative; flex:1; min-width:0; }
.model-combo #channel-model { padding-right:30px; }
.arrow { position:absolute; right:9px; top:13px; pointer-events:none; color:var(--muted); }
.options { position:absolute; z-index:3; left:0; top:calc(100% + 5px); width:100%; min-width:min(245px,82vw); padding:4px; max-height:min(194px,29dvh); overflow:auto; background:white; border:1px solid #cbded9; border-radius:10px; box-shadow:0 6px 22px #1d484121; }
.options [role=option] { display:flex; align-items:center; justify-content:space-between; cursor:pointer; padding:8px 10px; gap:8px; border-radius:6px; overflow-wrap:anywhere; }
.options [aria-selected=true] { color:var(--accent); font-weight:600; }
.options .active { background:var(--faint); }
.options p { margin:0; padding:8px; }
.fetch { padding-inline:12px; font-size:13px; }
.failure { color:#b93b33; }
.rotating { animation:spin 1s linear infinite; }
@media(max-width:420px) { .fetch { padding-inline:7px; gap:4px; } }
</style>
