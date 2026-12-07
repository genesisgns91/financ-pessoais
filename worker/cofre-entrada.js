/* Cofre — Worker de entrada (Cloudflare Workers + KV)
 *
 * Recebe textos de notificações/SMS/e-mails enviados pelo celular (MacroDroid, Tasker, Atalhos...)
 * e guarda numa fila. O app Cofre, com você logado, busca a fila e joga tudo na caixa "A conferir".
 * O Worker NÃO acessa sua conta do banco nem o Firebase: ele só guarda texto por até 30 dias.
 *
 * Cada pessoa usa um código secreto (token) gerado no app. A fila é separada pelo hash do token,
 * então um mesmo Worker pode atender várias pessoas sem uma ver a fila da outra.
 *
 * Rotas (o token vai em ?t=... ou no cabeçalho X-Cofre-Token):
 *   POST /in     corpo: texto puro, ou JSON {"app","title","text"}  → guarda um item
 *   GET  /fila   → {"itens":[{id,recebidoEm,app,title,text}]}
 *   POST /ok     corpo: {"ids":[...]} → apaga os itens já importados
 *
 * Precisa de um KV namespace ligado com o nome ENTRADA (veja o README).
 */
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,X-Cofre-Token',
};
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...CORS } });

async function hashToken(t) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (!env.ENTRADA) return json({ erro: 'KV ENTRADA não configurado' }, 500);
    const url = new URL(req.url);
    const token = url.searchParams.get('t') || req.headers.get('X-Cofre-Token') || '';
    if (token.length < 24) return json({ erro: 'token inválido' }, 401);
    const pref = (await hashToken(token)) + ':';

    if (url.pathname.endsWith('/in') && req.method === 'POST') {
      const bruto = (await req.text()).slice(0, 4000);
      let item;
      try { const j = JSON.parse(bruto); item = { app: String(j.app || ''), title: String(j.title || ''), text: String(j.text || '') }; }
      catch { item = { app: '', title: '', text: bruto }; }
      if (!(item.title + item.text).trim()) return json({ erro: 'vazio' }, 400);
      const id = Date.now().toString(36) + '-' + crypto.randomUUID().slice(0, 8);
      item.id = id; item.recebidoEm = new Date().toISOString();
      await env.ENTRADA.put(pref + id, JSON.stringify(item), { expirationTtl: 60 * 60 * 24 * 30 });
      return json({ ok: true, id });
    }
    if (url.pathname.endsWith('/fila') && req.method === 'GET') {
      const lista = await env.ENTRADA.list({ prefix: pref, limit: 200 });
      const itens = (await Promise.all(lista.keys.map(k => env.ENTRADA.get(k.name)))).filter(Boolean).map(v => JSON.parse(v));
      return json({ itens });
    }
    if (url.pathname.endsWith('/ok') && req.method === 'POST') {
      let ids = [];
      try { ids = (await req.json()).ids || []; } catch { }
      await Promise.all(ids.slice(0, 200).map(id => env.ENTRADA.delete(pref + String(id))));
      return json({ ok: true, apagados: ids.length });
    }
    return json({ erro: 'rota não encontrada' }, 404);
  },
};
