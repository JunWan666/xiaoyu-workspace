// store.js — JSON 文件存储：config.json + data/docs/<id>.json（无数据库）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import {publicRewriteRecord} from './core/rewrite-privacy.js';

const ROOT = process.env.XIAOYU_HOME || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_PATH = path.join(ROOT, 'config.json');
export const DOCS_DIR = path.join(ROOT, 'data', 'docs');
fs.mkdirSync(DOCS_DIR, { recursive: true });

// 无桌面部署没有本机设置页可领取密钥。仅在设置了网页访问码且未指定 API Key 时使用。
export function managedLanKey(){
  const file=path.join(ROOT,'data','lan-api.key');
  if(!fs.existsSync(file)){
    fs.writeFileSync(file,crypto.randomBytes(32).toString('base64url')+'\n',{flag:'wx',mode:0o600});
  }
  const key=fs.readFileSync(file,'utf8').trim();
  if(Buffer.byteLength(key)<32)throw Error('data/lan-api.key 的密钥长度不足，请重新生成或指定 XIAOYU_API_KEY。');
  return key;
}

// ---------- config ----------
export function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    const def = { port: 5678, channels: [] };
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(def, null, 2));
    return def;
  }
}
function writeJson(file, value) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), file===CONFIG_PATH?{mode:0o600}:undefined);
  fs.renameSync(temp, file);
}
export function saveConfig(cfg) {
  writeJson(CONFIG_PATH, cfg);
  return cfg;
}
export function getChannel(cfg, id) {
  return id ? cfg.channels.find(c => c.id === id) : cfg.channels.find(c => c.isDefault) || cfg.channels[0];
}

// ---------- docs ----------
export function newId() {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 8);
}
export function listDocs() {
  return fs
    .readdirSync(DOCS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try {
        const d = JSON.parse(fs.readFileSync(path.join(DOCS_DIR, f), 'utf8'));
        return { id: d.id, title: d.title, createdAt: d.createdAt, updatedAt: d.updatedAt || d.createdAt, mdMode: d.mdMode, versionCount: d.versions.length };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}
export function getDoc(id) {
  if (!/^[a-z0-9_-]+$/i.test(id)) return null;
  const p = path.join(DOCS_DIR, `${id}.json`);
  if (!fs.existsSync(p)) return null;
  const doc=JSON.parse(fs.readFileSync(p, 'utf8'));
  for(const version of doc.versions){
    if(version.humanize)version.humanize=publicRewriteRecord(version.humanize);
  }
  return doc;
}
export function saveDoc(doc) {
  doc.updatedAt = new Date().toISOString();
  writeJson(path.join(DOCS_DIR, `${doc.id}.json`), doc);
  return doc;
}
export function createDoc(title, text, mdMode = 'keep', scan = null) {
  const now = new Date().toISOString();
  const doc = {
    id: newId(),
    title: title || `文档 ${now.slice(0, 10)}`,
    createdAt: now,
    mdMode,
    versions: [
      {
        id: newId(),
        parentId: null,
        label: 'v1 原文',
        text,
        createdAt: now,
        scan,
        score: null,
        humanize: null,
      },
    ],
  };
  return saveDoc(doc);
}
export function addVersion(doc, { parentId, label, text, humanize = null, scan = null }) {
  const v = { id: newId(), parentId: parentId || null, label, text, createdAt: new Date().toISOString(), scan, score: null, humanize:publicRewriteRecord(humanize) };
  doc.versions.push(v);
  saveDoc(doc);
  return v;
}
export function getVersion(doc, vid) {
  return vid == null ? doc.versions.at(-1) : doc.versions.find(v => v.id === vid);
}
