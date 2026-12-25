// 页面、模型指令和成稿核对共用这一份规则。比例只供人工复核，不强制凑字。
export const levels = [
  {
    label: '轻度', unit: '字词校对',
    instruction: '只修错字、病句和明显重复，保留原句和标点习惯。',
    rules: [
      '逐句校对，只替换错误或重复的字词。没有明确问题时原句照录。',
      '保留主语、语气词和分句顺序，不换叙述角度，不拆句或并句。',
    ],
    sentencePolicy: 'same', maxRatio: 0.15,
  },
  {
    label: '适度', unit: '短语润色',
    instruction: '精简冗词，调整搭配和短语顺序，保留句子边界。',
    rules: [
      '去掉无信息的修饰词，改顺拗口的搭配和局部语序。允许修改短语及句内标点。',
      '原句与成稿逐句对应。保留句子的先后次序和主干，不拆句、不并句。',
    ],
    sentencePolicy: 'same', maxRatio: 0.35,
  },
  {
    label: '标准', unit: '句内改述',
    instruction: '调整句式和分句衔接，长句可拆开，短句各自保留。',
    rules: [
      '以一句为单位调整主谓结构、动词和分句衔接，减少生硬的重复。保留表达准确的短句。',
      '一个长句同时交代多个动作或条件时可以拆开。保留句序，不合并相邻原句。',
    ],
    sentencePolicy: 'split', maxRatio: 0.60,
  },
  {
    label: '深度', unit: '段内重组',
    instruction: '理顺段内的指代、分句和衔接，保留信息顺序。',
    rules: [
      '段内可以拆开长句、合并同义短句。衔接不清时，可以依据原文补足指代，理顺相关分句。',
      '按原有信息顺序写，保留每个独立事实。无需刻意替换近义词。',
    ],
    sentencePolicy: 'regroup',
  },
  {
    label: '极致', unit: '整段重述',
    instruction: '从事实重新组织重点段，保留因果和操作顺序。',
    rules: [
      '对包含多项信息的说明，先理清对象、事实、条件和结论，再组织整段表达。只换近义词或标点不算重述。',
      '可重排不影响含义的说明，拆分或合并句子。复核时间顺序、条件归属和因果，不能交换前后依赖的操作。',
    ],
    sentencePolicy: 'rebuild',
  },
];

export const defaultLevel = 3;

export const isDeepSeek = model => /(?:^|\/)deepseek-(?:v4(?:\.\d+)?(?:-flash|-pro)?|flash|chat)(?:$|[-:])/i.test(model ?? '');
export function batchLimit(model, preference) {
  if (Number.isInteger(preference) && preference >= 1 && preference <= 4) return preference;
  return isDeepSeek(model) ? 2 : 1;
}


// 提纲重写会重组句子，只在允许段内拆并的两个档位生效。
export function supportsOutline(genre, intensity, preset = 'base', strip = false) {
  return (genre === 'tutorial' || genre === 'article') && (intensity === 4 || intensity === 5)
    && preset === 'base' && !strip;
}
// 只筛选改动较少的说明段，和网页检测分数无关。
export const minorEditPercent = 8;
// 只用于自动匹配的 Markdown 教程极致档。版本记录保存当时的筛选条件。
export const tutorialRebuild = { change: 25, minHan: 30, retained: 80 };

export function ratioGuide(level) {
  return level.maxRatio != null ? '建议不超过 ' + Math.round(level.maxRatio * 100) + '%' : '不设最低比例';
}

export function editInstructions(level = defaultLevel, compact = true, genre, selection = false) {
  const item = levels[level - 1];
  if (!Number.isInteger(level) || !item) throw new RangeError('改写程度需要在 1 到 5 之间');
  const domain = {
    tutorial: '逐项保留步骤、命令、版本、路径、参数、端口、界面名称、前置条件与验证结果。保存、重启等简短操作也不能省略。保留数值及其单位，分清必需与可选，不要替换技术术语或编造实测经历。',
    novel: '保留人称、视角、人物关系、说话人、关键台词和剧情顺序。不添加对话、动作、动机或人物。',
    article: '保留作者立场、事实依据、限定范围和原有例子。不代作者补写个人经历。',
    essay: '保持原叙述视角、意象和时间线，不能另编回忆、对话或人名。',
  }[genre];
  return [
    '本次改写程度为' + item.label + '（' + item.unit + '）。下列规则决定可改动的范围，优先于模板中的风格建议。',
    ...item.rules,
    domain,
    genre === 'tutorial' && level >= 4 ? '重点处理操作和说明段，简短的图注、自然的经历和评价可保留原话。' : '已经通顺、具体的段落可原样保留，无须凑改动量。',
    '保留人称、事实、数字、否定和限制条件。段落逐一对应，保留原有顺序和 Markdown 层级。不添加标题或说明。',
    selection ? '只处理给定片段，不补写选区之外的开头或结尾。' : '',
    compact ? '汉字与英文名称之间不加空格，保留英文词组内部和代码所需的空格。' : '保留原有中英文间距习惯。',
    '只输出正文。',
  ].filter(Boolean).join('\n');
}

// 只替换同一行中汉字与拉丁字母的间隔。程序片段、链接和原有 Markdown 结构逐字透传。
const safeToken = /!?\[[^\]\n]*\](?:\((?:[^()\n]|\([^()\n]*\))*\)|\[[^\]\n]*\])|\x60+[^\x60\n]+\x60+|\[\[MD_+\d+\]\]|https?:\/\/[^\s<>，。！？]+|<[^>\n]+>|[\w.+-]+@[\w.-]+\.[a-z]+|(?:[A-Za-z]:[\\/]|\.{0,2}\/)[^\s，。！？]+/gi;
export function compactLine(line) {
  const edit = s => s.replace(/(?<=\p{Script=Han})[ \t]+(?=[a-z])|(?<=[a-z])[ \t]+(?=\p{Script=Han})/giu,'');
  let out = '', at = 0;
  for (const token of line.matchAll(safeToken)) {
    out += edit(line.slice(at,token.index)) + token[0];
    at = token.index + token[0].length;
  }
  return out + edit(line.slice(at));
}

export function compactProse(text) {
  let fence = null;
  return text.split(/(\r\n|\n|\r)/).map((line, i) => {
    if (i % 2) return line;
    const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})/u)?.[1];
    if (fence) {
      if (marker?.[0] === fence[0] && marker.length >= fence.length && !line.trim().slice(marker.length).trim()) fence = null;
      return line;
    }
    if (marker) fence = marker;
    if (marker || /^(?: {4}|\t|\s*(?:#{1,6}\s|>|\||<|\[[^\]]+\]:))/.test(line)) return line;
    return compactLine(line);
  }).join('');
}

// 0.50 对应上游仓库的分段判定，0.30 是工作台更保守的本地比较值。
export const estimateModes = {
  strict: { label: '严格', threshold: 0.30 },
  original: { label: '仓库原版', threshold: 0.50 },
};
export function greenShare(windows, mode) {
  const { threshold } = estimateModes[mode] || estimateModes.strict;
  const total = windows.reduce((sum,w) => sum+w.chars,0);
  if (!total) return null;
  const green = windows.reduce((sum,w)=>sum+(w.score<threshold?w.chars:0),0);
  return +(green/total*100).toFixed(2);
}

// 渠道用途由管理员指定，不依赖模型名称、文件类型或网络地址。
export function isRewriteChannel(channel) {
  return channel?.purpose==='rewrite';
}

// 各档控制可接受的正文改动比例，独立于渠道温度。7 档起只对少改或校验失败的段再试一次。
const segmentSampling = [
  [0.50,0.95,40,0.06,0.95,1.05,0.05,0.05],
  [0.60,0.95,40,0.06,0.92,1.05,0.05,0.05],
  [0.65,0.95,40,0.08,0.90,1.08,0.10,0.10],
  [0.70,0.95,40,0.08,0.85,1.08,0.10,0.10],
  [0.75,0.95,40,0.10,0.85,1.10,0.15,0.15],
  [0.80,0.98,40,0.10,0.80,1.10,0.15,0.15],
  [0.85,0.98,40,0.12,0.75,1.12,0.20,0.20],
  [0.90,0.98,40,0.10,0.75,1.12,0.20,0.20],
  [0.95,1.00,40,0.12,0.70,1.15,0.25,0.25],
  [1.00,1.00,40,0.15,0.65,1.15,0.30,0.30],
];
export const segmentLevels = [5,10,15,22,30,38,46,55,65,75].map((limit,i) => {
  const [temperature,top_p,top_k,min_p,typical_p,repeat_penalty,presence_penalty,frequency_penalty] = segmentSampling[i];
  return {
    limit, retryBelow:[0,0,0,0,0,0,5,8,12,16][i],
    label:['微调','轻度','轻改','润色','标准','改述','深入','深度','重述','极致'][i],
    temperature, top_p, top_k, min_p, typical_p, repeat_penalty,
    repeat_last_n:128, presence_penalty, frequency_penalty, max_tokens:350,
  };
});
export const segmentDefault = 5;

// 只在校验失败后使用保守采样，初稿及用户主动选择的自由改写仍按原档位生成。
export function segmentParams(strength,stage){
  const original=segmentLevels[strength-1];
  if(stage!=='recover')return original;
  const mild=segmentLevels[4];
  return {...(strength<5?original:mild),repeat_penalty:1.03,presence_penalty:0.03,frequency_penalty:0.03};
}

// 自由改写只临时覆盖各项偏好，关掉之后恢复原设置。
export function segmentChecks(values,assisted){
  const free=values?.free===true;
  return {free,numbers:!free && values?.numbers!==false,
    semantic:!free && !!assisted && values?.semantic!==false,
    ...(!free && assisted && values?.clarify===true ? {clarify:true} : {})};
}
