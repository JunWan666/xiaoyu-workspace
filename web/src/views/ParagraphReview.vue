<script setup>
import { computed, onMounted, ref } from 'vue';
import { Pencil, RefreshCw } from 'lucide-vue-next';
import Modal from '../Modal.vue';
import { revision } from '../revisions.js';

const {workspace:w, item} = defineProps({ workspace:Object, item:Object });
const emit = defineEmits(['close','done','rewrite']);
const result = w.result;
const span=result.humanize.unitRanges[item.paragraph-1];
const original = w.source.text.slice(...span.source);
const existing = result.text.slice(...span.output);
onMounted(()=>{
  if(item.editing){manual.value=existing;editing.value=true;}
});
const candidates = ref([...(item.candidates ?? [])]);
const index = ref(0), editing = ref(false), manual = ref(''), error = ref('');
const busy = ref(false);
const current = computed(()=>candidates.value[index.value]);
const draft = computed(()=>editing.value ? manual.value : current.value?.text ?? '');
const changes = computed(()=>revision(original,draft.value,true).ops);
const usable = computed(()=>draft.value.trim() && draft.value !== existing && !/\[\[MD_+\d+\]\]/.test(draft.value));


function edit() {
  manual.value = current.value?.text ?? existing;
  editing.value = true;
  error.value = '';
}
async function decide(keep = false) {
  if (busy.value) return;
  const action = keep ? 'keep' : editing.value || index.value >= (item.candidates?.length || 0) ? 'edit' : 'accept';
  busy.value = true;
  error.value = '';
  try {
    const data = await w.decideParagraph({
      paragraph:item.paragraph,scope:item.scope,action,index:index.value,text:action === 'edit' ? draft.value : undefined,
    });
    if (data) emit('done',data);
  } catch(e) { error.value=e.message; }
  finally { busy.value = false; }
}
</script>

<template>
  <Modal class="paragraph-review" :title="'处理第 ' + item.paragraph + ' 段'" :busy="busy" @close="emit('close')">
    <div class="fields">
      <div v-if="item.reason" class="reason">{{ item.reason }}，当前保留原文。</div>
      <section><b>原文</b><div class="prose original">{{ original }}</div></section>
      <section v-if="existing!==original"><b>当前结果</b><div class="prose">{{ existing }}</div></section>
      <section>
        <div class="inline tools">
          <b>{{ editing ? '手动修改' : '改写候选' }}</b>
          <select v-if="!editing && candidates.length > 1" v-model="index" :disabled="busy" aria-label="切换候选稿" @change="error = ''">
            <option v-for="(option,i) in candidates" :key="i" :value="i">{{ option.round }} · {{ i+1 }}</option>
          </select>
          <small v-else-if="!editing && current">{{ current.round }}</small>
          <span class="grow"></span>
          <button v-if="editing" @click="editing = false; error = ''" :disabled="busy">取消修改</button>
          <button v-else @click="edit" :disabled="busy"><Pencil />手动修改</button>
        </div>
        <textarea v-if="editing" v-model="manual" aria-label="手动修改段落" rows="5" :disabled="busy" spellcheck="false"></textarea>
        <div v-else-if="current" class="prose candidate">{{ current.text }}</div>
        <div v-else class="prose empty-candidate">{{ item.candidates ? '没有可显示的候选正文。' : '旧版本没有保存被退回的候选稿。' }}可手动修改，或只重写这一段。</div>
        <p v-if="!editing && current?.reason && current.reason !== item.reason">{{ current.round }}校验提示 · {{ current.reason }}</p>
        <p v-if="draft.includes('[[MD_')">还有未还原的标记，请手动修正后保存。</p>
      </section>
      <section v-if="draft && draft !== original">
        <b>修改对照</b>
        <div class="prose difference"><template v-for="(op,i) in changes" :key="i"><ins v-if="op.kind===1">{{ op.text }}</ins><del v-else-if="op.kind===-1">{{ op.text }}</del><span v-else>{{ op.text }}</span></template></div>
      </section>
      <div class="regenerate" v-if="!editing">
        <button class="secondary" :disabled="busy || !w.channel || w.dirty" @click="emit('rewrite',item.paragraph)"><RefreshCw />重写本段</button>
        <small>{{ w.channel ? '在正文中重写，通过校验后自动另存。' : '请先配置改写渠道。' }}</small>
      </div>
      <div v-if="error" class="message error" role="alert">{{ error }}</div>
      <small>请核对数值和格式。改动正文会另存新版本，{{ w.number(result) }} 的正文和检测记录保留。</small>
    </div>
    <footer>
      <button class="secondary" @click="decide(true)" :disabled="busy">{{ existing===original?'保留原文':'还原原文' }}</button>
      <button class="primary" @click="decide()" :disabled="busy || !usable">{{ editing ? '保存修改' : '采用改写' }}</button>
    </footer>
  </Modal>
</template>
<style scoped>
.paragraph-review { width:min(720px,94vw); }
.fields { gap:14px; padding:16px 24px; }
.reason { color:#885009; background:#fff6e6; padding:8px 12px; border-radius:8px; }
.prose { white-space:pre-wrap; line-height:1.85; overflow-wrap:anywhere; padding:10px 13px; border-radius:8px; margin-top:6px; }
.original,.empty-candidate { background:var(--bg); color:var(--text); }
.candidate { background:#eff9f6; }
.difference { padding:4px 0; }
ins { background:#d8f5e5; color:#006946; text-decoration:none; }
del { background:#fee2e1; color:#b22b29; }
.tools { flex-wrap:wrap; }
.tools select { font-size:13px; width:auto; max-width:100%; padding:4px 8px; }
.tools button,.regenerate button { padding:4px 8px; min-height:30px; color:var(--accent); }
.regenerate { display:flex; align-items:center; gap:10px; }
.regenerate small { min-width:0; }
@media(max-width:540px){ .fields { padding:12px 15px; gap:10px; } .regenerate { flex-wrap:wrap; } }
</style>
