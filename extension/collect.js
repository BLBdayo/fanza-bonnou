(async()=>{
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

function clean(s){
 return s.replace(/[\u200b-\u200f\ufeff\r]/g,'').replace(/\u00a0/g,' ').replace(/[０-９，：－]/g,c=>String.fromCharCode(c.charCodeAt(0)-65248))
 .replace(/お\s*支\s*払\s*い?\s*金\s*額/g,'お支払い金額').replace(/お\s*支\s*払\s*い?\s*内\s*訳/g,'お支払内訳');
}
function parseOne(raw,tableRows){
 const text=clean(raw);
 const date=normalizeDate(text);
 const body=text.slice(text.indexOf('デジタルコンテンツ配信')+'デジタルコンテンツ配信'.length);
 const head=body.split(/お支払内訳|お支払い金額|購入番号/)[0];
 const money=(s)=>Number(s.replace(/[,\s]/g,''));
 const paidMatch=body.match(/お支払い金額\s*[:¥￥]?\s*([\d,]+)\s*円/);
 const grossMatch=body.match(/購入番号\s*[:#]?\s*[\d-]+\s+([0-9,]+)\s*円/);
 const discount=body.match(/クーポン\s*[-−▲]\s*([\d,]+)\s*円/);
 const items=[];
 if(tableRows?.length)items.push(...tableRows);
 else{
   let offset=0;
   for(const m of head.matchAll(/(\d+)\s*個\s*[¥￥]?\s*([\d,]+)\s*円/g)){
     const title=sanitizeTitle(head.slice(offset,m.index));
     if(!title)throw Error('作品名を取得できません');
     items.push({title,base:money(m[2])});offset=m.index+m[0].length;
   }
   if(/\d\s*個/.test(head.slice(offset)))throw Error('末尾の作品価格を取得できません');
 }
 if(!items.length)throw Error('作品行が見つかりません（個数欄 '+(head.match(/個/g)||[]).length+' 件）');
 const gross=items.reduce((sum,x)=>sum+x.base,0);
 if(grossMatch&&money(grossMatch[1])!==gross)throw Error(items.length+'作品の合計 '+gross+'円と明細 '+grossMatch[1]+'円が不一致');
 const paid=paidMatch?money(paidMatch[1]):discount&&grossMatch?gross-money(discount[1]):null;
 if(paid==null)throw Error('お支払い金額を取得できません（'+items.length+'作品）');
 if(!Number.isSafeInteger(gross)||!Number.isSafeInteger(paid)||paid<0||paid>gross)throw Error(items.length+'作品の合計 '+gross+'円と支払額 '+paid+'円が不一致');
 let sum=0,prev=0;
 return items.map(({title,base})=>{
   sum+=base;
   const next=gross?Math.round(sum*paid/gross):0;
   const price=next-prev;prev=next;
   return {date,title,base,price};
 });
}
function fromCells(btn){
 if(!btn)return [];
 for(let box=btn.parentElement;box&&box!==document.body;box=box.parentElement){
   const value=clean(box.innerText||'');
   if(value.split(digital).length>2)break;
   if(!value.includes('個'))continue;
   const rows=[];
   for(const row of box.querySelectorAll('tr,[role=row]')){
     if(!row.getClientRects().length)continue;
     const cells=[...row.children].map(c=>clean(c.innerText||'').trim()).filter(Boolean);
     const pos=cells.findIndex(c=>/^\d+\s*個$/.test(c));
     const cost=cells[pos+1]?.match(/^[¥￥]?\s*([\d,]+)\s*円$/);
     if(pos>0&&cost)rows.push({title:sanitizeTitle(cells[pos-1]),base:normalizePrice(cost[1])});
   }
   if(rows.length)return rows;
 }
 return [];
}
function copyView(){
 const selection=window.getSelection();
 if(!selection||!selection.isCollapsed)return '';
 const range=selection.rangeCount?selection.getRangeAt(0).cloneRange():null;
 try{
   selection.selectAllChildren(document.body);
   return selection.toString();
 }finally{
   selection.removeAllRanges();
   if(range)selection.addRange(range);
 }
}
function parseMonth(records,buttons,manual=false){
 let copied;
 return records.flatMap((raw,i)=>{
   let err;
   try{return parseOne(raw)}catch(e){err=e}
   if(!manual){
     const cells=fromCells(buttons[i]);
     if(cells.length)try{return parseOne(raw,cells)}catch{}
     if(!copied)copied=read(copyView()).purchases;
     if(copied.length===records.length&&normalizeDate(copied[i].raw)===normalizeDate(raw)){
       try{return parseOne(copied[i].raw)}catch{}
     }
   }
   throw Error(normalizeDate(raw)+' の明細（全体の'+(i+1)+'件目）\n'+err.message+'。');
 });
}

if(globalThis.bonnouPanel?.isConnected){globalThis.bonnouPanel.hidden=false;return}
const call=async(type,job)=>{
 const r=await chrome.runtime.sendMessage({type,job});
 if(r?.failure)throw Error(r.failure);
 return r;
};
const host=globalThis.bonnouPanel=document.createElement('div');
host.style.cssText='all:initial;position:fixed;top:12px;right:12px;z-index:2147483647';
const ui=host.attachShadow({mode:'closed'});
ui.innerHTML='<style>*{box-sizing:border-box}section{width:min(355px,94vw);max-height:92vh;overflow:auto;background:#1c1613;color:#fff4df;border:1px solid #c49d57;box-shadow:0 8px 44px #0005;border-radius:12px;padding:18px;font:14px/1.65 Meiryo,sans-serif}b{color:#f1ca83;font-size:18px}select,button{padding:8px 12px;margin:4px 5px 4px 0;background:#40332c;color:white;border:0;border-radius:6px;cursor:pointer;font:inherit}button:disabled{opacity:.45;cursor:default}#run,#open{background:#b9382c}#status{white-space:pre-wrap;color:#f1ca83}#close{float:right;padding:1px 9px}small{display:block;color:#c7bba8}progress{width:100%;accent-color:#bd4030}</style><section><button id="close">×</button><b>煩悩除夜の鐘　3.1</b><p>デジタルコンテンツ配信の明細を月ごとに開きます。集計中はこのページを操作せずにお待ちください。</p><select id="year" aria-label="集計年"></select><button id="run">年間取り込み</button><button id="stop">停止</button><progress id="bar" value="0" max="1"></progress><p id="status"></p><strong id="total"></strong><p><button id="open">除夜の鐘で確認</button><button id="clear">集計を消去</button></p><details id="fallback"><summary>この月だけ貼り付けて再開</summary><p>明細を展開した履歴ページで Ctrl+A → Ctrl+C を押し、下の欄に貼り付けてください。</p><textarea id="paste" style="width:100%;height:65px"></textarea><button id="retry">この月を確認して続行</button></details><small>ブラウザ内で処理します。履歴タブを閉じると集計は消えます。月額料金は対象外です。</small></section>';
document.documentElement.append(host);
const el=id=>ui.getElementById(id);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const ym=s=>{
 const m=s.normalize('NFKC').match(/(20\d{2})\s*[年./-]\s*(\d{1,2})\s*月?/);
 return m?m[1]+'-'+m[2].padStart(2,'0'):'';
};
function menu(){
 return [...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>ym(o.text))&&s.getClientRects().length);
}
function months(){
 return [...new Set([...menu()?.options||[]].filter(o=>!o.disabled).map(o=>ym(o.text)).filter(Boolean))].sort().reverse()
}
function current(){return ym(menu()?.selectedOptions[0]?.text||'')}
const digital='デジタルコンテンツ配信';
function read(source=document.body.innerText){
 const raw=clean(source).replace(/\r/g,'').replace(/\u00a0/g,' ');
 const dates=[...raw.matchAll(/^[ \t]*(20\d\d\/\d{1,2}\/\d{1,2})(?=\s|$)/gm)];
 const parts=dates.map((d,i)=>({month:ym(d[1]),raw:raw.slice(d.index,dates[i+1]?.index)}));
 const purchases=parts.filter(p=>/^\s*\d{4}\/\d+\/\d+\s+デジタルコンテンツ配信/.test(p.raw));
 return {parts,purchases,empty:/購入履歴がありません|該当する.{0,18}(?:ありません|ございません|見つかりません)|購入履歴はありません|ご購入履歴はございません/.test(raw)};
}
function labels(){
 const nodes=[];
 const walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
 while(walk.nextNode()){
   if(walk.currentNode.nodeValue.trim()!==digital)continue;
   const n=walk.currentNode.parentElement;
   if(!n.getClientRects().length)continue;
   const c=n.closest('a,button,summary,[role=button]')||n;
   if(c.closest('form')&&c.matches('button:not([type]),button[type=submit]'))continue;
   if(c.matches('a')&&!/^(?:#.*|javascript:.*|)$/.test(c.getAttribute('href')||''))continue;
   nodes.push(c);
 }
 return nodes;
}
let job=await call('load')||{done:{},months:[],running:false};
let busy=false,stop=false;
const save=()=>call('save',job);
function render(msg){
 const done=Object.keys(job.done),all=Object.values(job.done).flat();
 el('status').textContent=msg;
 el('total').textContent=done.length+' / '+job.months.length+' か月　'+all.length+' 作品　'+all.reduce((a,x)=>a+x.price,0).toLocaleString('ja-JP')+' 円';
 el('bar').max=job.months.length||1;el('bar').value=done.length;
 el('fallback').hidden=busy||!job.target||!!job.done[job.target];el('year').disabled=busy;el('run').disabled=busy||!el('year').value;el('stop').disabled=!busy;
 el('clear').disabled=busy;el('open').disabled=busy||!all.length;
 el('run').textContent=job.months.length>done.length&&job.year===el('year').value?'続きから':'年間取り込み';
}
function check(){if(stop)throw Error('停止しました。「続きから」で再開できます。')}
async function collect(month){
 let tries=0;const seen=new Map();
 while(true){
   check();
   const snapshot=read(),p=snapshot.purchases;
   if(current()!==month||snapshot.parts.some(x=>x.month!==month)||(!snapshot.parts.length&&!snapshot.empty)){
     if(++tries>25)throw Error('月の表示を確認できません。対象月を手動で表示して再開してください。');
     await wait(400);continue;
   }
   p.forEach((x,i)=>{if(/お支払い?金額/.test(x.raw))seen.set(i,x.raw)});const idx=p.findIndex((x,i)=>!seen.has(i)&&! /お支払い?内訳|お支払い?金額/.test(x.raw));
   if(idx<0){
     const next=[...document.querySelectorAll('a,button')].some(n=>n.getClientRects().length&&!n.disabled&&n.getAttribute('aria-disabled')!=='true'&&/^次(?:のページ)?へ$/.test(n.innerText.trim()));
     if(next)throw Error('複数ページの可能性があります。この月は個別に確認してください。');
     if(!p.length){if(labels().length)throw Error('日付と明細の対応を確認できません。');return []}
     const records=p.map((x,i)=>seen.get(i)||x.raw);
     try{return parseMonth(records,labels())}
     catch(first){
       await wait(1100);check();
       const latest=read().purchases;
       if(latest.length!==p.length||current()!==month)throw first;
       return parseMonth(latest.map((x,i)=>x.raw.includes('お支払い金額')?x.raw:records[i]),labels());
     }
   }
   const buttons=labels();
   if(buttons.length!==p.length)throw Error('展開ボタンを特定できません。明細を開いて再開してください。');
   render(month+'　明細を展開中 '+(idx+1)+' / '+p.length);
   const btn=buttons[idx];
   if(btn.getAttribute('aria-expanded')!=='true')btn.click();
   let opened=false;
   for(let k=0;k<25;k++){
     await wait(300);check();
     if(/お支払い?内訳|お支払い?金額/.test(read().purchases[idx]?.raw||'')){opened=true;break}
   }
   if(!opened)throw Error((idx+1)+'件目の展開待ちで停止しました。対象明細を開いて再開してください。');
   if(++tries>p.length+25)throw Error('明細を同時に展開できません。');
 }
}
async function run(){
 if(busy)return;
 busy=true;stop=false;
 let msg='取り込み完了。内容を確認してから浄化してください。';
 try{
   job.running=true;
   for(const month of job.months){
     if(job.done[month])continue;
     check();job.target=month;render(month+'　表示を確認中');
     if(!document.body.innerText.includes('購入履歴'))throw Error('購入履歴ページで再開してください。');
     if(current()!==month){
       if(job.switching===month)throw Error('切り替えに失敗しました。対象月を選んで再開してください。');
       const select=menu(),opt=[...select?.options||[]].find(o=>ym(o.text)===month);
       if(!opt)throw Error('年月の選択欄が見つかりません。');
       job.switching=month;await save();check();
       select.selectedIndex=opt.index;
       select.dispatchEvent(new Event('input',{bubbles:true}));
       select.dispatchEvent(new Event('change',{bubbles:true}));
       await wait(1800);
     }
     check();job.switching=null;
     const items=await collect(month);
     check();job.done[month]=items;await save();render(month+'　'+items.length+'作品を確認');
     await wait(950);
   }
 }catch(e){msg=(job.target||'')+' '+e.message}
 busy=false;job.running=false;job.switching=null;
 try{await save()}catch(e){msg=e.message}
 render(msg);
}
el('retry').onclick=async()=>{
 if(busy||!job.target||job.done[job.target])return;
 try{
   const snap=read(el('paste').value);
   if(!snap.purchases.length||snap.parts.some(x=>x.month!==job.target))throw Error(job.target+' の明細を貼り付けてください。');
   if(current()===job.target&&read().purchases.length>snap.purchases.length)throw Error('決済の件数が不足しています。ページ全体をコピーしてください。');
   const items=parseMonth(snap.purchases.map(x=>x.raw),[],true);
   if(!confirm(job.target+'  '+items.length+'作品、'+items.reduce((a,x)=>a+x.price,0)+'円で続行しますか？'))return;
   job.done[job.target]=items;
   el('paste').value='';await save();run();
 }catch(e){render(e.message)}
};
el('stop').onclick=()=>{stop=true;render('停止中…')};
el('close').onclick=()=>{if(busy){stop=true;render('停止中…')}else host.remove()};
el('open').onclick=()=>call('open');
el('clear').onclick=async()=>{
 if(!confirm('このタブで集計した内容を消去しますか？'))return;
 await call('clear');el('paste').value='';job={months:[],done:{}};render('消去しました。');
};
el('run').onclick=()=>{
 const year=el('year').value;
 if(year!==job.year||job.months.every(m=>job.done[m])){
   if(Object.keys(job.done).length&&!confirm('現在の集計を置き換えますか？'))return;
   job={year,months:months().filter(m=>m.startsWith(year)),done:{}};
 }
 run();
};
el('year').onchange=()=>render('選択した年の表示可能な月を集計します。');
for(let i=0;i<25&&!menu();i++)await wait(300);
for(const y of new Set(months().map(m=>m.slice(0,4))))el('year').add(new Option(y+'年',y));
if(job.year)el('year').value=job.year;
render(menu()?'表示できる月を新しい順に取り込みます。':'年月の選択欄が見つかりません。購入履歴で開いてください。');
if(job.running&&Date.now()-job.updated<120000&&menu())run();

})()