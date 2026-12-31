"use strict";
// FANZA購入履歴のクライアントサイド解析モジュール
// セキュリティ方針: ユーザー入力HTMLは template でのみ解析し、実DOMには一切挿入しない。

const STAMPS = ["滅", "浄", "払", "消", "悟", "空"];

function makeId(seedText = "") {
  const rand = Math.random().toString(36).slice(2, 8);
  const hash = Math.abs(
    Array.from(seedText).reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 0)
  ).toString(36);
  return `bn_${Date.now().toString(36)}_${hash}_${rand}`;
}

const MAX_PRICE = 100000000;
function normalizePrice(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.min(MAX_PRICE, Math.max(0, Math.round(raw)));
  }
  const str = String(raw ?? "")
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[,，、\s]/g, "")
    .replace(/−/g, "-");
  if (/^[-¥\\]*-/.test(str)) return 0;
  const m = str.match(/(\d+)/);
  if (!m) return 0;
  const val = parseInt(m[1], 10);
  return Number.isFinite(val) ? Math.min(MAX_PRICE, Math.max(0, val)) : 0;
}

function normalizeDate(raw) {
  const s = String(raw ?? "")
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .trim();
  if (!s) return "";
  const m = s.match(/(\d{4})[\/年.\-\s](\d{1,2})[\/月.\-\s](\d{1,2})/);
  if (!m) return "";
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return "";
  return `${m[1]}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function sanitizeTitle(raw) {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

function extractWorkCode(raw) {
  const m = String(raw ?? "").toUpperCase().match(/\b(D_\d{4,10})\b/);
  return m ? m[1] : "";
}

function normalizeItem(input, fallbackIndex = 0) {
  if (!input || typeof input !== "object") return null;
  const title = sanitizeTitle(
    input.title ?? input.work_name ?? input.workName ?? input.name ?? ""
  );
  if (!title) return null;

  const price = normalizePrice(
    input.price ?? input.work_price ?? input.workPrice ?? input.amount ?? 0
  );
  const date = normalizeDate(
    input.date ?? input.buyDate ?? input.buy_date ?? input.purchaseDate ?? ""
  );
  const code = extractWorkCode(
    input.code ?? input.id ?? input.workId ?? input.url ?? input.link ?? title
  );
  const circle = sanitizeTitle(input.circle ?? input.maker ?? "");
  const genre = sanitizeTitle(input.genre ?? input.category ?? "");
  const rawTime = typeof input.time === "string" ? input.time.trim() : "";
  const time = /^\d{1,2}:\d{2}$/.test(rawTime) ? rawTime.padStart(5, "0") : "";
  const stamp =
    typeof input.stamp === "string" && STAMPS.includes(input.stamp)
      ? input.stamp
      : STAMPS[fallbackIndex % STAMPS.length];
  const rawPurifiedAt = typeof input.purifiedAt === "string" ? input.purifiedAt.trim() : "";
  const purifiedAt =
    rawPurifiedAt.length <= 40 && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(rawPurifiedAt)
      ? rawPurifiedAt
      : "";

  return {
    id: makeId(`${code}_${date}_${time}_${title}_${fallbackIndex}`),
    title,
    price,
    date,
    time,
    code,
    circle,
    genre,
    purified: Boolean(input.purified),
    purifiedAt,
    stamp,
  };
}

function parseJson(rawText) {
  const parsed = JSON.parse(rawText);
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.items)
      ? parsed.items
      : Array.isArray(parsed?.works)
        ? parsed.works
        : Array.isArray(parsed?.data)
          ? parsed.data
          : null;
  if (!list) return [];
  return list.map((entry, idx) => normalizeItem(entry, idx)).filter(Boolean);
}

function splitDelimitedLine(line, delimiter) {
  const result = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function filterItemsByYear(items, yearFilter) {
  if (!yearFilter || yearFilter === "all") return items;
  return items.filter((item) => !item.date || item.date.startsWith(`${yearFilter}-`));
}


const datePattern = /(?:19|20)\d\d[年./-]\d{1,2}[月./-]\d{1,2}日?/;
const yenPattern = /(?:[¥￥]\s*[\d,]+|[\d,]+\s*(?:円|ポイント|pt\b)|無料)/i;
const fanPattern = /FANZA|同人|D_\d{4,}/i;
function fanzaOrders(raw){
  const lines=raw.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const items=[];
  let orders=0,other=0,missing=0,withoutPaid=0,omitted=0;
  const blocks=[];
  for(const line of lines){
    const match=line.match(/^(\d{4}\/\d{1,2}\/\d{1,2})(?:\s+(.*))?$/);
    if(match)blocks.push({date:match[1],body:match[2]?[match[2]]:[]});
    else if(blocks.length)blocks.at(-1).body.push(line);
  }
  if(!blocks.length||!(/日付\s+内容\s+合計金額\s+お支払い方法/.test(raw)||blocks.some(b=>/^デジタルコンテンツ配信(?:\s|$)/.test(b.body[0]))))return null;
  for(const {date,body} of blocks){
    if(!/^デジタルコンテンツ配信(?:\s|$)/.test(body[0])){other++;continue}
    const group=[];
    let paid=null,details=true;
    for(const line of body.slice(1)){
      if(/^お支払い?内訳/.test(line))details=false;
      const amount=line.normalize('NFKC').match(/^お支払い?金額\s*[:¥]?\s*([\d,]+)\s*円/);
      if(amount){paid=normalizePrice(amount[1]);details=false}
      if(!details)continue;
      const m=line.match(/^(.+?)\s+[\d０-９]+\s*個\s+([\d０-９,，]+)\s*円\s*$/u);
      if(m)group.push({title:m[1],base:normalizePrice(m[2])});
      else if(/個\s/.test(line))omitted++;
    }
    if(!group.length){missing++;continue}
    orders++;
    const total=group.reduce((s,g)=>s+g.base,0);
    if(paid===null||paid>total){withoutPaid++;paid=total}
    let acc=0,allocated=0;
    for(const {title,base} of group){
      acc+=base;
      const next=total?Math.round(acc*paid/total):0;
      const item=normalizeItem({title,date,price:next-allocated},items.length);
      allocated=next;
      if(item)items.push({...item,base,suggested:true});
    }
  }
  const info=orders+'決済から'+items.length+'作品を抽出。月額など対象外 '+other+'件。'+
    (missing?'未展開または読取不可 '+missing+'件。明細を展開して再コピーしてください。':'')+
    (omitted?'読取不可 '+omitted+'行。':'')+
    (withoutPaid?'支払額を確認できない '+withoutPaid+'件は表示価格を使用。':'')+
    '割引は作品価格に比例して1円単位で配分します。';
  return {items,format:'FANZA',info,error:items.length?'':'「デジタルコンテンツ配信」の ∨ を開き、作品名・個数・金額が見える状態でページ全体をコピーしてください。'};
}

function parsePurchaseData(input) {
  let raw=input.trim();
  if(/^[\[{]/.test(raw)){
    try{return {items:parseJson(raw),format:'JSON'}}catch{}
  }
  if(/<(?:table|html|div|tr|body)[\s>]/i.test(raw)){
    const t=document.createElement('template');
    t.innerHTML=raw;
    t.content.querySelectorAll('script,style,noscript,iframe').forEach(e=>e.remove());
    t.content.querySelectorAll('td,th').forEach(e=>e.after('\t'));
    t.content.querySelectorAll('tr,br,li,p,div').forEach(e=>e.after('\n'));
    raw=t.content.textContent;
  }
  const orders=fanzaOrders(raw); if(orders)return orders;
  const lines=raw.normalize('NFKC').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const items=[];
  let header=null, delimiter='',pending=[];
  function add(title,price,date,service='',meta='',unknown=false){
    const x=normalizeItem({title,price,date,genre:service,time:date.match(/\d{1,2}:\d\d/)?.[0]},items.length);
    if(!x)return;
    x.suggested=fanPattern.test(service+' '+meta+' '+title);
    x.unknown=unknown;
    items.push(x);
  }
  function flush(){
    if(!pending.length)return;
    let s=pending.join('  ');pending=[];
    const d=s.match(datePattern)?.[0]||'';
    if(!d||/返金|キャンセル済|ポイントチャージ|DMMポイント購入/.test(s))return;
    const time=s.match(/\d{1,2}:\d\d(?::\d\d)?/)?.[0]||'';
    const amount=s.match(/(?:お支払(?:い)?金額|合計金額|決済金額)\s*:?\s*([¥￥]?[\d,]+(?:円)?)/)?.[1]||s.match(yenPattern)?.[0];
    let parts=s.replace(d,' ').replace(time,' ').replace(/(?:購入日時?|日付|決済日時?|商品名|作品名|タイトル|サービス名|購入金額|金額)\s*:?/g,'  ')
      .split(/\s{2,}|\t/).map(a=>a.trim()).filter(Boolean);
    let service=parts.find(v=>/^(?:FANZA|DMM)\s*(?:同人|動画|ブックス|電子書籍|ゲーム|PCゲーム|TV|通販)?$|^同人$/i.test(v))||'';
    let title=parts.filter(v=>v!==service&&!/^(?:領収書|発行|詳細|注文番号|決済|クレジット|お支払|支払|利用ポイント|DMMポイント|合計|小計|購入履歴|ページ|もっと見る|ダウンロード|ブラウザで|レビュー|[0-9 -]+$)/.test(v))
      .map(v=>v.replace(yenPattern,'').trim()).find(Boolean);
    if(!title&&!service)return;
    if(!amount&&!title)return;
    add(title||service+' 購入分',amount||0,d+' '+time,service,s,!amount);
  }
  for(const line of lines){
    let sep=line.includes('\t')?'\t':',';
    let cells=splitDelimitedLine(line,sep);
    if(cells.length>1 && cells.some(c=>/^(日付|購入日時?|決済日時?|利用日時?|date|購入商品名|作品名|タイトル|商品名|title)$/i.test(c))){
      flush();header=cells;delimiter=sep;continue;
    }
    if(header&&line.includes(delimiter)){
      cells=splitDelimitedLine(line,delimiter);
      const get=re=>cells[header.findIndex(c=>re.test(c))]||'';
      const date=get(/日時?|date/i),service=get(/サービス|カテゴリ|種別|service/i);
      const title=get(/作品名|タイトル|商品名|購入内容|商品・サービス|品名|title|^name$/i)||service;
      const price=get(/金額|価格|料金|price|amount/i);
      if(title&&(datePattern.test(date)||price)&&!/返金|キャンセル済|ポイントチャージ/.test(line)){
        flush();add(title,price,date,service,line,!price);continue;
      }
    }
    if(!line.includes('\t')&&cells.length>=3&&datePattern.test(cells[0])&&/^[¥￥]?[\d,]+円?$/.test(cells.at(-1))){
      flush();add(cells.slice(1,-1).join(','),cells.at(-1),cells[0]);continue;
    }
    if(datePattern.test(line)){flush();pending=[line]}
    else if(pending.length&&pending.length<18)pending.push(line);
    else if(!pending.length&&yenPattern.test(line)&&!/合計|小計|残高|返金|チャージ/.test(line)){
      const amount=line.match(yenPattern)[0],title=line.replace(amount,'').trim();
      if(title)add(title,amount,'');
    }
  }
  flush();
  return {items,format:'FANZA 購入履歴',error:items.length?'':'購入日、作品名、金額の順で入力するか、記入例をお試しください。'};
}

// Web Audio API を用いた梵鐘（除夜の鐘）と燃焼音の合成モジュール

class BonnouSound {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.lastBellAt = 0;
    this.lastBurnAt = 0;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
  }

  ensureContext() {
    if (!this.enabled) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  // 梵鐘らしい非調和倍音とうなりを持つ合成音（連打時の過負荷防止スロットル付き）
  playBell(intensity = 1) {
    const nowMs = performance.now();
    if (nowMs - this.lastBellAt < 90) return;
    this.lastBellAt = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const master = ctx.createGain();
    const vol = Math.min(0.45, 0.28 * intensity);
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(vol, now + 0.018);
    master.gain.exponentialRampToValueAtTime(0.0008, now + 4.8);
    master.connect(ctx.destination);

    // 低めの基音 + うなり用のペア + 非調和部分音
    const partials = [
      { freq: 110.0, amp: 0.58, decay: 4.6 },
      { freq: 110.9, amp: 0.42, decay: 4.4 },
      { freq: 220.4, amp: 0.26, decay: 3.4 },
      { freq: 301.2, amp: 0.16, decay: 2.3 },
      { freq: 418.7, amp: 0.11, decay: 1.8 },
      { freq: 589.5, amp: 0.07, decay: 1.2 },
    ];

    for (const p of partials) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(p.freq, now);
      osc.frequency.exponentialRampToValueAtTime(p.freq * 0.996, now + p.decay);
      g.gain.setValueAtTime(p.amp, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);
      osc.connect(g);
      g.connect(master);
      osc.start(now);
      osc.stop(now + p.decay + 0.05);
    }

    // 撞木が当たる瞬間の軽いアタックノイズ
    const bufferSize = Math.floor(ctx.sampleRate * 0.09);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.18));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(420, now);
    filter.Q.setValueAtTime(1.2, now);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.28 * intensity, now);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    noise.connect(filter);
    filter.connect(ng);
    ng.connect(ctx.destination);
    noise.start(now);
  }

  // お札が燃え上がる短い風切音
  playBurn() {
    const nowMs = performance.now();
    if (nowMs - this.lastBurnAt < 70) return;
    this.lastBurnAt = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const dur = 0.42;
    const bufferSize = Math.floor(ctx.sampleRate * dur);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(1600, now + dur * 0.55);
    filter.Q.setValueAtTime(0.9, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.09, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(ctx.destination);
    src.start(now);
  }
}

const sound = new BonnouSound();

// 煩悩浄化のパーティクル演出（火の粉・灰・金粉）を管理する Canvas エフェクト

const MAX_PARTICLES = 400;

class EffectsEngine {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.particles = [];
    this.ambient = [];
    this.rafId = null;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.prefersReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches || false;

    this.resize = this.resize.bind(this);
    this.tick = this.tick.bind(this);

    this.resize();
    this.seedAmbient();
    window.addEventListener("resize", this.resize);
    if (!this.prefersReduced) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  seedAmbient() {
    // 常時浮遊する粒は出さず、燃焼時と鐘の瞬間だけパーティクルを出す
    this.ambient = [];
  }

  spawnBurnBurst(rect, intensity = 1) {
    if (this.prefersReduced) return;
    const cx = rect ? rect.left + rect.width / 2 : this.width / 2;
    const cy = rect ? rect.top + rect.height / 2 : this.height * 0.45;
    const spreadW = rect ? rect.width * 0.85 : 180;
    const spreadH = rect ? rect.height * 0.7 : 120;
    const count = Math.round(42 * intensity);

    for (let i = 0; i < count; i++) {
      const pick = Math.random();
      let color = "#d4652f";
      let kind = "ember";
      if (pick < 0.42) {
        color = "#5a5a5a"; // 灰
        kind = "ash";
      } else if (pick < 0.68) {
        color = "#2b2b2b"; // 焦げカス
        kind = "ash";
      } else if (pick < 0.86) {
        color = "#b53324"; // 朱の炎
      }

      this.particles.push({
        x: cx + (Math.random() - 0.5) * spreadW,
        y: cy + (Math.random() - 0.5) * spreadH,
        vx: (Math.random() - 0.5) * (kind === "ash" ? 1.8 : 3.2),
        vy: -1.6 - Math.random() * (kind === "gold" ? 4.4 : 3.4),
        size: kind === "ash" ? 3 + Math.random() * 5 : 1.8 + Math.random() * 3.4,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.14,
        life: 0,
        maxLife: 48 + Math.random() * 44,
        color,
        kind,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  spawnBellRingBurst(point = null) {
    if (this.prefersReduced) return;
    let cx = this.width / 2;
    let cy = this.height * 0.42;
    if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
      cx = point.x;
      cy = point.y;
    } else {
      const bell = document.getElementById("btn-strike-bell");
      const rect = bell ? bell.getBoundingClientRect() : null;
      if (rect && rect.width > 0 && rect.height > 0) {
        cx = rect.left + rect.width / 2;
        cy = rect.top + rect.height * 0.48;
      }
    }

    const wave = document.getElementById("shockwave");
    if (wave) {
      wave.style.left = `${cx}px`;
      wave.style.top = `${cy}px`;
      wave.classList.remove("is-pulsing");
      void wave.offsetWidth;
      wave.classList.add("is-pulsing");
    }
  }

  tick() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // 静かに昇る灯火の粒
    for (const p of this.ambient) {
      p.x += p.vx;
      p.y += p.vy;
      if (p.y < -12) {
        p.y = this.height + 12;
        p.x = Math.random() * this.width;
      }
      if (p.x < -12) p.x = this.width + 12;
      if (p.x > this.width + 12) p.x = -12;

      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 燃焼・鐘のパーティクル
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += 1;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }

      p.x += p.vx + Math.sin(p.life * 0.14) * (p.kind === "ash" ? 0.45 : 0.12);
      p.y += p.vy;
      p.vy *= 0.985;
      p.vx *= 0.99;
      p.rot += p.vrot;

      const t = 1 - p.life / p.maxLife;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = Math.max(0, t * (p.kind === "ash" ? 0.75 : 0.95));
      ctx.fillStyle = p.color;

      if (p.kind === "ash") {
        ctx.fillRect(-p.size * 0.7, -p.size * 0.35, p.size * 1.4, p.size * 0.7);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * (0.4 + 0.6 * t), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.globalAlpha = 1;
    this.rafId = requestAnimationFrame(this.tick);
  }
}

// X（Twitter）共有テキスト生成・文字数判定・御朱印風結果証PNG描画モジュール

function formatYen(amount) {
  return `${Math.round(Number(amount) || 0).toLocaleString("ja-JP")}円`;
}

function formatRoundedYen(amount) {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  if (n === 0) return "0円";
  if (n < 1000) return "千円未満";
  if (n < 9500) return `約${Math.round(n / 1000)}千円`;
  if (n < 10500) return "約1万円";
  const man = n / 10000;
  return man >= 10 ? `約${Math.round(man)}万円` : `約${(Math.round(man * 10) / 10).toFixed(1).replace(/\.0$/, "")}万円`;
}

function judgeBonnouRank(count, amount) {
  if (count === 0) return { title: "無垢の境地", desc: "まだ煩悩が奉納されていません" };
  if (amount >= 100000 || count >= 108) {
    return { title: "百八超えの覇者", desc: "除夜の鐘が鳴り止まぬ大業を浄化" };
  }
  if (amount >= 50000 || count >= 40) {
    return { title: "業深き大檀家", desc: "創作者たちを力強く支えた証" };
  }
  if (amount >= 20000 || count >= 15) {
    return { title: "煩悩の探求者", desc: "数多の誘惑に素直であった一年" };
  }
  if (amount >= 5000 || count >= 5) {
    return { title: "軽微な迷い人", desc: "ほどよく煩悩と付き合った一年" };
  }
  return { title: "ほぼ悟りの境地", desc: "極めて清らかな購買記録" };
}

// 宣伝ポスト（引用 / RT 対象のデフォルトURL）
const DEFAULT_QUOTE_TWEET_URL = "";

function isSafeHttpUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function extractTweetId(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/^\d{10,22}$/.test(s)) return s;
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase();
    if (host !== "x.com" && host !== "www.x.com" && host !== "twitter.com" && host !== "www.twitter.com" && host !== "mobile.twitter.com") {
      return "";
    }
    const m = u.pathname.match(/\/status\/(\d{10,22})/);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}

function normalizeTweetUrl(raw) {
  const id = extractTweetId(raw);
  if (!id) return "";
  const s = String(raw ?? "").trim();
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase();
    if (host === "x.com" || host === "www.x.com" || host === "twitter.com" || host === "www.twitter.com" || host === "mobile.twitter.com") {
      const m = u.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{10,22})/);
      if (m) return `https://x.com/${m[1]}/status/${m[2]}`;
    }
  } catch {
    // 数字IDのみの場合は i/status/<id> 形式へ正規化
  }
  return `https://x.com/i/status/${id}`;
}

// X の簡易加重文字数カウント（ASCII=1, それ以外=2, URL=23）
function countTwitterWeight(text) {
  const urlRegex = /https?:\/\/\S+/g;
  let weight = 0;
  const withoutUrls = text.replace(urlRegex, () => {
    weight += 23;
    return "";
  });
  for (const ch of withoutUrls) {
    const cp = ch.codePointAt(0);
    weight += cp <= 0x007f ? 1 : 2;
  }
  return weight;
}

function buildShareStats(items, scope, yearFilter) {
  const target = scope === "all" ? items : items.filter((it) => it.purified);
  const count = target.length;
  const amount = target.reduce((sum, it) => sum + (Number(it.price) || 0), 0);
  const maxItem = target.reduce(
    (best, it) => (!best || it.price > best.price ? it : best),
    null
  );
  const top3 = [...target]
    .sort((a, b) => b.price - a.price)
    .slice(0, 3);
  const allCount = items.length;
  const allPurified = items.filter((it) => it.purified).length;
  const rank = judgeBonnouRank(count, amount);
  const yearLabel = yearFilter && yearFilter !== "all" ? `${yearFilter}年` : "累計";

  return {
    target,
    count,
    amount,
    maxItem,
    top3,
    allCount,
    allPurified,
    rank,
    yearLabel,
  };
}

function charWeight(ch) {
  const cp = ch.codePointAt(0);
  return cp <= 0x007f ? 1 : 2;
}

function truncateByWeight(str, maxWeight) {
  if (maxWeight <= 0) return "";
  let total = 0;
  for (const ch of str) total += charWeight(ch);
  if (total <= maxWeight) return str;
  const budget = Math.max(0, maxWeight - 2); // "…" 分
  let out = "";
  let used = 0;
  for (const ch of str) {
    const w = charWeight(ch);
    if (used + w > budget) break;
    out += ch;
    used += w;
  }
  return out ? `${out}…` : "";
}

function buildTweetText(stats, options) {
  const { amountMode, titleMode, customNote, siteUrl, quoteTweetUrl } = options;
  // 引用URLをintentの url= パラメータで付ける場合、そのURL分（23ウェイト+改行1）を差し引く
  const hasQuoteUrl = Boolean(normalizeTweetUrl(quoteTweetUrl));
  const LIMIT = hasQuoteUrl ? 280 - 24 : 280;

  const headerLines = [];
  headerLines.push(`【FANZA煩悩除夜の鐘 ${stats.yearLabel}結果証】`);
  const actionWord = options.scope === "all" ? "奉納した煩悩" : "浄化した煩悩";
  headerLines.push(`${actionWord}: ${stats.count}件`);

  const maxLine =
    amountMode === "exact" && stats.maxItem && stats.maxItem.price > 0
      ? `最大業（最高単価）: ${formatYen(stats.maxItem.price)}`
      : "";

  if (amountMode === "exact") {
    headerLines.push(`総額: ${formatYen(stats.amount)}`);
  } else if (amountMode === "rounded") {
    headerLines.push(`総額: ${formatRoundedYen(stats.amount)}`);
  }

  const rankLine = `称号: ${stats.rank.title}`;

  const footerLines = ["#FANZA煩悩除夜の鐘"];
  if (siteUrl && isSafeHttpUrl(siteUrl.trim())) {
    footerLines.push(siteUrl.trim());
  }

  const noteLines = [];
  if (customNote && customNote.trim()) {
    noteLines.push("");
    noteLines.push(`ひとこと: ${customNote.trim()}`);
  }

  const assemble = (includeMax, topLines) => {
    const parts = [...headerLines];
    if (includeMax && maxLine) parts.push(maxLine);
    parts.push(rankLine);
    if (topLines.length > 0) {
      parts.push("");
      parts.push("主な煩悩:");
      parts.push(...topLines);
    }
    parts.push(...noteLines);
    parts.push("");
    parts.push(...footerLines);
    return parts.join("\n");
  };

  // top3 を指定していない場合は通常組み立て（万一280超過時はひとことを切り詰める）
  if (titleMode !== "top3" || stats.top3.length === 0) {
    let text = assemble(true, []);
    if (countTwitterWeight(text) <= LIMIT) return text;
    text = assemble(false, []);
    if (countTwitterWeight(text) <= LIMIT) return text;
    if (noteLines.length > 0) {
      const baseWithoutNote = assemble(false, []).replace(noteLines.join("\n"), "");
      const notePrefix = "\nひとこと: ";
      const budget = LIMIT - countTwitterWeight(baseWithoutNote) - countTwitterWeight(notePrefix);
      const trimmedNote = truncateByWeight(customNote.trim(), budget);
      noteLines.length = 0;
      if (trimmedNote) noteLines.push("", `ひとこと: ${trimmedNote}`);
      return assemble(false, []);
    }
    return text;
  }

  // top3 表示時は、280ウェイト内に自動で収まるよう件数・タイトル長を調整
  // 最高額作品がtop3の先頭に出るため、maxLine は省いてタイトル領域を確保する
  const tryTopCounts = [Math.min(3, stats.top3.length), 2, 1].filter(
    (c, idx, arr) => c >= 1 && c <= stats.top3.length && arr.indexOf(c) === idx
  );

  for (const includeMax of [false]) {
    for (const count of tryTopCounts) {
      const slice = stats.top3.slice(0, count);
      const suffixList = slice.map((item) =>
        amountMode === "exact"
          ? `（${formatYen(item.price)}）`
          : amountMode === "rounded"
            ? `（${formatRoundedYen(item.price)}）`
            : ""
      );
      const skeleton = slice.map((_, idx) => `・${suffixList[idx]}`);
      const skeletonText = assemble(includeMax, skeleton);
      const remaining = LIMIT - countTwitterWeight(skeletonText);
      const perTitleMax = Math.floor(remaining / count);

      if (perTitleMax >= 10) {
        const cap = Math.min(28, perTitleMax);
        const topLines = slice.map(
          (item, idx) => `・${truncateByWeight(item.title, cap)}${suffixList[idx]}`
        );
        const candidate = assemble(includeMax, topLines);
        if (countTwitterWeight(candidate) <= LIMIT) {
          return candidate;
        }
      }
    }
  }

  // 極端にひとことが長い等で1件も入らない場合はタイトル省略で確実に280以内に収める
  return assemble(true, []);
}

function buildTwitterIntentUrl(text, quoteTweetUrl = "") {
  const base = "https://x.com/intent/tweet";
  const params = new URLSearchParams({ text });
  const normalizedQuote = normalizeTweetUrl(quoteTweetUrl);
  if (normalizedQuote) {
    params.set("url", normalizedQuote);
  }
  return `${base}?${params.toString()}`;
}

// 1200x630 の結果証カードを Canvas に描画（ゴシック・ダーク色味）
function renderShareCard(canvas, stats, options) {
  const ctx = canvas.getContext("2d");
  const W = 1200;
  const H = 630;
  canvas.width = W;
  canvas.height = H;

  const font = '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", sans-serif';

  // 背景（ソリッド漆黒）
  ctx.fillStyle = "#120e0b";
  ctx.fillRect(0, 0, W, H);

  // 細い実線枠
  ctx.strokeStyle = "rgba(240, 232, 216, 0.24)";
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, W - 72, H - 72);

  // ヘッダー
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#a69986";
  ctx.font = `500 22px ${font}`;
  ctx.fillText(`${stats.yearLabel} 集計（非公式）`, 84, 102);

  ctx.fillStyle = "#f0e8d8";
  ctx.font = `900 50px ${font}`;
  ctx.fillText("FANZA煩悩除夜の鐘", 84, 162, W - 280);

  // 右上のシンプルな朱の丸印
  const sealChar = stats.allCount > 0 && stats.allPurified >= stats.allCount ? "満" : "浄";
  ctx.save();
  ctx.translate(W - 134, 128);
  ctx.rotate(-0.1);
  ctx.strokeStyle = "#c4392b";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(0, 0, 44, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#c4392b";
  ctx.font = `900 46px ${font}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(sealChar, 0, 2);
  ctx.restore();

  // 区切り線
  ctx.strokeStyle = "rgba(240, 232, 216, 0.14)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(84, 210);
  ctx.lineTo(W - 84, 210);
  ctx.stroke();

  // 左カラム: 件数
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#a69986";
  ctx.font = `500 22px ${font}`;
  ctx.fillText(options.scope === "all" ? "対象件数" : "浄化件数", 84, 272);

  ctx.fillStyle = "#f0e8d8";
  ctx.font = `900 108px ${font}`;
  const countStr = String(stats.count);
  ctx.fillText(countStr, 84, 386);
  const countW = ctx.measureText(countStr).width;
  ctx.fillStyle = "#a69986";
  ctx.font = `700 32px ${font}`;
  ctx.fillText("件", 84 + countW + 10, 380);

  // 右カラム: 金額
  const col2X = 480;
  ctx.fillStyle = "#a69986";
  ctx.font = `500 22px ${font}`;
  ctx.fillText("総額", col2X, 272);

  const amountDisplay =
    options.amountMode === "exact"
      ? formatYen(stats.amount)
      : options.amountMode === "rounded"
        ? formatRoundedYen(stats.amount)
        : "非表示";

  ctx.fillStyle = options.amountMode === "hidden" ? "#7a6f60" : "#c8a45c";
  ctx.font = `900 84px ${font}`;
  ctx.fillText(amountDisplay, col2X, 378, W - col2X - 84);

  // 下段区切り線
  ctx.strokeStyle = "rgba(240, 232, 216, 0.14)";
  ctx.beginPath();
  ctx.moveTo(84, 438);
  ctx.lineTo(W - 84, 438);
  ctx.stroke();

  // 称号
  ctx.fillStyle = "#a69986";
  ctx.font = `500 18px ${font}`;
  ctx.fillText("称号", 84, 482);

  ctx.fillStyle = "#f0e8d8";
  ctx.font = `900 38px ${font}`;
  ctx.fillText(stats.rank.title, 84, 530, W - 360);

  if (options.customNote && options.customNote.trim()) {
    ctx.fillStyle = "#a69986";
    ctx.font = `400 20px ${font}`;
    ctx.fillText(options.customNote.trim(), 84, 566, W - 360);
  }

  // 右下ハッシュタグ
  ctx.textAlign = "right";
  ctx.fillStyle = "#a69986";
  ctx.font = `700 20px ${font}`;
  ctx.fillText("#FANZA煩悩除夜の鐘", W - 84, 558);
}

// 煩悩除夜 メインアプリケーション制御





const currentYear=String(new Date().getFullYear());
const years=Array.from({length:Math.max(1,+currentYear-1999)},(_,i)=>String(+currentYear-i));
function review(res){
 const box=$('review'), list=$('rows'), data=res.items.slice(0,5000);
 const tagged=data.some(x=>x.suggested);
 list.replaceChildren();
 $('plus').checked=$('append-mode').checked;
 const rows=data.map(x=>{
   const row=document.createElement('div');
   row.className='record';
   const inputs=['checkbox','date','text','number'].map((type,i)=>{
     const field=document.createElement('input');field.type=type;
     field.setAttribute('aria-label',['対象','購入日','作品名','金額'][i]);
     if(i)field.className='text-input';
     row.append(field);return field;
   });
   const [use,date,title,price]=inputs;
   use.checked=(!tagged||x.suggested)&&(!x.date||state.yearFilter==='all'||x.date.startsWith(state.yearFilter));
   date.value=x.date;title.value=x.title;title.maxLength=160;price.min=0;price.max=100000000;
   price.value=x.unknown?'':x.price;price.placeholder='要確認';
   const label=document.createElement('small');
   label.textContent=[x.base!=null&&x.base!==x.price?'割引前 '+formatYen(x.base):null,x.genre,x.time,x.unknown?'金額不明':null,!x.date?'日付不明':null].filter(Boolean).join(' ・ ');
   row.append(label);list.append(row);
   return {use,date,title,price,x};
 });
 const selected=()=>rows.filter(r=>r.use.checked);
 const update=()=>{
   const s=selected();
   $('sum').textContent=s.length+' / '+rows.length+' 件　'+formatYen(s.reduce((n,r)=>n+Number(r.price.value),0));
 };
 list.oninput=update;
 $('toggle-all').onclick=()=>{const on=selected().length!==rows.length;rows.forEach(r=>r.use.checked=on);update()};
 $('basis').hidden=!res.info;
 $('basis').style.display=res.info?'flex':'none';
 $('gross').checked=false;
 $('gross').onchange=()=>{for(const r of rows)r.price.value=$('gross').checked?r.x.base:r.x.price;update()};
 $('explain').textContent=res.info||(tagged?'FANZA・同人と推定した行を選択しました。':'サービスを判別できない場合は対象年の全行を選択します。')+'対象年は '+(state.yearFilter==='all'?'全期間':state.yearFilter+'年')+'。日付なしも含みます。ポイントは1pt＝1円換算。決済単位の明細は1件として集計します。'+(res.items.length>5000?' 先頭5000件のみ表示中。':'');
 $('accept').onclick=()=>{
   const s=selected();
   if(!s.length||s.some(r=>!r.title.value.trim()||!r.price.value||!r.price.checkValidity()||!r.date.checkValidity()))return alert('対象を選び、作品名と金額を確認してください。不明な金額は0円で登録できます。');
   if(s.some(r=>r.date.value&&state.yearFilter!=='all'&&!r.date.value.startsWith(state.yearFilter)))return alert('対象年の異なる明細があります。対象年を「すべて」にして再度読み込んでください。');
   const items=s.map(({x,date,title,price},i)=>normalizeItem({...x,title:title.value,date:date.value,price:price.value},i));
   if(applyImportedItems(items,$('plus').checked,res.format)){
     box.close();$('paste-input').value='';switchView('purify');
   }
 };
 box.onclose=()=>{list.replaceChildren();$('gross').onchange=list.oninput=$('accept').onclick=$('toggle-all').onclick=null};
 update();box.showModal();list.scrollTop=0;
}
$('example').onclick=()=>{
 if($('paste-input').value&&!confirm('入力欄を記入例で置き換えますか？'))return;
 $('paste-input').value='購入日時\tサービス名\t商品名\t購入金額\n'+currentYear+'/12/28 18:20\tFANZA同人\t冬の星座図鑑\t1,100円\n'+currentYear+'/12/29 09:15\tFANZA動画\t雪降る街の夜\t550円\n'+currentYear+'/12/31 20:00\tFANZAブックス\t大晦日の約束\t330円';
};
const STORAGE_KEY = "fanza_bonnou_session_v2";
const MAX_INPUT_CHARS = 5 * 1024 * 1024;
const MAX_ITEMS = 5000;
const MAX_UNDO = 50;
const VALID_YEARS = new Set([...years,"all"]);
const VALID_SCOPES = new Set(["purified", "all"]);
const VALID_AMOUNT_MODES = new Set(["exact", "rounded", "hidden"]);
const VALID_TITLE_MODES = new Set(["none", "top3"]);

const state = {
  items: [],
  undoStack: [],
  view: "import",
  listFilter: "pending",
  sort: "price-desc",
  yearFilter: currentYear,
  soundEnabled: true,
  isBatchPurifying: false,
  share: {
    scope: "purified",
    amountMode: "exact",
    titleMode: "none",
    customNote: "",
    siteUrl: "",
    quoteTweetUrl: DEFAULT_QUOTE_TWEET_URL,
  },
  tweetManuallyEdited: false,
};

let effects = null;
let toastTimer = null;
let storageWarned = false;
const purifyTimers = new Map();
const inFlightPurifyIds = new Set();

let autoShareTimer = null;
let overlayHideTimer = null;
let overlayActiveCount = 0;
const MAX_FLYERS = 10;
const activeFlyers = new Set();
const prefersReducedMotion =
  window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches || false;

function cancelAutoShareTimer() {
  if (autoShareTimer) {
    clearTimeout(autoShareTimer);
    autoShareTimer = null;
  }
}

function scheduleAutoShareIfComplete() {
  cancelAutoShareTimer();
  const s = getStats();
  if (state.view !== "purify" || s.totalCount === 0 || s.pendingCount > 0) {
    return;
  }
  autoShareTimer = setTimeout(() => {
    autoShareTimer = null;
    const latest = getStats();
    if (state.view === "purify" && latest.totalCount > 0 && latest.pendingCount === 0) {
      switchView("share");
      showToast("すべての煩悩を払い終えました。結果証を共有できます。");
    }
  }, 900);
}

function hideBellOverlayImmediate() {
  if (overlayHideTimer) {
    clearTimeout(overlayHideTimer);
    overlayHideTimer = null;
  }
  overlayActiveCount = 0;
  const overlay = $("bell-stage-overlay");
  if (overlay) overlay.classList.remove("is-active");
}

function clearFlyers() {
  for (const el of activeFlyers) {
    el.remove();
  }
  activeFlyers.clear();
  hideBellOverlayImmediate();
}

function clearPendingPurifyTimers() {
  cancelAutoShareTimer();
  for (const timer of purifyTimers.values()) {
    clearTimeout(timer);
  }
  purifyTimers.clear();
  inFlightPurifyIds.clear();
  clearFlyers();
}

function retainBellOverlay() {
  if (overlayHideTimer) {
    clearTimeout(overlayHideTimer);
    overlayHideTimer = null;
  }
  overlayActiveCount += 1;
  const overlay = $("bell-stage-overlay");
  if (overlay) overlay.classList.add("is-active");
}

function releaseBellOverlay(delayMs = 280) {
  overlayActiveCount = Math.max(0, overlayActiveCount - 1);
  if (overlayActiveCount > 0) return;
  if (overlayHideTimer) clearTimeout(overlayHideTimer);
  overlayHideTimer = setTimeout(() => {
    overlayHideTimer = null;
    if (overlayActiveCount === 0) {
      const overlay = $("bell-stage-overlay");
      if (overlay) overlay.classList.remove("is-active");
    }
  }, delayMs);
}

function isBellVisibleInViewport() {
  const bell = $("btn-strike-bell");
  if (!bell) return false;
  const rect = bell.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.top >= 48 && rect.bottom <= window.innerHeight - 24;
}

function getBellCenter(useOverlay) {
  if (useOverlay) {
    return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  }
  const bell = $("btn-strike-bell");
  const rect = bell ? bell.getBoundingClientRect() : null;
  if (rect && rect.width > 0 && rect.height > 0) {
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height * 0.48 };
  }
  return { x: window.innerWidth / 2, y: window.innerHeight * 0.45 };
}

function updateMobileFabVisibility() {
  const fab = $("mobile-fab-bell");
  if (!fab) return;
  const s = getStats();
  if (state.view !== "purify" || s.pendingCount === 0 || state.isBatchPurifying) {
    fab.classList.add("hidden");
    return;
  }
  const primaryBtn = $("btn-bell-primary");
  const rect = primaryBtn ? primaryBtn.getBoundingClientRect() : null;
  const scrolledPast = rect ? rect.bottom < 56 : false;
  fab.classList.toggle("hidden", !scrolledPast);
}

function $(id) {
  return document.getElementById(id);
}

function showToast(message) {
  const el = $("toast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("is-visible");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove("is-visible");
  }, 2800);
}

function saveState() {
  try {
    const payload = {
      items: state.items,
      yearFilter: state.yearFilter,
      soundEnabled: state.soundEnabled,
      share: state.share,
    };
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    if (!storageWarned) {
      storageWarned = true;
      showToast("タブの一時保存容量を超えたため、再読み込み時は保持されません。");
    }
  }
}

function loadState() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") return;
    if (Array.isArray(data.items)) {
      state.items = data.items
        .slice(0, MAX_ITEMS)
        .map((it, idx) => normalizeItem(it, idx))
        .filter(Boolean);
    }
    if (typeof data.yearFilter === "string" && VALID_YEARS.has(data.yearFilter)) {
      state.yearFilter = data.yearFilter;
    }
    if (typeof data.soundEnabled === "boolean") {
      state.soundEnabled = data.soundEnabled;
    }
    if (data.share && typeof data.share === "object") {
      if (VALID_SCOPES.has(data.share.scope)) state.share.scope = data.share.scope;
      if (VALID_AMOUNT_MODES.has(data.share.amountMode)) state.share.amountMode = data.share.amountMode;
      if (VALID_TITLE_MODES.has(data.share.titleMode)) state.share.titleMode = data.share.titleMode;
      if (typeof data.share.customNote === "string") state.share.customNote = data.share.customNote.slice(0, 40);
      if (typeof data.share.siteUrl === "string") state.share.siteUrl = data.share.siteUrl.slice(0, 300);
      if (typeof data.share.quoteTweetUrl === "string" && data.share.quoteTweetUrl.trim()) {
        state.share.quoteTweetUrl = data.share.quoteTweetUrl.slice(0, 300);
      }
    }
  } catch {
    // 破損データは無視
  }
}

function getStats() {
  const totalCount = state.items.length;
  const totalAmount = state.items.reduce((s, it) => s + it.price, 0);
  const purifiedItems = state.items.filter((it) => it.purified);
  const pendingItems = state.items.filter((it) => !it.purified);
  const purifiedCount = purifiedItems.length;
  const pendingCount = pendingItems.length;
  const purifiedAmount = purifiedItems.reduce((s, it) => s + it.price, 0);
  const pendingAmount = pendingItems.reduce((s, it) => s + it.price, 0);
  const progress = totalCount > 0 ? Math.round((purifiedCount / totalCount) * 100) : 0;
  return {
    totalCount,
    totalAmount,
    purifiedCount,
    pendingCount,
    purifiedAmount,
    pendingAmount,
    progress,
  };
}

function getFilteredSortedItems() {
  let list = [...state.items];
  if (state.listFilter === "pending") {
    list = list.filter((it) => !it.purified);
  } else if (state.listFilter === "purified") {
    list = list.filter((it) => it.purified);
  }

  list.sort((a, b) => {
    switch (state.sort) {
      case "price-asc":
        return a.price - b.price;
      case "date-desc":
        return (b.date || "").localeCompare(a.date || "");
      case "date-asc":
        return (a.date || "").localeCompare(b.date || "");
      case "price-desc":
      default:
        return b.price - a.price;
    }
  });
  return list;
}

function switchView(viewName, updateHash = true) {
  cancelAutoShareTimer();
  const valid = ["import", "purify", "share"].includes(viewName) ? viewName : "import";
  state.view = valid;
  document.querySelectorAll(".view").forEach((el) => {
    el.classList.toggle("is-active", el.id === `view-${valid}`);
  });
  document.querySelectorAll(".step-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.view === valid);
  });
  if (updateHash) {
    const nextHash = `#${valid}`;
    if (location.hash !== nextHash) {
      history.replaceState(null, "", nextHash);
    }
  }
  if (valid === "share") {
    updateShareView();
  }
  updateMobileFabVisibility();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function updateSummaryAndCounters() {
  const s = getStats();
  const badge = $("nav-remaining-badge");
  badge.textContent = String(s.pendingCount);
  badge.classList.toggle("hidden", s.pendingCount === 0);

  const importSummary = $("import-summary-card");
  const goFromHero = $("btn-go-purify-from-import");
  if (s.totalCount > 0) {
    importSummary.classList.remove("hidden");
    goFromHero.classList.remove("hidden");
    $("import-total-count").textContent = `${s.totalCount}件`;
    $("import-total-amount").textContent = formatYen(s.totalAmount);
    $("import-pending-text").textContent =
      s.pendingCount > 0 ? `未浄化 ${s.pendingCount}件` : "浄化完了";
  } else {
    importSummary.classList.add("hidden");
    goFromHero.classList.add("hidden");
  }

  $("stat-remaining-count").textContent = String(s.pendingCount);
  $("stat-remaining-amount").textContent = formatYen(s.pendingAmount);
  $("stat-purified-count").textContent = String(s.purifiedCount);
  $("stat-purified-amount").textContent = formatYen(s.purifiedAmount);

  $("pill-pending-count").textContent = String(s.pendingCount);
  $("pill-purified-count").textContent = String(s.purifiedCount);
  $("pill-all-count").textContent = String(s.totalCount);

  $("progress-percent").textContent = `${s.progress}%`;
  $("progress-fill").style.width = `${s.progress}%`;
  $("progress-bar").setAttribute("aria-valuenow", String(s.progress));

  const rank = judgeBonnouRank(s.totalCount, s.totalAmount);
  $("current-rank-name").textContent = s.totalCount === 0 ? "未奉納" : rank.title;

  $("btn-undo").disabled = state.undoStack.length === 0 || state.isBatchPurifying;
  $("btn-purify-all").disabled = s.pendingCount === 0 || state.isBatchPurifying;
  $("btn-strike-bell").disabled = state.isBatchPurifying;
  $("btn-bell-primary").disabled = s.pendingCount === 0 || state.isBatchPurifying;
  $("btn-reset-purify").disabled = s.purifiedCount === 0 || state.isBatchPurifying;

  const nirvana = $("nirvana-banner");
  if (s.totalCount > 0 && s.pendingCount === 0) {
    nirvana.classList.remove("hidden");
    $("nirvana-summary").textContent =
      `全${s.totalCount}件（${formatYen(s.totalAmount)}）の煩悩を払い終えました。`;
  } else {
    nirvana.classList.add("hidden");
  }
  updateMobileFabVisibility();
}

function createOfudaCard(item) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = `ofuda-card${item.purified ? " is-purified" : ""}`;
  card.dataset.id = item.id;
  card.setAttribute(
    "aria-label",
    item.purified
      ? `${item.title} を未浄化へ戻す`
      : `${item.title}（${formatYen(item.price)}）を浄化する`
  );

  const meta = document.createElement("div");
  meta.className = "ofuda-meta";
  const dateSpan = document.createElement("span");
  const dateLabel = item.date ? item.date.replace(/-/g, "/") : "日付不明";
  dateSpan.textContent = item.time ? `${dateLabel} ${item.time}` : dateLabel;
  const codeSpan = document.createElement("span");
  codeSpan.className = "ofuda-code";
  codeSpan.textContent = item.genre || item.code || "煩悩札";
  meta.append(dateSpan, codeSpan);

  const titleEl = document.createElement("p");
  titleEl.className = "ofuda-title";
  titleEl.textContent = item.title;

  const circleEl = document.createElement("p");
  circleEl.className = "ofuda-circle";
  circleEl.textContent = item.circle || "";

  const footer = document.createElement("div");
  footer.className = "ofuda-footer";
  const priceEl = document.createElement("span");
  priceEl.className = "ofuda-price";
  priceEl.textContent = item.price > 0 ? formatYen(item.price) : "価格未設定";
  const actionEl = document.createElement("span");
  actionEl.className = "ofuda-action-hint";
  actionEl.textContent = item.purified ? "戻す" : "払う";
  footer.append(priceEl, actionEl);

  const stampEl = document.createElement("div");
  stampEl.className = "ofuda-stamp";
  stampEl.setAttribute("aria-hidden", "true");
  stampEl.textContent = item.stamp || "滅";

  if (item.circle) {
    card.append(meta, titleEl, circleEl, footer, stampEl);
  } else {
    card.append(meta, titleEl, footer, stampEl);
  }
  card.addEventListener("click", () => handleOfudaClick(item.id, card));
  return card;
}

function renderOfudaGrid() {
  const grid = $("ofuda-grid");
  const empty = $("empty-state");
  const emptyMsg = $("empty-state-message");
  const list = getFilteredSortedItems();

  grid.textContent = "";
  if (list.length === 0) {
    empty.classList.remove("hidden");
    if (state.items.length === 0) {
      emptyMsg.textContent = "まだ購入履歴が取り込まれていません。「取り込み」から購入履歴を読み込んでください。";
    } else if (state.listFilter === "pending") {
      emptyMsg.textContent = "未浄化の煩悩はありません。すべて払い終えました。";
    } else if (state.listFilter === "purified") {
      emptyMsg.textContent = "まだ浄化済みの煩悩はありません。鐘やお札をクリックして払いましょう。";
    } else {
      emptyMsg.textContent = "該当する煩悩がありません。";
    }
    return;
  }

  empty.classList.add("hidden");
  const frag = document.createDocumentFragment();
  for (const item of list) {
    frag.appendChild(createOfudaCard(item));
  }
  grid.appendChild(frag);
}

function refreshAll() {
  updateSummaryAndCounters();
  renderOfudaGrid();
  if (state.view === "share") {
    updateShareView();
  }
}

function animateBell(useOverlay = false, point = null) {
  const bell = useOverlay ? $("overlay-bell-svg") : $("btn-strike-bell");
  if (bell) {
    bell.classList.remove("is-ringing");
    void bell.offsetWidth;
    bell.classList.add("is-ringing");
  }
  effects?.spawnBellRingBurst(point || getBellCenter(useOverlay));
}

function createOfudaFlyer(item, startRect) {
  const layer = $("flyer-layer");
  if (!layer) return null;
  if (activeFlyers.size >= MAX_FLYERS) return null;

  const flyer = document.createElement("div");
  flyer.className = "ofuda-flyer";
  const w = Math.min(240, Math.max(150, startRect ? startRect.width : 196));
  const h = Math.min(200, Math.max(132, startRect ? startRect.height : 158));
  flyer.style.width = `${w}px`;
  flyer.style.height = `${h}px`;

  const meta = document.createElement("div");
  meta.className = "ofuda-meta";
  const dateSpan = document.createElement("span");
  const dateLabel = item.date ? item.date.replace(/-/g, "/") : "日付不明";
  dateSpan.textContent = item.time ? `${dateLabel} ${item.time}` : dateLabel;
  meta.appendChild(dateSpan);

  const titleEl = document.createElement("p");
  titleEl.className = "ofuda-title";
  titleEl.textContent = item.title;

  const footer = document.createElement("div");
  footer.className = "ofuda-footer";
  const priceEl = document.createElement("span");
  priceEl.className = "ofuda-price";
  priceEl.textContent = item.price > 0 ? formatYen(item.price) : "価格未設定";
  footer.appendChild(priceEl);

  const stampEl = document.createElement("div");
  stampEl.className = "ofuda-stamp";
  stampEl.textContent = item.stamp || "滅";

  flyer.append(meta, titleEl, footer, stampEl);
  layer.appendChild(flyer);
  activeFlyers.add(flyer);
  return { flyer, width: w, height: h };
}

function launchCardOntoBell(item, cardEl, options = {}) {
  const {
    forceOverlay = false,
    withBell = true,
    intensity = 1,
    flightMs = 480,
    holdMs = 650,
    burnMs = 950,
    fastBurn = false,
    onImpact,
  } = options;

  const useOverlay = forceOverlay || !isBellVisibleInViewport();
  if (prefersReducedMotion) {
    if (withBell) sound.playBell(intensity);
    sound.playBurn();
    onImpact?.();
    return Promise.resolve();
  }

  const startRect = cardEl ? cardEl.getBoundingClientRect() : null;
  if (cardEl) cardEl.classList.add("is-launched");

  if (useOverlay) retainBellOverlay();

  const target = getBellCenter(useOverlay);
  const flyerData = createOfudaFlyer(item, startRect);

  if (!flyerData || typeof flyerData.flyer.animate !== "function") {
    if (withBell) {
      sound.playBell(intensity);
      animateBell(useOverlay, target);
    }
    sound.playBurn();
    effects?.spawnBurnBurst(
      { left: target.x - 80, top: target.y - 70, width: 160, height: 140 },
      intensity
    );
    if (flyerData?.flyer) {
      activeFlyers.delete(flyerData.flyer);
      flyerData.flyer.remove();
    }
    onImpact?.();
    if (useOverlay) releaseBellOverlay(280);
    return Promise.resolve();
  }

  const { flyer, width, height } = flyerData;
  const startX = startRect
    ? startRect.left + startRect.width / 2 - width / 2
    : target.x - width / 2;
  const startY = startRect
    ? startRect.top + startRect.height / 2 - height / 2
    : Math.min(window.innerHeight - 100, target.y + 180) - height / 2;
  const endX = target.x - width / 2;
  const endY = target.y - height / 2;
  const tilt = (Math.random() - 0.5) * 14;

  flyer.style.transform = `translate3d(${startX}px, ${startY}px, 0) scale(1) rotate(0deg)`;

  return new Promise((resolve) => {
    const flightAnim = flyer.animate(
      [
        {
          transform: `translate3d(${startX}px, ${startY}px, 0) scale(1) rotate(0deg)`,
          opacity: 1,
        },
        {
          transform: `translate3d(${(startX + endX) / 2}px, ${Math.min(startY, endY) - 28}px, 0) scale(1.06) rotate(${tilt}deg)`,
          opacity: 1,
          offset: 0.55,
        },
        {
          transform: `translate3d(${endX}px, ${endY}px, 0) scale(1.05) rotate(${tilt * 0.15}deg)`,
          opacity: 1,
        },
      ],
      {
        duration: flightMs,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "forwards",
      }
    );

    flightAnim.onfinish = () => {
      // 1. 鐘に重なった瞬間に鐘が鳴り、文字を読むための静止時間を設ける
      const liveTarget = getBellCenter(useOverlay);
      if (withBell) {
        sound.playBell(intensity);
        animateBell(useOverlay, liveTarget);
      }

      const startBurn = () => {
        // 2. 読み溜めの後に朱印を押し、ゆっくり燃えて灰にする
        const burnTarget = getBellCenter(useOverlay);
        sound.playBurn();
        effects?.spawnBurnBurst(
          {
            left: burnTarget.x - width / 2,
            top: burnTarget.y - height / 2,
            width,
            height,
          },
          intensity
        );
        if (fastBurn) flyer.classList.add("is-fast");
        flyer.classList.add("is-burning");
        onImpact?.();

        const flyKey = `fly_${item.id}_${Math.random().toString(36).slice(2, 7)}`;
        const cleanupTimer = setTimeout(() => {
          purifyTimers.delete(flyKey);
          activeFlyers.delete(flyer);
          flyer.remove();
          if (useOverlay) releaseBellOverlay(320);
          resolve();
        }, burnMs);
        purifyTimers.set(flyKey, cleanupTimer);
      };

      if (holdMs > 0) {
        const holdKey = `hold_${item.id}_${Math.random().toString(36).slice(2, 7)}`;
        const holdTimer = setTimeout(() => {
          purifyTimers.delete(holdKey);
          startBurn();
        }, holdMs);
        purifyTimers.set(holdKey, holdTimer);
      } else {
        startBurn();
      }
    };
  });
}

function purifyItem(id, cardEl = null, options = {}) {
  const item = state.items.find((it) => it.id === id);
  if (!item || item.purified || inFlightPurifyIds.has(id)) return;

  const { withBell = true, intensity = 1 } = options;
  inFlightPurifyIds.add(id);

  launchCardOntoBell(item, cardEl, {
    forceOverlay: false,
    withBell,
    intensity,
    flightMs: 480,
    holdMs: 650,
    burnMs: 950,
    fastBurn: false,
    onImpact: () => {
      const finalize = () => {
        purifyTimers.delete(id);
        inFlightPurifyIds.delete(id);
        const live = state.items.find((it) => it.id === id);
        if (!live || live.purified) return;
        live.purified = true;
        live.purifiedAt = new Date().toISOString();
        state.undoStack.push(live.id);
        if (state.undoStack.length > MAX_UNDO) state.undoStack.shift();
        saveState();
        refreshAll();
        scheduleAutoShareIfComplete();
      };
      const t = setTimeout(finalize, 520);
      purifyTimers.set(id, t);
    },
  });
}

function restoreItem(id) {
  const item = state.items.find((it) => it.id === id);
  if (!item || !item.purified) return;
  item.purified = false;
  item.purifiedAt = "";
  state.undoStack = state.undoStack.filter((x) => x !== id);
  saveState();
  refreshAll();
  showToast("未練により煩悩を1件戻しました");
}

function handleOfudaClick(id, cardEl) {
  if (state.isBatchPurifying) return;
  const item = state.items.find((it) => it.id === id);
  if (!item) return;
  if (item.purified) {
    restoreItem(id);
  } else {
    purifyItem(id, cardEl, { withBell: true, intensity: 1 });
  }
}

function strikeBellOnce() {
  if (state.isBatchPurifying) return;
  const pending = state.items.filter((it) => !it.purified);
  if (pending.length === 0) {
    sound.playBell(0.9);
    animateBell();
    showToast("払うべき煩悩はありません。清浄な音色だけが響きました。");
    return;
  }

  // 現在の並び順で先頭の1件（燃焼中は除外）を払う
  const ordered = getFilteredSortedItems().filter((it) => !it.purified && !inFlightPurifyIds.has(it.id));
  const fallback = pending.filter((it) => !inFlightPurifyIds.has(it.id));
  const target = ordered[0] || fallback[0];
  if (!target) return;
  const cardEl = document.querySelector(`.ofuda-card[data-id="${CSS.escape(target.id)}"]`);
  purifyItem(target.id, cardEl, { withBell: true, intensity: 1.1 });
  showToast(`「${target.title.slice(0, 18)}${target.title.length > 18 ? "…" : ""}」を浄化中`);
}

async function purifyAllItems() {
  if (state.isBatchPurifying) return;
  clearPendingPurifyTimers();
  const pendingIds = getFilteredSortedItems()
    .filter((it) => !it.purified)
    .map((it) => it.id);
  const remainingAll = state.items.filter((it) => !it.purified).map((it) => it.id);
  const queue = pendingIds.length > 0 ? pendingIds : remainingAll;
  if (queue.length === 0) return;

  state.isBatchPurifying = true;
  updateSummaryAndCounters();

  const maxAnimated = Math.min(queue.length, 8);
  const stepMs = queue.length > 24 ? 240 : 340;
  const pendingPromises = [];

  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    const item = state.items.find((it) => it.id === id);
    if (!item || item.purified) continue;

    const cardEl = document.querySelector(`.ofuda-card[data-id="${CSS.escape(id)}"]`);
    if (i < maxAnimated) {
      const p = launchCardOntoBell(item, cardEl, {
        forceOverlay: true,
        withBell: i === 0 || i === Math.floor(maxAnimated / 2) || i === maxAnimated - 1,
        intensity: i === maxAnimated - 1 ? 1.25 : 0.9,
        flightMs: 400,
        holdMs: 320,
        burnMs: 700,
        fastBurn: true,
      });
      pendingPromises.push(p);
      await new Promise((r) => setTimeout(r, stepMs));
    } else if (i === maxAnimated) {
      sound.playBell(1.1);
      effects?.spawnBellRingBurst(getBellCenter(true));
    }

    item.purified = true;
    item.purifiedAt = new Date().toISOString();
    state.undoStack.push(id);
    if (state.undoStack.length > MAX_UNDO) state.undoStack.shift();
  }

  await Promise.all(pendingPromises);
  state.isBatchPurifying = false;
  saveState();
  refreshAll();
  showToast(`一括大浄化完了: ${queue.length}件の煩悩を灰へ還しました`);
  scheduleAutoShareIfComplete();
}

function undoLast() {
  cancelAutoShareTimer();
  while (state.undoStack.length > 0) {
    const id = state.undoStack.pop();
    const item = state.items.find((it) => it.id === id && it.purified);
    if (item) {
      item.purified = false;
      item.purifiedAt = "";
      saveState();
      refreshAll();
      showToast("未練により直前の煩悩を1件戻しました");
      return;
    }
  }
  updateSummaryAndCounters();
}

function resetPurified() {
  clearPendingPurifyTimers();
  const purifiedCount = state.items.filter((it) => it.purified).length;
  if (purifiedCount === 0) return;
  for (const item of state.items) {
    item.purified = false;
    item.purifiedAt = "";
  }
  state.undoStack = [];
  saveState();
  refreshAll();
  showToast("全件を未浄化の状態へ戻しました");
}

function makeDedupKey(it) {
  return JSON.stringify([it.code, it.date, it.time, it.title, it.price]);
}

function applyImportedItems(rawItems, append, sourceLabel) {
  clearPendingPurifyTimers();
  const filtered = filterItemsByYear(rawItems, state.yearFilter);
  if (filtered.length === 0) {
    showToast(
      `対象年（${state.yearFilter === "all" ? "全期間" : `${state.yearFilter}年`}）に該当する作品がありませんでした（元データ: ${rawItems.length}件）`
    );
    return false;
  }

  let truncated = false;
  if (append) {
    const existingKeys = new Set(state.items.map(makeDedupKey));
    let added = 0;
    for (const it of filtered) {
      if (state.items.length >= MAX_ITEMS) {
        truncated = true;
        break;
      }
      const k = makeDedupKey(it);
      if (!existingKeys.has(k)) {
        state.items.push(it);
        existingKeys.add(k);
        added++;
      }
    }
    showToast(
      truncated
        ? `${sourceLabel}から ${added}件を追加しました（上限${MAX_ITEMS}件）`
        : `${sourceLabel}から ${added}件を追加しました`
    );
  } else {
    if (filtered.length > MAX_ITEMS) {
      truncated = true;
      state.items = filtered.slice(0, MAX_ITEMS);
    } else {
      state.items = filtered;
    }
    state.undoStack = [];
    showToast(
      truncated
        ? `${sourceLabel}から先頭${MAX_ITEMS}件を取り込みました`
        : `${sourceLabel}から ${state.items.length}件の煩悩を納めました`
    );
  }

  state.listFilter = "pending";
  document.querySelectorAll(".pill-btn").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.filter === "pending");
  });
  state.tweetManuallyEdited = false;
  saveState();
  refreshAll();
  return true;
}

function syncShareInputsFromState() {
  $("share-scope").value = state.share.scope;
  $("share-amount-mode").value = state.share.amountMode;
  $("share-title-mode").value = state.share.titleMode;
  $("share-custom-note").value = state.share.customNote;
  $("share-site-url").value = state.share.siteUrl;
  $("share-quote-url").value = state.share.quoteTweetUrl;
}

function updateTweetControlsFromText(text) {
  const quoteUrl = normalizeTweetUrl(state.share.quoteTweetUrl);
  const weight = countTwitterWeight(text) + (quoteUrl ? 24 : 0);
  const countEl = $("tweet-char-count");
  countEl.textContent = `${weight} / 280`;
  const isOver = weight > 280;
  countEl.classList.toggle("is-over", isOver);
  const warnEl = $("tweet-limit-warning");
  if (warnEl) warnEl.classList.toggle("hidden", !isOver);

  $("btn-share-x").href = buildTwitterIntentUrl(text, quoteUrl);
  $("btn-share-x-label").textContent = "Xで共有";
}

function updateShareView() {
  const stats = buildShareStats(state.items, state.share.scope, state.yearFilter);
  const canvas = $("share-canvas");
  renderShareCard(canvas, stats, state.share);

  if (!state.tweetManuallyEdited) {
    const text = buildTweetText(stats, state.share);
    $("tweet-text").value = text;
    updateTweetControlsFromText(text);
  } else {
    updateTweetControlsFromText($("tweet-text").value);
  }
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    showToast("クリップボードへのコピーに失敗しました。手動で選択してコピーしてください。");
  }
}

function exportJsonBackup() {
  const blob = new Blob([JSON.stringify(state.items, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `bonnou-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast("JSONバックアップを保存しました");
}

function bindEvents() {
  // ナビゲーション
  document.querySelectorAll(".step-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });
  document.querySelectorAll("[data-goto]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.goto));
  });

  // 音声トグル
  const soundBtn = $("sound-toggle");
  const syncSoundUi = () => {
    sound.setEnabled(state.soundEnabled);
    soundBtn.setAttribute("aria-pressed", String(state.soundEnabled));
    $("sound-label").textContent = state.soundEnabled ? "音あり" : "音なし";
  };
  syncSoundUi();
  soundBtn.addEventListener("click", () => {
    state.soundEnabled = !state.soundEnabled;
    syncSoundUi();
    saveState();
    if (state.soundEnabled) sound.playBell(0.65);
  });

  // 取込タブ
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      document.querySelectorAll(".tab-btn").forEach((b) => {
        const active = b.dataset.tab === target;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
      });
      document.querySelectorAll(".tab-panel").forEach((p) => {
        p.classList.toggle("is-active", p.dataset.panel === target);
      });
    });
  });

  // 対象年フィルタ
  $("year-filter").value = state.yearFilter;
  $("year-filter").addEventListener("change", (e) => {
    state.yearFilter = e.target.value;
    saveState();
    updateSummaryAndCounters();
  });

  // 浄化画面へ遷移
  $("btn-go-purify-from-import").addEventListener("click", () => switchView("purify"));

  // テキスト / HTML 貼付解析
  $("btn-paste-clipboard").addEventListener("click", async () => {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
      showToast("お使いのブラウザでは自動貼り付け非対応です。下の欄を長押しして貼り付けてください。");
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        showToast("クリップボードが空です。");
        return;
      }
      if (text.length > MAX_INPUT_CHARS) {
        showToast("クリップボードの内容が大きすぎます（5MB以下にしてください）");
        return;
      }
      $("paste-input").value = text;
      showToast("貼り付けました。「読み込む」を押してください。");
    } catch {
      showToast("読み取りが許可されませんでした。下の欄を長押しして貼り付けてください。");
    }
  });
  $("btn-clear-paste").addEventListener("click", () => {
    $("paste-input").value = "";
  });
  $("btn-parse-paste").addEventListener("click", () => {
    const raw = $("paste-input").value;
    if (raw.length > MAX_INPUT_CHARS) {
      showToast("入力サイズが大きすぎます（5MB以下にしてください）");
      return;
    }
    const res = parsePurchaseData(raw);
    if (res.error || res.items.length === 0) {
      showToast(res.error || "取り込めるデータが見つかりませんでした");
      return;
    }
    review(res);
  });

  // ファイル読込 / ドロップ
  const handleFile = (file) => {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      showToast("ファイルサイズが大きすぎます（15MB以下を推奨）");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const res = parsePurchaseData(String(reader.result || ""));
      if (res.error || res.items.length === 0) {
        showToast(res.error || "ファイルから作品データを認識できませんでした");
        return;
      }
      review(res);
    };
    reader.onerror = () => showToast("ファイルの読み込みに失敗しました");
    reader.readAsText(file, "utf-8");
  };

  $("file-input").addEventListener("change", (e) => {
    handleFile(e.target.files?.[0]);
    e.target.value = "";
  });

  const dropzone = $("file-dropzone");
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("is-dragover");
  });
  dropzone.addEventListener("dragleave", () => {
    dropzone.classList.remove("is-dragover");
  });
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("is-dragover");
    handleFile(e.dataTransfer?.files?.[0]);
  });

  // 手動追加フォーム
  $("manual-date").value = new Date().toLocaleDateString("sv-SE");
  $("manual-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const title = $("manual-title").value.trim();
    const price = Number($("manual-price").value);
    const date = $("manual-date").value;
    if (!title) return;
    const item = normalizeItem({ title, price, date }, state.items.length);
    if (!item) return;
    state.items.unshift(item);
    state.tweetManuallyEdited = false;
    $("manual-title").value = "";
    $("manual-price").value = "";
    saveState();
    refreshAll();
    showToast("煩悩を1件追加しました");
  });

  // データ管理
  $("btn-export-json").addEventListener("click", exportJsonBackup);
  $("btn-clear-all-data").addEventListener("click", () => {
    if (state.items.length === 0) return;
    if (!confirm("このタブに保存された煩悩リストをすべて消去しますか？（FANZA本体のデータには影響しません）")) {
      return;
    }
    clearPendingPurifyTimers();
    state.items = [];
    state.undoStack = [];
    state.tweetManuallyEdited = false;
    saveState();
    refreshAll();
    showToast("保存データを消去しました");
  });

  // 浄化操作
  $("btn-strike-bell").addEventListener("click", strikeBellOnce);
  $("btn-bell-primary").addEventListener("click", strikeBellOnce);
  $("mobile-fab-bell").addEventListener("click", strikeBellOnce);
  $("btn-purify-all").addEventListener("click", purifyAllItems);
  $("btn-undo").addEventListener("click", undoLast);
  $("btn-reset-purify").addEventListener("click", resetPurified);

  window.addEventListener("scroll", updateMobileFabVisibility, { passive: true });
  window.addEventListener("resize", updateMobileFabVisibility, { passive: true });

  // フィルタ & ソート
  document.querySelectorAll(".pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.listFilter = btn.dataset.filter;
      document.querySelectorAll(".pill-btn").forEach((b) => {
        b.classList.toggle("is-active", b === btn);
      });
      renderOfudaGrid();
    });
  });
  $("sort-select").addEventListener("change", (e) => {
    state.sort = e.target.value;
    renderOfudaGrid();
  });

  // 共有設定
  syncShareInputsFromState();
  const onShareConfigChange = () => {
    state.share.scope = $("share-scope").value;
    state.share.amountMode = $("share-amount-mode").value;
    state.share.titleMode = $("share-title-mode").value;
    state.share.customNote = $("share-custom-note").value;
    state.share.siteUrl = $("share-site-url").value;
    state.share.quoteTweetUrl = $("share-quote-url").value;
    state.tweetManuallyEdited = false;
    saveState();
    updateShareView();
  };
  [
    "share-scope",
    "share-amount-mode",
    "share-title-mode",
    "share-custom-note",
    "share-site-url",
    "share-quote-url",
  ].forEach((id) => {
    $(id).addEventListener("input", onShareConfigChange);
    $(id).addEventListener("change", onShareConfigChange);
  });

  $("tweet-text").addEventListener("input", (e) => {
    state.tweetManuallyEdited = true;
    updateTweetControlsFromText(e.target.value);
  });

  $("btn-copy-tweet").addEventListener("click", () => {
    copyText($("tweet-text").value, "投稿文をコピーしました");
  });

  $("btn-share-with-image").addEventListener("click", () => {
    const canvas = $("share-canvas");
    if (!navigator.share) {
      showToast("お使いの環境は画像直接共有に非対応です。「Xで共有」をご利用ください。");
      return;
    }
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], "bonnou-result.png", { type: "image/png" });
      const quoteUrl = normalizeTweetUrl(state.share.quoteTweetUrl);
      const rawText = $("tweet-text").value;
      const shareData = {
        files: [file],
        text: quoteUrl ? `${rawText}\n${quoteUrl}` : rawText,
      };
      if (navigator.canShare && !navigator.canShare({ files: [file] })) {
        showToast("このブラウザでは画像ファイルの直接共有に非対応です。「Xで共有」をご利用ください。");
        return;
      }
      try {
        await navigator.share(shareData);
      } catch (err) {
        if (err?.name !== "AbortError") {
          showToast("共有に失敗しました。");
        }
      }
    }, "image/png");
  });
}

function init() {
  $("year-filter").replaceChildren(...years.map(y=>new Option(y+'年',y)),new Option('すべて','all'));
  loadState();
  effects = new EffectsEngine($("fx-canvas"));
  bindEvents();
  refreshAll();
  const initialHash = location.hash.replace(/^#/, "");
  if (["import", "purify", "share"].includes(initialHash)) {
    switchView(initialHash, false);
  }
  updateShareView();
}

init();

chrome.runtime.sendMessage({type:'receive'}).then(r=>{
 if(!r?.items?.length)return;
 state.yearFilter=r.year;
 $('year-filter').value=r.year;
 review({items:r.items.map((x,i)=>({...normalizeItem(x,i),base:x.base,suggested:true})),format:'年間取り込み',info:r.year+'年のデジタルコンテンツ配信。割引を価格に応じて配分しています。'+(r.items.length>5000?'先頭5000作品のみ表示しています。':'')});
});