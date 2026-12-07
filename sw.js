const C='cofre-v15';
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>Promise.all(['./','index.html','css/base.css','css/redesign.css','css/acabamento.css','css/tema.css','js/app.js','manifest.json','icon-192.png','icon-512.png'].map(u=>c.add(u).catch(()=>{})))).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C&&x!=='cofre-compartilhado').map(x=>caches.delete(x)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{
  const r=e.request;
  // Compartilhar com o Cofre (share_target do manifest): guarda o que chegou e abre o app
  if(r.method==='POST'&&new URL(r.url).pathname.endsWith('/compartilhar')){
    e.respondWith((async()=>{
      try{
        const f=await r.formData(), c=await caches.open('cofre-compartilhado'), arqs=f.getAll('arquivos').filter(x=>x&&x.size);
        for(let i=0;i<arqs.length;i++) await c.put('/compartilhado/'+i,new Response(arqs[i],{headers:{'Content-Type':arqs[i].type||'application/octet-stream','X-Nome':encodeURIComponent(arqs[i].name||'arquivo')}}));
        await c.put('/compartilhado/meta',new Response(JSON.stringify({title:f.get('title')||'',text:f.get('text')||'',url:f.get('url')||'',arquivos:arqs.length}),{headers:{'Content-Type':'application/json'}}));
      }catch(_){}
      return Response.redirect('./?acao=compartilhado',303);
    })());
    return;
  }
  if(r.method!=='GET') return;
  const h=new URL(r.url).hostname;
  if(h==='firestore.googleapis.com'||h.endsWith('.workers.dev')||h.includes('identitytoolkit')||h==='securetoken.googleapis.com'||r.url.includes('/__/auth')||r.url.includes('/fila?')) return;
  e.respondWith(fetch(r).then(res=>{ if(res.ok||res.type==='opaque'){ const cp=res.clone(); caches.open(C).then(c=>c.put(r,cp)); } return res; })
    .catch(()=>caches.match(r).then(m=>m||caches.match('index.html'))));
});
