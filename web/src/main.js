import { createApp } from 'vue';
import AccessGate from './AccessGate.vue';
import './style.css';
import { notify } from './ui.js';
import { migrateWorkspace } from './migrateWorkspace.js';
import {router} from './router.js';

try { migrateWorkspace(localStorage); } catch { /* 隐私模式下仍可使用内存草稿 */ }
const app = createApp(AccessGate);
app.config.errorHandler = err => {
  console.error(err);
  notify(err.message, true);
};
app.use(router);
router.isReady().then(()=>app.mount('#app'));
