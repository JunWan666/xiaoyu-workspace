import {ref} from 'vue';

export const remoteDesk=ref(false);
export const locked=ref(false);
export const loginRequired=ref(false);
export const setupRequired=ref(false);

async function request(url, method = 'GET', body, signal) {
  const response = await fetch('/api' + url, {
    method, signal,
    headers: { ...(body===undefined?{}:{'Content-Type':'application/json'}) },
    body: JSON.stringify(body),
  });
  if (response.ok && response.headers.get('content-type')?.includes('text/event-stream')) return response;
  if (response.status === 404 && (url === '/channels/models' || url === '/channels/test')) {
    throw new Error('工作台没有找到本地渠道接口，请刷新页面并确认 5678 上的服务已更新');
  }
  const data = await response.json().catch(() => { throw new Error('服务响应异常，请确认后端已启动'); });
  if(data?.code==='DESK_LOCKED'){
    loginRequired.value=!!data.loginRequired;
    setupRequired.value=!!data.setupRequired;
    locked.value=true;
  }
  if (!response.ok || (data?.error && data.ok === undefined)) {
    throw Object.assign(new Error(data?.error?.message || data?.error || data?.message || '请求失败'),{status:response.status});
  }
  return data;
}

async function readStream(res,onEvent) {
  if (!res?.body) throw new Error('服务没有返回内容');
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw new Error('连接中断，未收到完整结果');
      buf += value;
      const blocks = buf.split(/\r?\n\r?\n/);
      buf = blocks.pop();
      for (const block of blocks) {
        const event = block.match(/^event: *(.*)$/m)?.[1];
        const dataLine = block.match(/^data: *(.*)$/m)?.[1];
        if (!dataLine) continue;
        const data = JSON.parse(dataLine);
        if (event === 'error') throw new Error(data.message);
        if (event === 'done') return data;
        onEvent(event, data);
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

export const api = {
  access:()=>request('/access'),
  login:credentials=>request('/access/login','POST',credentials),
  setup:credentials=>request('/access/setup','POST',{...credentials,returnKey:false}),
  auth:()=>request('/access/auth'),
  updateAuth:values=>request('/access/auth','PUT',{...values,returnKey:false}),
  copyApiKey:(currentPassword,existingKey,signal)=>request('/access/auth','PUT',{action:'copy',currentPassword,existingKey},signal),
  logout:()=>request('/access/logout','POST',{}),
  network:()=>request('/access/settings'),
  updateNetwork:values=>request('/access/settings','PUT',values),
  channelStatus: () => request('/channels/status'),
  async proofread(body,signal,onEvent){
    const response=await request('/proofread','POST',{...body,stream:!!onEvent},signal);
    return onEvent && response.body ? readStream(response,onEvent) : response;
  },
  async rephraseIssue(body,signal,onEvent){
    const response=await request('/proofread/rephrase','POST',{...body,stream:true},signal);
    return readStream(response,onEvent);
  },
  presets: () => request('/presets'),
  genres: () => request('/genres'),
  channels: () => request('/channels'),
  saveChannel: ch => request('/channels' + (ch.id ? '/' + ch.id : ''), ch.id ? 'PUT' : 'POST', ch),
  delChannel: id => request('/channels/' + id, 'DELETE'),
  listModels: (draft, signal) => request('/channels/models', 'POST', draft, signal),
  readSlots: (draft, signal) => request('/channels/slots','POST',draft,signal),
  testDraft: (draft, signal) => request('/channels/test', 'POST', draft, signal),
  testChannel: id => request('/channels/' + id + '/test', 'POST', {}),
  docs: () => request('/docs'),
  managedTasks:(filters,signal)=>request('/admin/tasks?'+new URLSearchParams(filters),'GET',undefined,signal),
  managedTask:(id,signal)=>request('/admin/tasks/'+encodeURIComponent(id),'GET',undefined,signal),
  managedItem:(id,index,signal)=>request('/admin/tasks/'+encodeURIComponent(id)+'/items/'+index,'GET',undefined,signal),
  managedResults:id=>request('/admin/tasks/'+encodeURIComponent(id)+'/results'),
  cancelTask:id=>request('/admin/tasks/'+encodeURIComponent(id)+'/cancel','POST',{}),
  retryTask:id=>request('/admin/tasks/'+encodeURIComponent(id)+'/retry','POST',{}),
  removeTasks:ids=>request('/admin/tasks/remove','POST',{ids}),
  submitBatch:body=>request('/batch/tasks','POST',body),
  batchStatus:(id,signal)=>request('/batch/tasks/'+encodeURIComponent(id),'GET',undefined,signal),
  batchItem:id=>request('/batch/tasks/items/'+encodeURIComponent(id)),
  cancelBatch:id=>request('/batch/tasks/'+encodeURIComponent(id)+'/cancel','POST',{}),
  retryBatch:id=>request('/batch/tasks/'+encodeURIComponent(id)+'/retry','POST',{}),
  async batchEvents(id,onEvent,signal){
    const res=await request('/batch/tasks/'+encodeURIComponent(id)+'/events','GET',undefined,signal);
    return readStream(res,onEvent);
  },
  doc: (id,signal) => request('/docs/' + id,'GET',undefined,signal),
  createDoc: b => request('/docs', 'POST', b),
  rename: (id, title) => request('/docs/' + id, 'PATCH', { title }),
  delDoc: id => request('/docs/' + id, 'DELETE'),
  scan: (id, versionId) => request('/docs/' + id + '/scan', 'POST', { versionId }),
  genre: (id, vid) => request('/docs/' + id + '/genre?versionId=' + vid),
  addVersion: (id, b) => request('/docs/' + id + '/versions', 'POST', b),
  report: (id,vid,segments) => request('/docs/' + id + '/versions/' + vid + '/report', 'PUT', { segments }),
  paragraph: (id,vid,values,signal) => request('/docs/' + id + '/versions/' + vid + '/paragraph', 'POST', values, signal),
  score: (id, vid, values) => request('/docs/' + id + '/versions/' + vid + '/score', 'POST', values),
  diff: (id, from, to) => request('/docs/' + id + '/diff?from=' + from + '&to=' + to),
  async humanizeStream(id, body, onEvent, signal) {
    const res = await request('/docs/' + id + '/humanize', 'POST', body, signal);
    return readStream(res,onEvent);
  },
  async paragraphStream(id,vid,values,onPreview,signal,onSpeed,onReview) {
    const res=await api.paragraph(id,vid,{...values,action:'suggest',stream:true},signal);
    return readStream(res,(event,data)=>{
      if(event==='preview')onPreview(data.partial);
      if(event==='review')onReview?.(data.stage);
      if(event==='speed')onSpeed?.(data);
    });
  },
};
