<script setup>
import {computed,ref} from 'vue';
import {useRoute,useRouter} from 'vue-router';
import {Monitor,FileDiff,Wifi,Check,RotateCcw,Minus,Plus,Eye,ArrowDownUp,Type,ChartNoAxesColumn,LetterText,ChevronRight,ShieldCheck} from 'lucide-vue-next';
import WorkspacePage from '../WorkspacePage.vue';
import NetworkSettings from './NetworkSettings.vue';
import SecuritySettings from './SecuritySettings.vue';
import {loginRequired} from '../api.js';
import {editorDefaults} from '../useEditorPreferences.js';
import {estimateModes} from '../../../shared/rewrite.js';
import {notify} from '../ui.js';

const {workspace:w}=defineProps({workspace:Object});
defineEmits(['close']);
const prefs=w.preferences;
const route=useRoute(),router=useRouter();
const section=computed(()=>route.params.section||'editor'),network=ref(null),security=ref(null);
function selectSection(key){router.push(key==='editor'?'/settings':'/settings/'+key);}
const categories=[
  ['editor','编辑器',Monitor,'显示、并发与跟随'],
  ['result','改写与报告',FileDiff,'修订、排版与扫描'],
  ['network','局域网访问',Wifi,'网页与 API 连接'],
  ...(!w.remoteDesk?[['security','登录与安全',ShieldCheck,'账号与密钥']]:[]),
];
const sampleLines=['把视频转成文字稿','','想找视频里的某一句话，直接搜关键词就行。','','点一下搜索结果旁边的时间戳，就能回到视频里接着看。'];
const groups={
  editor:[
    ['正文显示',Type,[
      ['fontSize','正文字号','创作和校对页使用相同的字号。'],
      ['lineNumbers','显示行号','空行也计数，自动折行沿用同一行号。'],
      ['minimap','原文缩略图（Minimap）','在创作页或校对页拖动缩略图，快速定位到长文中的某一段。'],
    ]],
    ['改写与跟随',ArrowDownUp,[
      ['creationMode','文章创作并发',''],
      ['autoFollow','生成时自动跟随','整篇和单段改写都跟随光标，手动回看时暂停。'],
      ['linked','双栏联动','滚动原文或结果时，另一栏同步定位。'],
    ]],
  ],
  result:[
    ['改写结果',LetterText,[
      ['markChanges','默认结果视图','选择改写完成后优先显示的内容。'],
      ['showDeletions','显示删除内容','修订视图用红色删除线标出删去的文字。'],
      ['compact','去掉汉字和英文之间的空格','下次改写时生效，保留英文词组和代码内的空格。'],
    ]],
    ['扫描与报告',ChartNoAxesColumn,[
      ['reportColors','原文片段底色','显示 PDF 报告的分段颜色。关闭后仍可按报告定位。'],
      ['estimateMode','绿色占比估算','只影响本地扫描，PDF 中的分数保持不变。'],
    ]],
  ],
};
const changed=computed(()=>Object.keys(editorDefaults).some(k=>prefs[k]!==editorDefaults[k]));
const busy=computed(()=>!!network.value?.pending||!!security.value?.pending);
const executionHint=computed(()=>{
  if(!w.segmented)return '当前是五档模式，批次并发由改写参数控制。此设置在逐段模式下生效。';
  if(prefs.creationMode==='sequential')return '每次只处理一个片段，完成后再开始下一段，方便跟随阅读。';
  if(!w.channel)return '添加改写渠道后，实际并发受渠道容量限制。';
  return '每篇最多同时处理 '+w.creationSlots+' 个片段，仍按原文顺序显示。';
});
function updateLimit(event){
  const value=event.target.valueAsNumber;
  if(Number.isSafeInteger(value)&&value>=1)prefs.creationLimit=value;
}
defineExpose({busy});
function reset(){
  Object.assign(prefs,editorDefaults);
  notify('已恢复编辑器和改写偏好，访问设置保持不变');
}
</script>

<template>
  <WorkspacePage title="设置" :busy="busy" @back="$emit('close')">
    <div class="preferences">
      <nav aria-label="设置分类" class="categories">
        <div class="links">
          <div class="category-title">设置分类</div>
          <button v-for="[key,name,icon,hint] in categories" :key="key" :aria-label="name"
            :aria-pressed="section===key" aria-controls="settings-content" :disabled="busy" @click="selectSection(key)">
            <component :is="icon"/>
            <span>{{name}}<small>{{hint}}</small></span>
            <ChevronRight class="chevron" v-if="section===key" aria-hidden="true"/>
          </button>
        </div>
      </nav>
      <div class="settings-content" id="settings-content">
      <div class="panel" v-if="groups[section]">
        <div class="settings-list">
          <section v-for="[title,icon,items] in groups[section]" :key="title" :aria-label="title">
            <h2><component :is="icon"/>{{title}}</h2>
            <div v-for="[key,name,hint] in items" :key="key" class="row" :class="{wide:['estimateMode','markChanges','creationMode'].includes(key)}">
              <div>
                <label :for="'pref-'+key">{{name}}</label>
                <p :id="'hint-'+key">{{key==='creationMode'?executionHint:hint}}</p>
              </div>
              <div v-if="key==='fontSize'" class="size">
                <button :disabled="prefs.fontSize<=12" aria-label="减小字号" @click="prefs.fontSize--"><Minus/></button>
                <output id="pref-fontSize">{{prefs.fontSize}} px</output>
                <button :disabled="prefs.fontSize>=24" aria-label="增大字号" @click="prefs.fontSize++"><Plus/></button>
              </div>
              <div v-else-if="key==='creationMode'" class="execution">
                <select id="pref-creationMode" v-model="prefs.creationMode" aria-describedby="hint-creationMode">
                  <option value="sequential">顺序改写 · 1 路</option>
                  <option value="auto">自动并发</option>
                  <option value="custom">自定义并发</option>
                </select>
                <label v-if="prefs.creationMode==='custom'" class="limit">
                  <input type="number" min="1" step="1" required aria-label="每篇并发上限" :value="prefs.creationLimit"
                    @input="updateLimit" @change="$event.target.value=prefs.creationLimit"> 路
                </label>
              </div>
              <select v-else-if="key==='markChanges'" :id="'pref-'+key" v-model="prefs.markChanges" :aria-describedby="'hint-'+key">
                <option :value="true">修订</option><option :value="false">净稿</option>
              </select>
              <select v-else-if="key==='estimateMode'" :id="'pref-'+key" v-model="prefs.estimateMode" :aria-describedby="'hint-'+key">
                <option v-for="(mode,id) of estimateModes" :key="id" :value="id">{{mode.label}} · &lt; {{mode.threshold.toFixed(2)}}</option>
              </select>
              <input v-else :id="'pref-'+key" type="checkbox" role="switch" v-model="prefs[key]" :aria-describedby="'hint-'+key">
            </div>
          </section>
        </div>
        <aside>
          <h3><Eye/>{{section==='editor'?'正文预览':'结果预览'}}<span>{{section==='editor'?prefs.fontSize+'px':prefs.markChanges?'修订':'净稿'}}</span></h3>
          <div class="example" :style="{'--sample':prefs.fontSize+'px'}">
            <div class="sample-text">
              <template v-if="section==='editor'">
                <div v-for="(line,i) in sampleLines" :key="i">
                  <small v-if="prefs.lineNumbers" aria-hidden="true">{{i+1}}</small><span>{{line}}</span>
                </div>
              </template>
              <template v-else>
                <div><span>在{{prefs.compact?'B站':' B 站'}}看教程，<del v-if="prefs.markChanges&&prefs.showDeletions">需要反复拖动进度条</del><ins v-if="prefs.markChanges">搜一下字幕就能找到那一步</ins><template v-else>搜一下字幕就能找到那一步</template>。</span></div>
                <div/><div><span>找到关键词后，<del v-if="prefs.markChanges&&prefs.showDeletions">点击对应时间</del><ins v-if="prefs.markChanges">点一下旁边的时间戳</ins><template v-else>点一下旁边的时间戳</template>，就能接着看视频。</span></div>
              </template>
            </div>
            <div class="mini" v-if="section==='editor'&&prefs.minimap" aria-hidden="true"><i v-for="i in 50" :key="i" :style="{width:(45+i*33%55)+'%'}"/></div>
          </div>
          <p v-if="section==='editor'">字号、行号、缩略图和滚动联动也会应用到文章校对。</p>
          <p v-else>{{prefs.markChanges?'绿色为新增内容。'+(prefs.showDeletions?'红色删除线为删去的内容。':'已隐藏删去的内容。'):'净稿只显示修改后的正文。'}}</p>
          <div v-if="section==='editor'" class="capacity">
            <div>单篇创作 <b>{{w.channel&&w.segmented?w.creationSlots+' 路':w.segmented?'未配置':'五档模式'}}</b></div>
            <div>全部改写渠道 <b>{{w.channel?.slots||0}} 路</b></div>
            <p>单篇设置只影响创作页的逐段改写。批量改写和 API 仍按渠道容量分配。</p>
          </div>
        </aside>
      </div>
      <KeepAlive :key="loginRequired"><NetworkSettings v-if="section==='network'" ref="network" class="lan-panel" @security="selectSection('security')"/></KeepAlive>
      <SecuritySettings v-if="section==='security'" ref="security" class="lan-panel"/>
      <div v-if="groups[section]" class="pref-info">
        <span role="status" :class="{warning:!w.preferencesSaved}"><Check v-if="w.preferencesSaved"/>{{w.preferencesSaved?'偏好自动保存在此浏览器':'设置只在本次使用中生效'}}</span>
        <button title="恢复编辑器和改写偏好，不改变网络设置" :disabled="!changed" @click="reset"><RotateCcw/>恢复默认</button>
      </div>
      </div>
    </div>
  </WorkspacePage>
</template>

<style scoped>
.preferences{display:grid;grid-template-columns:clamp(196px,15vw,244px) minmax(0,1fr);width:100%;min-height:100%;
  background:white;border:1px solid #dfe8e9;border-radius:16px;box-shadow:0 3px 12px #224f5004}
.categories{min-width:0;background:#fbfcfd;border-right:1px solid var(--line);border-radius:16px 0 0 16px}
.links{position:sticky;top:0;display:flex;flex-direction:column;gap:8px;padding:26px 14px}
.category-title{font-size:13px;font-weight:600;color:#6b808d;margin:0 12px 6px}
.links button{justify-content:flex-start;align-items:flex-start;gap:11px;padding:14px 12px;min-height:48px;
  white-space:normal;text-align:left;color:#344b58;font-weight:600;border:0;border-radius:10px;font-size:15px}
.links button svg{margin-top:3px;width:18px;height:18px}
.links small{display:block;color:#6c818d;font-size:12px;font-weight:400;margin-top:3px}
.links [aria-pressed=true]{background:#e5f6f1;color:#007662}
.links [aria-pressed=true] small{color:#407d72}
.links button .chevron{width:15px;margin-left:auto}
.settings-content{display:flex;flex-direction:column;container-type:inline-size;min-width:0;
  --space:clamp(24px,2.4vw,48px)}
h2,h3,.row,.size,.pref-info,.pref-info span{display:flex;align-items:center}
.panel,.settings-content .lan-panel{display:grid;grid-template-columns:minmax(0,1.42fr) minmax(280px,1fr);
  gap:var(--space);align-items:start;padding:var(--space);flex:1}
.settings-list{min-width:0}
section+section{margin-top:clamp(18px,3.8vh,44px)}
h2,h3{margin:0;gap:9px;color:#213b44;font-size:17px;font-weight:650}
h2{padding-bottom:8px}h2 svg,h3 svg,.pref-info span svg{color:var(--accent)}
h2 svg{width:19px;height:19px}
.row{gap:15px;justify-content:space-between;padding:clamp(14px,2.1vh,28px) 0}
.row+.row{border-top:1px solid #eef2f3}
label{cursor:pointer;font-size:15px;font-weight:550}
p{font-size:13px;line-height:1.7;color:#627683;margin-top:4px}
input[type=checkbox]{appearance:none;flex:none;width:39px;height:22px;margin:0;padding:3px;border-radius:22px;background:#b8c5cb;cursor:pointer}
input:checked{background:var(--accent)}
input[type=checkbox]::before{content:'';display:block;width:16px;height:16px;border-radius:50%;background:white;box-shadow:0 1px 3px #0002}
input:checked::before{transform:translateX(17px)}
@media(prefers-reduced-motion:no-preference){input::before{transition:transform .15s}input{transition:background .15s}}
input:focus-visible,select:focus-visible{outline:3px solid #80d5c5;outline-offset:3px}
.size,select{flex:none;border:1px solid #d4dfe2;border-radius:9px;background:white;font-size:13px}
select{min-width:105px;padding:7px 8px;max-width:100%}
.size button{min-height:32px;padding:6px 8px}
.size svg{width:15px;height:15px}
.execution{display:grid;gap:8px;flex:none}
.limit{display:flex;align-items:center;justify-content:flex-end;gap:8px;font-size:13px;font-weight:400}
.limit input{width:92px;min-width:0;padding:5px 8px;border:1px solid #d4dfe2;border-radius:8px}
.capacity{border-top:1px solid #dce7e9;padding-top:14px;margin-top:18px}
.capacity div{display:flex;justify-content:space-between;align-items:center;font-size:13px;color:#425c68;margin-bottom:8px}
.capacity b{color:#067662;font-size:14px}
output{min-width:44px;text-align:center;font-variant-numeric:tabular-nums}
aside{background:#f5f8f9;border-radius:14px;padding:clamp(18px,1.6vw,32px);align-self:start;min-width:0}
h3{font-size:15px;font-weight:600}
h3 span{font-size:12px;margin-left:auto;color:#536b78;background:#fff;border:1px solid var(--line);padding:2px 8px;border-radius:6px;font-weight:500}
.example{display:flex;min-width:0;background:#fff;border-radius:10px;border:1px solid #e1eaeb;margin:16px 0 12px;overflow:hidden}
.sample-text{flex:1;padding:20px 16px;line-height:1.9;font-size:var(--sample);overflow-wrap:anywhere;min-width:0}
.sample-text>div{display:flex;gap:12px;min-height:1.9em}
.sample-text small{color:#82949d;font:12px/1 monospace;padding-top:calc(var(--sample)*.95 - 6px)}
.mini{width:clamp(32px,3vw,60px);background:#f9fbfb;border-left:1px solid #eff3f3;position:relative;padding:14px 5px;flex:none;contain:size;overflow:hidden}
.mini i{height:2px;display:block;margin:3px 0;background:#c9d8da}
.mini:before{content:'';position:absolute;inset:10px 0 auto;height:36%;background:#15967e1c;border-block:1px solid #15967e30}
ins{color:#067751;background:#d6f6e8;text-decoration:none}del{color:#bd4a3e;background:#ffe8e5}
.pref-info{border-top:1px solid #edf2f2;justify-content:space-between;padding:12px var(--space);color:#627980;font-size:13px}
.pref-info span{gap:6px}.pref-info .warning{color:#a45311}.pref-info button{font-size:13px}
@media(max-width:1100px){
  .preferences{grid-template-columns:154px minmax(0,1fr)}
  .links{padding-inline:9px}.links button{font-size:14px;padding-inline:9px;gap:7px}.links small{display:none}
}
@media(min-width:1101px) and (max-height:900px){
  .panel,.settings-content .lan-panel{padding-block:clamp(16px,2.7vh,24px)}
  section+section{margin-top:20px}
  .row{padding-block:clamp(10px,calc(5vh - 26px),18px)}
  .pref-info{padding-block:8px}
}
@media(max-width:680px){
  .preferences{grid-template-columns:minmax(0,1fr);grid-template-rows:auto 1fr}
  .categories{border-radius:16px 16px 0 0;border:0;border-bottom:1px solid var(--line)}
  .links{padding:8px;gap:2px;position:static}.category-title{display:none}
  .links button{padding:9px 12px;min-height:42px;gap:10px;align-items:center}.links button svg{margin:0}
}
@container(max-width:780px){
  .panel,.settings-content .lan-panel{grid-template-columns:minmax(0,1fr);padding:20px;gap:18px;align-content:start}
  .pref-info{padding-inline:16px}aside{padding:15px}
  label{font-size:14px}section+section{margin-top:18px}
}
@container(max-width:465px){
  .panel,.settings-content .lan-panel{padding:17px 14px}.row{gap:9px;padding:13px 0}.wide{align-items:flex-start;flex-direction:column}
  .pref-info{padding:8px;font-size:12px}.pref-info button{padding:4px;font-size:12px;gap:4px}
  .pref-info span svg{display:none}p{font-size:12px}h2{font-size:15px}select,.execution{width:100%}
}
</style>
