const C='cofre-v12';
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>Promise.all(['./','index.html','css/base.css','css/redesign.css','css/acabamento.css','js/app.js','manifest.json','icon-192.png','icon-512.png'].map(u=>c.add(u).catch(()=>{})))).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{
  const r=e.request; if(r.method!=='GET') return;
  const h=new URL(r.url).hostname;
  if(h==='firestore.googleapis.com'||h.endsWith('.workers.dev')||h.includes('identitytoolkit')||h==='securetoken.googleapis.com'||r.url.includes('/__/auth')||r.url.includes('/fila?')) return;
  e.respondWith(fetch(r).then(res=>{ if(res.ok||res.type==='opaque'){ const cp=res.clone(); caches.open(C).then(c=>c.put(r,cp)); } return res; })
    .catch(()=>caches.match(r).then(m=>m||caches.match('index.html'))));
});
