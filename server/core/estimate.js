// Local port of the Gen-2 estimate in the microscope project by hanyyyou, commit
// 6d24a058f1f95ce5aefb1efb6a23bca79f4b85e6. See LICENSE-microscope.txt.
// This code does not contact the detector. The strict threshold is our own.
const rx = {
  NOUN_DI: /(地上|地下|地面|地方|地板|地毯|地砖|地窖|地步|地界|地狱|地位|地盘|地道|地图|地址|土地|天地|质地|余地|境地|田地|绝地|领地|原地|外地|墓地|工地|草地|雪地|场地|空地|平地|荒地|死地|倒地|落地|跪地|在地|撑地|满地|一地|扫地|擦地|种地|背地|暗地|特地|外地人|本地|铺天盖地|欢天喜地|顶天立地|天经地义|昏天暗地|天不怕地不怕|死心塌地|是非地|席地|异地|驻地|边地|腹地|封地)/g,
  LEXICAL_DEI: /(觉得|记得|认得|懂得|舍不得|舍得|来得及|来不及|顾不得|怪不得|怨不得|巴不得|恨不得|不见得|免得|省得|值得|难得|犯得着|只得|非得|总得|还得|也得|都得|不得)/g,
  T1_CLICHE_AND_IDIOM: /(死死|瞬间|下一秒|下一息|猛地|猛的|径直|话音未落|话音刚落|话音落地|居高临下|好整以暇|瞳孔骤缩|鸦雀无声|落针可闻|空气仿佛|时间仿佛|泛起一[丝抹层]|勾起一抹|透着一股|不是[^，。！？\n]{1,12}而是|如坠冰窖|戛然而止|一丝不易察觉|血色.{0,4}退(?:干净|尽)|手腕猛[地的]一抖|眼里最后一点温度|蹭过.{0,4}湿意|热气擦着.{0,4}耳廓|卸了.{0,4}咬合力|抖开往桌上一倒|白花花的面粉洒在|看着刺眼极了|脸色铁青|感激涕零|九霄云外|大马金刀|提心吊胆|衣衫不整|自顾自地|欢欢喜喜地|像泼了盆冷水)/g,
  SYMMETRIC_PARALLEL: /(拿我当[^，。！？\n]{1,6}，[^，。！？\n]{0,4}把我当[^，。！？\n]{1,6}|每一口[^，。！？\n]{1,4}，每一口[^，。！？\n]{1,4}|要你死，[^，。！？\n]{1,6}要你活)/g,
  T2_STAGE_MICRO: /(拿指尖(?:敲|点|摩挲)|指尖(?:轻敲|点点|划过)|拍了拍指尖|手指头慢慢蜷|弯了弯嘴角|嘴角.{0,4}(?:勾|弯|扬|扯)|轻笑了一声|低笑了一声|微微颔首|垂眸|抬眸|睫毛都没抬|抿了抿唇|心里(?:头)?咯噔|下意识(?:摸|捂|攥|退)|往后退了半步|扶着桌[子沿]|看疯子似的|跟看.{0,3}笑话似的|气[得的]浑身直发抖|气[得的]嗓子眼直发紧|低头往桌上一瞄|跟平时闲聊没两样|像在聊家常|慢条斯理|字字诛心)/g,
  DI_COLON_TEMPLATE: /[\u4e00-\u9fff]{2,4}地[\u4e00-\u9fff]{1,4}：“/g,
  T3_WEATHER_CAM: /(白气|炭盆|寒风|冷风|夜风|雨丝|细雨|风雪|雪花|月光|月色|夜色|光晕|烛火|灯影|微光|阴影|闷雷|惊雷|闪电|火折子|潮气|寒意|冷意|凉意|湿冷|冰凉|滚烫|苍白|惨白|薄红|泛红|指腹|眼尾|眉梢|睫毛|喉结|耳廓|脉搏|血腥味|血印)/g,
  HUM_SLOP: /(坏了，[^。！？\n]{2,22}[啊呀呢][！!]|奇怪，[^。！？\n]{2,30}真是吓死个人了[！!]|说起来真是邪门|真邪门，|(?:压根|根本|从来)不是[^，。！？\n]{1,12}，(?:居然|反倒|偏偏|分明)是[^，。！？\n]{1,15}[！!]|哑火了)/g,
  INC_PLOT_HOLE_Q: /((?:不对啊|这怎么可能[^，。！？\n]{0,4})，[^。！？\n]{10,55}怎么(?:一进|进了|才|让.{1,6}拖进)[^。！？\n]{2,25}(?:全招|招光|招了|全卖|抖落)[^。！？\n]*[？?])/g,
  QUESTION_PERIOD_BUG: /(不是[^。！？\n]{2,35}吗。|怎么[^。！？\n]{2,25}吗。|难道[^。！？\n]{2,25}吗。)/g,
  IRONIC_SINGLE_QUOTE: /(‘好[^’\n]{1,5}’|‘喜[^’\n]{1,4}’|‘孝[^’\n]{1,4}’|‘规矩’|‘体面’|‘疼人’|‘贤惠’|‘本分’)/g,
  SUBJ_COLLISION_BUG: /(?:(小丫鬟|老嬷嬷|小厮|婆子|护院)[^，。！？\n]{1,6}，[^，。！？\n]{0,4}\1|敬茶，给[^，。！？\n]{1,6}泡的茶)/g,
  W_SHIELD_CALC: /(原本|本来|只当|寻思|总寻思|盘算|白盘算|亏我|说白了|说起来|算起来|算算工夫|估摸着|合着|敢情|犯不着|省得|按理说|毕竟|其实|果然|偏偏|压根|估计|谁能想到|犯嘀咕)/g,
};

const length = s => Array.from(s).length;
const hits = (s, pattern) => (s.match(pattern) || []).length;
const han = s => hits(s, /[一-鿿]/g);
const mean = values => values.reduce((n, v) => n + v, 0) / values.length;

function estimate(lines) {
  const prose = lines.filter(p => !/^(\d+|-+|\.+|…+)$/.test(p));
  const paragraphs = prose.length ? prose : lines;
  const text = paragraphs.join('\n');
  const flat = text.replace(/[^一-鿿]/g,'');
  const k = Math.max(flat.length,1) / 1000;
  const narrative = text.replace(/“[^”]*”|“[^”]*$|^[^“]*”/gm, '');
  const nk = Math.max(0.05,han(narrative)/1000);
  const cp = hits(text, /[，,]/g) / Math.max(1,hits(text,/。/g));
  const di = Math.max(0,hits(text,/地/g) - hits(text,rx.NOUN_DI));
  const dei = Math.max(0,hits(text,/得/g) - hits(text,rx.LEXICAL_DEI));
  const modal = hits(narrative,/[呢啊吧吗呗呀嘛啦哦哇]/g) / nk;
  const pronoun = hits(narrative,/[他她它]/g) / nk;
  const clauses = text.split(/[，。！？；：,.!?;:“”\n]+/).map(han).filter(Boolean);
  const avg = mean(clauses);
  const cv = clauses.length>1 ? Math.sqrt(mean(clauses.map(n => (n-avg)**2))) / avg : 0.35;
  const longest = narrative.split(/[。！？\n]+/).reduce((max,s) => Math.max(max,han(s)),0);
  let single=0, mid=0;
  for (const p of paragraphs) {
    if (!/[“”，]/.test(p)) single++;
    const quotes = [...p.matchAll(/“[^”]*”/g)];
    if (quotes.some((m,i) => i > 0 && !['','，','、'].includes(p.slice(quotes[i-1].index + quotes[i-1][0].length, m.index).trim()))) mid++;
  }
  const repeated = [];
  for(let i=0;i<Math.max(1,flat.length-60);i+=15) {
    const span = flat.slice(i,i+60);
    if (span.length<20) continue;
    const pairs = new Set();
    for (let j=1;j<span.length;j++) pairs.add(span.slice(j-1,j+1));
    repeated.push((1-pairs.size/(span.length-1))*100);
  }
  const rep = repeated.length ? mean(repeated) : 3;
  const t1 = (hits(text,rx.T1_CLICHE_AND_IDIOM)+hits(text,rx.SYMMETRIC_PARALLEL))/k;
  const t2 = hits(text,rx.T2_STAGE_MICRO)/k;
  const t3 = hits(text,rx.T3_WEATHER_CAM)/k;
  const w = hits(text,rx.W_SHIELD_CALC)/k;
  const colon = hits(text,rx.DI_COLON_TEMPLATE);
  const base = 0.135
    + ((di+dei)/k >= 1.5 ? 0.065*Math.max(0,cp-6.1) : 0)
    + 0.004*Math.max(0,longest-85) + (colon>=2 ? 0.09*colon : 0)
    + 0.028*t1 + 0.014*Math.max(0,t3-2) + 0.048*Math.max(0,2.5-rep)
    + 0.004*Math.max(0,pronoun-18) + 0.22*Math.max(0,0.28-cv)
    - 0.0045*Math.min(w,24) - 0.003*Math.min(modal,8);
  const risk = base + 0.022*Math.max(0,t2-1.5) + 0.025*Math.max(0,t3-1.2)
    + 0.15*hits(text,rx.HUM_SLOP) + 0.18*hits(narrative,rx.INC_PLOT_HOLE_Q)
    + 0.14*(hits(text,rx.QUESTION_PERIOD_BUG)+hits(text,rx.IRONIC_SINGLE_QUOTE)+hits(text,rx.SUBJ_COLLISION_BUG))
    + 0.09*Math.max(0,mid-1) + 0.26*Math.max(0,single/paragraphs.length-0.10);
  return Math.max(0.01,Math.min(0.995,risk));
}

export function repositoryWindows(raw) {
  if (!han(raw)) return [];
  const windows = [];
  let current = null;
  for (const m of raw.matchAll(/[^\r\n]+/g)) {
    const line=m[0].trim();
    if (!line) continue;
    const first=m.index + m[0].indexOf(line);
    current ??= { range:[first,first], lines:[], chars:0 };
    current.range[1]=first + line.length;
    current.lines.push(line);
    if (!['......','……'].includes(line)) current.chars+=length(line)+(/^(\d+|-+)$/.test(line)?0:2);
    if (current.chars>=259) { windows.push(current); current=null; }
  }
  if (current) {
    const last=windows.at(-1);
    if (!last) { current.chars=Math.max(current.chars,1); windows.push(current); }
    else {
      last.lines=last.lines.concat(current.lines);
      last.range[1]=current.range[1];
      last.chars+=current.chars;
    }
  }
  const pairs=windows.slice(1).map((next,i)=>estimate(windows[i].lines.concat(next.lines)));
  return windows.map(({lines,chars,range},i)=>{
    const score = windows.length===1 ? estimate(lines) : i===0 ? pairs[0] :
      i===windows.length-1 ? pairs[i-1] : (pairs[i-1]+pairs[i])/2;
    return {chars,range,score};
  });
}
