import { repositoryWindows } from './estimate.js';
// scan.js — 本地风格扫描引擎（逐窗风险 / 墙句 / 碎拍 / 高频短语）
// 零成本零网络。词库与 ps1 逐字一致；窗口网格 = 网页端 259 字段落网格。

const T1 = ['死死','瞬间','下一秒','下一息','猛地','径直','话音未落','刚落','居高临下','好整以暇','瞳孔骤缩','瞳孔骤然','鸦雀无声','落针可闻','空气仿佛','时间仿佛','如坠冰窖','戛然而止','一丝不易察觉','勾起一抹','透着一股','不是……而是','脸色铁青','感激涕零','提心吊胆','大马金刀','衣衫不整','欢欢喜喜','客客气气','自顾自'];
const T2 = ['指尖','摩挲','弯了弯嘴角','嘴角勾','轻笑','低笑','微微颔首','垂眸','抬眸','抿了抿唇','心里咯噔','下意识摸','看疯子似的','慢条斯理','字字诛心'];
const T3 = ['寒风','冷风','夜风','雨丝','细雨','月光','月色','夜色','光晕','烛火','灯影','微光','阴影','潮气','寒意','凉意','冰凉','滚烫','苍白','惨白','薄红','泛红','指腹','眼尾','眉梢','睫毛','喉结','锁骨','耳廓','脉搏'];
const T4 = ['坏了，','真是邪门','压根不是','根本不是','不对啊','难道','怎么会','怎么可能'];
const W = ['原本','本来','只当','寻思','盘算','亏我','说白了','说起来','算起来','算算工夫','估摸着','合着','敢情','犯不着','省得','按理说','毕竟','其实','果然','偏偏','压根','估计','谁能想到','谁成想'];
const TC = ['如下图','如图','首先','其次','然后','最后','综上','总结','值得注意','不仅','而且','可以轻松','一键','手把手','干货','踩坑','告别','拥抱','赋能','闭环','一站式','无论是','即可','就能','就可以','这样','接下来','接着','点击','进入','选择','查看','控制'];
const TC_CORE = ['如下图','如图','首先','其次','综上','值得注意','不仅','而且','可以轻松','一键','手把手','干货','踩坑','告别','拥抱','赋能','闭环','一站式'];
const WINDOW_LEN = 259; // 网页端段落网格

function countHits(text, words) {
  const hits = [];
  for (const w of words) {
    const re = new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
    const n = (text.match(re) || []).length;
    if (n > 0) hits.push({ word: w, n });
  }
  return hits;
}
const cjkLen = (s) => (s.match(/[一-鿿]/g) || []).length;

// 以等长空格遮住不参与统计的区域，保留原文 UTF-16 偏移以便点击定位。
export function stripToProse(text) {
  return text.replace(/^`{3}[^\n]*\n[\s\S]*?^`{3}[ \t]*\r?$|^~{3}[^\n]*\n[\s\S]*?^~{3}[ \t]*\r?$|!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)|^ {0,3}#{1,6}[ \t]+.*$|^[ \t]*>.*$|^\|.*\|$|\*\*|`[^`\n]*`|https?:\/\/[^\s，。！？）]+/gm,
    part => part.replace(/[^\r\n]/g, ' '));
}

/** 259 字窗口切分（段落优先对齐的近似：按句号边界回退到句号，再硬切） */
export function splitWindows(prose) {
  const sents = prose.split(/(?<=[。！？])/);
  const wins = [];
  let cur = '';
  let count = 0;
  for (const s of sents) {
    const n = cjkLen(s);
    if (count && count + n > WINDOW_LEN) {
      wins.push(cur);
      cur = '';
      count = 0;
    }
    for (const char of s) {
      if (/[一-鿿]/.test(char)) {
        if (count === WINDOW_LEN) {
          wins.push(cur);
          cur = '';
          count = 0;
        }
        count++;
      }
      cur += char;
    }
  }
  if (cjkLen(cur) > 0) wins.push(cur);
  return wins;
}

export function scan(text) {
  const prose = stripToProse(text);
  const cjkCount = cjkLen(prose);

  // ---- 节奏 ----
  const commas = (prose.match(/，/g) || []).length;
  const enumCom = (prose.match(/、/g) || []).length;
  const periods = (prose.match(/。/g) || []).length;
  const qmarks = (prose.match(/？/g) || []).length;
  const exclams = (prose.match(/！/g) || []).length;
  const cp = periods > 0 ? +(commas / periods).toFixed(2) : 0;
  const perPeriod = periods > 0 ? +(cjkCount / periods).toFixed(1) : 0;

  // 墙句（>90 字不打句号）/ 碎拍（4~7 字逗号段）
  const sentences = prose.split(/[。！？\r\n]/).filter((s) => cjkLen(s) > 0);
  const walls = sentences.filter((s) => cjkLen(s) > 90);
  const segs = prose.split(/[，、。！？\r\n]/).filter((s) => cjkLen(s) > 0);
  const clauses = [];
  for (const match of prose.matchAll(/[^，。！？；：,\.\!\?;:、“”‘’\r\n]+/g)) {
    const phrase = match[0].trim();
    const len = cjkLen(phrase);
    if (len <= 18) continue;
    const from = match.index + match[0].indexOf(phrase);
    clauses.push({ len, excerpt: phrase.replace(/\s+/g, ' ').slice(0, 65), range: [from, from + phrase.length] });
  }
  const choppy = segs.filter((s) => cjkLen(s) >= 4 && cjkLen(s) <= 7);

  // ---- 词库 ----
  const fullT1 = countHits(text, T1);
  const proseT1 = countHits(prose, T1);
  const proseT2 = countHits(prose, T2);
  const proseT3 = countHits(prose, T3);
  const proseT4 = countHits(prose, T4);
  const proseW = countHits(prose, W);
  const proseTC = countHits(prose, TC);
  const wTotal = proseW.reduce((a, h) => a + h.n, 0);
  const wDensity = cjkCount > 0 ? +(wTotal / (cjkCount / 100)).toFixed(2) : 0;
  const tcCore = proseTC.filter((h) => TC_CORE.includes(h.word)).reduce((a, h) => a + h.n, 0);

  // ---- 结构 ----
  const structure = {
    codeBlocks: Math.floor((text.match(/```/g) || []).length / 2),
    images: (text.match(/!\[/g) || []).length,
    tableRows: (text.match(/^\|/gm) || []).length,
    headings: (text.match(/^#{1,6}\s/gm) || []).length,
    boldPairs: Math.floor((text.match(/\*\*/g) || []).length / 2),
  };

  // ---- 高频短语（rep60 近似：滑窗 2~4 字 CJK n-gram，出现 ≥3 次，同计数去短留长）----
  const flat = prose.replace(/\s+/g, '');
  const ngram = {};
  for (let len = 2; len <= 4; len++) {
    for (let i = 0; i + len <= flat.length; i++) {
      const g = flat.slice(i, i + len);
      if (!/^[一-鿿]+$/.test(g)) continue;
      ngram[g] = (ngram[g] || 0) + 1;
    }
  }
  const sorted = Object.entries(ngram).filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length);
  const kept = [];
  for (const [w, n] of sorted) {
    if (kept.some(([k]) => k.includes(w) && ngram[k] === n)) continue;
    kept.push([w, n]);
    if (kept.length >= 12) break;
  }
  const rep60 = kept.map(([word, n]) => ({ word, n }));

  // ---- 逐窗风险预览（启发式：违规计数 0=绿 1-2=黄 ≥3=红）----
  let start = 0;
  let offset = 0;
  const windows = splitWindows(prose).map((w, i) => {
    const wc = cjkLen(w);
    const wp = (w.match(/。/g) || []).length;
    const wcommas = (w.match(/，/g) || []).length;
    const wcp = wp > 0 ? wcommas / wp : 0;
    const wpp = wp > 0 ? wc / wp : 0;
    const flags = [];
    if (w.split(/[。！？\r\n]/).some(s => cjkLen(s) > 90)) flags.push('单句超过 90 字');
    if (wp > 0 && (wpp < 20 || wpp > 70)) flags.push(`字/句${wpp.toFixed(0)}`);
    if (wp > 0 && (wcp < 1.5 || wcp > 5)) flags.push('c/p');
    const wHits = countHits(w, [...T1, ...T3, ...T4]).length;
    if (wHits >= 2) flags.push(`触发词${wHits}`);
    const ww = countHits(w, W).reduce((a, h) => a + h.n, 0);
    if (wc > 0 && ww / (wc / 100) > 3) flags.push('W过密');
    if (wc > 0 && ww / (wc / 100) < 0.5 && wc > 100) flags.push('W偏少');
    const range = [offset + w.search(/\S/), offset + w.trimEnd().length];
    const window = { order: i + 1, start, range, len: wc, cp: +wcp.toFixed(2), perPeriod: +wpp.toFixed(1), flags, level: flags.length === 0 ? 'green' : flags.length <= 2 ? 'yellow' : 'red' };
    start += wc;
    offset += w.length;
    return window;
  });

  return {
    schema: 4,
    estimates: repositoryWindows(text),
    scale: { fullChars: [...text].length, proseCjk: cjkCount, proseChars: [...prose.replace(/\s/g, '')].length },
    cadence: { commas, enumCom, periods, qmarks, exclams, cp, perPeriod, walls: walls.length, wallSamples: walls.slice(0, 3).map(s => s.trim().slice(0, 40)), choppy: choppy.length, longClauseCount: clauses.length, over24: clauses.filter(c => c.len > 24).length, longClauses: clauses.slice(0, 50) },
    lexicon: { T1full: fullT1, T1: proseT1, T2: proseT2, T3: proseT3, T4: proseT4, W: proseW, wTotal, wDensity, TC: proseTC, tcCore },
    structure,
    rep60,
    windows,
    bands: { cp: [2.0, 4.2], perPeriod: [25, 60], wDensity: [0.8, 2.2] },
  };
}
