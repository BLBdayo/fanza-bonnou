const db=chrome.storage.session;
const get=async id=>(await db.get(String(id)))[id];
async function inject(id){
 await chrome.scripting.executeScript({target:{tabId:id},files:['collect.js']});
}
chrome.action.onClicked.addListener(async tab=>{
 const u=new URL(tab.url||'about:blank');
 if(u.protocol!=='https:'||!/(^|\.)(dmm\.com|dmm\.co\.jp|fanza\.jp|fanza\.com)$/i.test(u.hostname)){
   await chrome.tabs.create({url:chrome.runtime.getURL('bell.html')});return;
 }
 await inject(tab.id);
});
chrome.tabs.onUpdated.addListener(async(id,change,tab)=>{
 if(change.status!=='complete')return;
 const job=await get(id);
 if(job?.running && tab.url && new URL(tab.url).origin===job.origin && Date.now()-job.updated<120000){
  try{await inject(id)}catch{}
 }
});
chrome.tabs.onRemoved.addListener(id=>db.remove(String(id)));
chrome.runtime.onMessage.addListener((m,s,respond)=>{
 (async()=>{
   const id=s.tab.id;
   if(m.type==='receive' && s.url.startsWith(chrome.runtime.getURL('bell.html'))){
     const pending=await get(id);
     if(pending?.transfer){await db.remove(String(id));return pending.transfer}
     return null;
   }
   if(s.frameId!==0||!s.url.startsWith('https:'))return null;
   const origin=new URL(s.url).origin;
   const job=await get(id);
   if(m.type==='load')return job?.origin===origin?job:null;
   if(m.type==='save'){
     await db.set({[id]:{...m.job,origin,updated:Date.now()}});return true;
   }
   if(m.type==='clear'){await db.remove(String(id));return true}
   if(m.type==='open'&&job?.origin===origin){
     const target=await chrome.tabs.create({url:'about:blank',active:false});
     await db.set({[target.id]:{transfer:{year:job.year,items:Object.values(job.done).flat()}}});
     await chrome.tabs.update(target.id,{active:true,url:chrome.runtime.getURL('bell.html')});return true;
   }
 })().then(respond,e=>respond({failure:e.message}));
 return true;
});
