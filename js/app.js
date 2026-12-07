import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut, signInWithCredential } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, getDocs, writeBatch, persistentLocalCache, persistentMultipleTabManager, collection, doc, addDoc, updateDoc, deleteDoc,
  onSnapshot, setDoc, getDoc, getDocFromServer, getDocsFromServer
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
 
const firebaseConfig = {
  apiKey: "AIzaSyDjYRnGbQw_TE4t1JPlKq9j0Hy-Nw1mSFU",
  authDomain: "financ-pessoais.firebaseapp.com",
  projectId: "financ-pessoais",
  storageBucket: "financ-pessoais.firebasestorage.app",
  messagingSenderId: "224049517933",
  appId: "1:224049517933:web:51457e9d35e1662f1e7664"
};
const app = initializeApp(firebaseConfig);
const db = initializeFirestore(app,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})});
const auth = getAuth(app);

/* ---------- dados por usuário: tudo fica em users/{uid}/... ---------- */
let uid = null;
const col = (...p)=>collection(db,'users',uid,...p);
const dref = (...p)=>doc(db,'users',uid,...p);
/* Dentro do app Android do Cofre (pasta android/) existe a ponte window.CofreAndroid; no navegador é null */
const ANDROID = window.CofreAndroid || null;
const PARAMS_INICIO = new URLSearchParams(location.search);
 
/* ---------- estado em memória ---------- */
const state = {
  categorias: [], tipos: [], classes: [], contas: [], formas: [], cartoes: [],
  despesas: [], receitas: [], transferencias: [], metas: [], dividas: [], entrada: [], notificacoes: [], ia: {}, config: { mesesRetroativos: [] }
};
const openMonths = new Set();
const openInvoices = new Set();
let ocultarRetroativos = localStorage.getItem('cofre_ocultarRetroativos') === '1';
let seeded = false;
function genId(){ return 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2,9); }
function round2(n){ return Math.round(n*100)/100; }
const RECORRENCIA_LABELS = { fixo:'Mensal fixo', variavel_mensal:'Mensal variável', ocasional:'Ocasional', variavel:'Variável' };
const RECORRENCIA_HELP = {
  fixo: 'Mesmo valor todo mês — ao lançar, preenche automaticamente os próximos meses com o mesmo valor.',
  variavel_mensal: 'Ocorre todo mês mas o valor muda — os próximos meses vêm pré-preenchidos com o último valor lançado, só confirme ou ajuste.',
  ocasional: 'Compra pontual — não se repete nos próximos meses.',
  variavel: 'Pode ou não ocorrer — não preenche os próximos meses automaticamente.',
};
const MESES_AUTOFILL = 24;
 
/* ---------- helpers ---------- */
const BRL = new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL' });
const fmt = v => BRL.format(Number(v)||0);
const byId = (arr,id) => arr.find(x=>x.id===id);
const MESES_NOMES = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];
 
function todayKey(){
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
}
function addMonths(key, n){
  let [y,m] = key.split('-').map(Number);
  m += n;
  y += Math.floor((m-1)/12);
  m = ((m-1)%12+12)%12 + 1;
  return `${y}-${String(m).padStart(2,'0')}`;
}
function monthLabel(key){
  const [y,m] = key.split('-').map(Number);
  return `${MESES_NOMES[m-1]} ${y}`;
}
function monthOrder(key){
  const [y,m] = key.split('-').map(Number);
  return y*12+m;
}
function getMonthsList(){
  const start = todayKey();
  const base = [];
  for(let i=0;i<12;i++) base.push(addMonths(start,i));
  const extra = new Set();
  state.despesas.forEach(d=>extra.add(d.mes));
  state.receitas.forEach(r=>extra.add(r.mes));
  (state.config.mesesRetroativos||[]).forEach(m=>extra.add(m));
  const all = new Set([...base, ...extra]);
  return [...all].sort((a,b)=>monthOrder(a)-monthOrder(b));
}
function toast(msg){
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(()=>t.classList.remove('show'), 2400);
}
function svgIcon(name){
  const icons = {
    plus:'<path d="M12 5v14M5 12h14"/>',
    edit:'<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    trash:'<path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
    chevron:'<path d="M6 9l6 6 6-6"/>',
    x:'<path d="M18 6 6 18M6 6l12 12"/>',
    fastforward:'<path d="M5 4v16l9-8Z"/><path d="M14 4v16l9-8Z"/>'
  };
  return `<svg class="icon" viewBox="0 0 24 24">${icons[name]||''}</svg>`;
}
 
const ESS={essencial:'Essencial',reduzivel:'Reduzível',superfluo:'Supérfluo'};
const esc=t=>String(t==null?'':t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function receitaRecebida(r){ return r.recebido ?? (monthOrder(r.mes) <= monthOrder(todayKey())); }
function netPrev(f){
  const rp=state.receitas.filter(r=>f(r.mes)&&!receitaRecebida(r)).reduce((s,r)=>s+Number(r.valor||0),0);
  const dp=state.despesas.filter(d=>f(d.mes)&&!d.pago).reduce((s,d)=>s+Number(d.valor||0),0);
  return rp-dp;
}
/* ---------- seed inicial ---------- */
async function seedIfEmpty(){
  if(seeded) return;
  const configRef = dref('meta','geral');
  const snap = await getDoc(configRef);
  if(!snap.exists()){
    await setDoc(configRef, { mesesRetroativos: [], seeded:true });
  } else if(snap.data().seeded){
    seeded = true; return;
  }
  seeded = true;
 
  const catCol = col('categorias');
  const catSnap = await getDoc(dref('meta','catCheck')).catch(()=>null);
  // só semeia se as coleções realmente estiverem vazias (checado via onSnapshot no primeiro load)
  setTimeout(async ()=>{
    if(state.categorias.length===0){
      const defaults = [
        {nome:'Casa', cor:'#5b9dff', icone:'🏠', subcategorias:['Energia','Água','Internet','Gás','Condomínio','Aluguel']},
        {nome:'Alimentação', cor:'#ffc24b', icone:'🍽️', subcategorias:['Mercado','Restaurante','Delivery']},
        {nome:'Transporte', cor:'#2fe0a8', icone:'🚗', subcategorias:['Combustível','Uber/Táxi','Manutenção','Estacionamento']},
        {nome:'Saúde', cor:'#ff6b81', icone:'💊', subcategorias:['Plano de saúde','Farmácia','Consultas']},
        {nome:'Lazer', cor:'#b98cff', icone:'🎮', subcategorias:['Streaming','Cinema','Viagens','Hobbies']},
        {nome:'Outros', cor:'#9ba0c2', icone:'📦', subcategorias:['Diversos']},
      ];
      for(const c of defaults) await addDoc(catCol, c);
    }
    if(state.tipos.length===0){
      const tiposDefault = [
        {nome:'Fixa', recorrencia:'fixo'},
        {nome:'Mensal variável', recorrencia:'variavel_mensal'},
        {nome:'Ocasional', recorrencia:'ocasional'},
        {nome:'Variável', recorrencia:'variavel'},
      ];
      for(const t of tiposDefault) await addDoc(col('tipos'), t);
    }
    if(state.classes.length===0){
      const defaults = [
        {nome:'Fundamental', metaPercentual:50, cor:'#5b9dff'},
        {nome:'Lazer', metaPercentual:30, cor:'#b98cff'},
        {nome:'Investimento', metaPercentual:20, cor:'#2fe0a8'},
      ];
      for(const c of defaults) await addDoc(col('classes'), c);
    }
    if(state.formas.length===0){
      for(const nome of ['Débito automático','Cartão de crédito','PIX','Boleto','Dinheiro']) await addDoc(col('formasPagamento'), {nome});
    }
    if(state.contas.length===0){
      await addDoc(col('contas'), {nome:'Conta Principal', cor:'#2fe0a8', icone:'🏦', saldoInicial:0});
    }
  }, 900);
}
 
/* ---------- listeners firestore ---------- */
function listen(colName, stateKey, renderFn){
  onSnapshot(col(colName), snap=>{
    state[stateKey] = snap.docs.map(d=>({id:d.id, ...d.data()}));
    renderFn();
  }, err=>{ console.error(colName, err); toast('Erro ao carregar '+colName+'. Verifique as regras do Firestore.'); });
}
 
function startListeners(){
onSnapshot(dref('meta','ia'), snap=>{ state.ia = snap.exists()? snap.data() : {}; renderConfigIA(); });
onSnapshot(dref('meta','geral'), snap=>{
  state.config = snap.exists()? snap.data() : {mesesRetroativos:[]};
  renderDespesas();
  renderDashboards();
  renderSaldoTotal(); renderConfigPlano(); renderConfigEntrada(); renderConfigAuto(); renderConfigAndroid(); buscarFilaNotificacoes(); sincronizarAndroid(true);
});
 
listen('categorias','categorias', ()=>{ renderDespesas(); renderConfigCategorias(); renderDashboards(); });
listen('tipos','tipos', ()=>{ renderDespesas(); renderConfigTipos(); renderDashboards(); });
listen('classes','classes', ()=>{ renderDespesas(); renderConfigClasses(); renderDashboards(); });
listen('formasPagamento','formas', ()=>{ renderDespesas(); renderConfigFormas(); renderDashboards(); });
listen('contas','contas', ()=>{ renderConfigPlano(); renderContas(); renderDespesas(); renderReceitas(); renderSaldoTotal(); renderCartoes(); renderDashboards(); });
listen('cartoes','cartoes', ()=>{ renderDespesas(); renderContas(); renderCartoes(); renderSaldoTotal(); renderDashboards(); });
listen('despesas','despesas', ()=>{ splashPronto('dados'); renderDespesas(); renderContas(); renderSaldoTotal(); renderCartoes(); renderDashboards(); });
listen('receitas','receitas', ()=>{ renderReceitas(); renderContas(); renderSaldoTotal(); renderDashboards(); });
listen('transferencias','transferencias', ()=>{ renderContas(); renderSaldoTotal(); renderDashboards(); });
listen('metas','metas', ()=>{ renderContas(); });
listen('dividas','dividas', ()=>{ renderDividas(); renderSaldoTotal(); });
listen('entrada','entrada', ()=>{ renderEntradaAviso(); });
listen('notificacoes','notificacoes', ()=>{ processarNotificacoesAndroid(); });
 
seedIfEmpty();
}

/* ---------- saldo total ---------- */
function saldoConta(contaId){
  const conta = byId(state.contas, contaId);
  if(!conta) return 0;
  const receitasConta = state.receitas.filter(r=>r.contaId===contaId && receitaRecebida(r)).reduce((s,r)=>s+Number(r.valor||0),0);
  const despesasPagas = state.despesas.filter(d=>!d.cartaoId && d.contaId===contaId && d.pago).reduce((s,d)=>s+Number(d.valor||0),0);
  const cartoesDaConta = state.cartoes.filter(c=>c.contaId===contaId).map(c=>c.id);
  const faturasPagas = state.despesas.filter(d=>d.cartaoId && cartoesDaConta.includes(d.cartaoId) && d.pago).reduce((s,d)=>s+Number(d.valor||0),0);
  const tIn=state.transferencias.filter(t=>t.destinoId===contaId).reduce((s,t)=>s+Number(t.valor||0),0);
  const tOut=state.transferencias.filter(t=>t.origemId===contaId).reduce((s,t)=>s+Number(t.valor||0),0);
  return Number(conta.saldoInicial||0) + receitasConta - despesasPagas - faturasPagas + tIn - tOut;
}
function faturaTotal(cartaoId, mes){
  return state.despesas.filter(d=>d.cartaoId===cartaoId && d.mes===mes).reduce((s,d)=>s+Number(d.valor||0),0);
}
function limiteUsadoCartao(cartaoId){
  return state.despesas.filter(d=>d.cartaoId===cartaoId && !d.pago).reduce((s,d)=>s+Number(d.valor||0),0);
}
function renderSaldoTotal(){
  const total = state.contas.reduce((s,c)=>s+saldoConta(c.id),0);
  const el = document.getElementById('saldoTotalDisplay');
  animarNumero(el,total);
  el.className = 'val mono ' + (total>=0?'pos':'neg');
  const proj = total + netPrev(()=>true), ep = document.getElementById('saldoProjDisplay');
  if(ep){ ep.textContent = fmt(proj); ep.style.color = proj>=0?'var(--emerald)':'var(--rose)'; }
  renderInicio(); renderPlano(); renderDividas();
}
 
/* ---------- DESPESAS ---------- */
function renderDespesas(){
  popularFiltroCat(); renderVencimentos();
  renderClassesResumo();
  const container = document.getElementById('mesesContainer');
  const chkRetro = document.getElementById('chkOcultarRetroativos');
  if(chkRetro) chkRetro.checked = ocultarRetroativos;
  let months = getMonthsList();
  if(ocultarRetroativos){
    const hojeOrd = monthOrder(todayKey());
    months = months.filter(m=>monthOrder(m) >= hojeOrd);
  }
  container.innerHTML = months.map(mes=>{
    const despesasMes = state.despesas.filter(d=>d.mes===mes && passaFiltro(d));
    if(filtroAtivo() && !despesasMes.length) return '';
    const total = despesasMes.reduce((s,d)=>s+Number(d.valor||0),0);
    const pago = despesasMes.filter(d=>d.pago).reduce((s,d)=>s+Number(d.valor||0),0);
    const pendente = total-pago;
    const pct = total>0 ? (pago/total)*100 : 0;
    const r = 20, circ = 2*Math.PI*r;
    const offset = circ - (pct/100)*circ;
    const isOpen = openMonths.has(mes) || filtroAtivo();
    const soltas = despesasMes.filter(d=>!d.cartaoId).slice().sort((a,b)=>Number(b.valor||0)-Number(a.valor||0));
    const cartaoIdsNoMes = [...new Set(despesasMes.filter(d=>d.cartaoId).map(d=>d.cartaoId))]
      .sort((a,b)=>faturaTotal(b,mes) - faturaTotal(a,mes));
    const rows = cartaoIdsNoMes.map(cid=>invoiceRowHtml(cid, mes)).join('') +
      soltas.map(d=>expenseRowHtml(d)).join('');
    const isCurrent = mes===todayKey();
    return `
    <div class="month-card ${isOpen?'open':''} ${isCurrent?'is-current-month':''}" data-mes="${mes}">
      <div class="month-head" data-toggle="${mes}">
        <div class="ring-wrap">
          <svg viewBox="0 0 48 48">
            <circle class="ring-bg" cx="24" cy="24" r="${r}" fill="none" stroke-width="5"/>
            <circle class="ring-fg" cx="24" cy="24" r="${r}" fill="none" stroke-width="5"
              stroke-dasharray="${circ}" stroke-dashoffset="${total>0?offset:circ}"/>
          </svg>
        </div>
        <div class="month-info">
          <div class="name">${monthLabel(mes)}${isCurrent?'<span class="badge-atual">Mês atual</span>':''}</div>
          <div class="sub">${despesasMes.length} despesa${despesasMes.length!==1?'s':''}</div>
        </div>
        <div class="month-stats">
          <div class="stat"><div class="k">Total</div><div class="v mono">${fmt(total)}</div></div>
          <div class="stat"><div class="k">Real (pago)</div><div class="v mono pago">${fmt(pago)}</div></div>
          <div class="stat"><div class="k">Previsto</div><div class="v mono pendente">${fmt(pendente)}</div></div>
        </div>
        <div class="chevron">${svgIcon('chevron')}</div>
      </div>
      <div class="month-body">
        <div class="row-between" style="margin-bottom:10px;">
          <div></div>
          <button class="btn btn-primary btn-sm" data-add-despesa="${mes}">${svgIcon('plus')} Nova despesa</button>
        </div>
        ${rows || '<div class="empty-msg">Nenhuma despesa neste mês ainda.</div>'}
      </div>
    </div>`;
  }).join('');
 
  container.querySelectorAll('[data-toggle]').forEach(el=>{
    el.addEventListener('click', ()=>{
      const mes = el.dataset.toggle;
      if(openMonths.has(mes)) openMonths.delete(mes); else openMonths.add(mes);
      renderDespesas();
    });
  });
  container.querySelectorAll('[data-add-despesa]').forEach(el=>{
    el.addEventListener('click', (e)=>{ e.stopPropagation(); openDespesaModal(null, el.dataset.addDespesa); });
  });
  container.querySelectorAll('[data-toggle-status]').forEach(el=>{
    el.addEventListener('click', async (e)=>{
      e.stopPropagation();
      const id = el.dataset.toggleStatus;
      const d = byId(state.despesas, id);
      await updateDoc(dref('despesas',id), { pago: !d.pago });
    });
  });
  container.querySelectorAll('[data-edit-despesa]').forEach(el=>{
    el.addEventListener('click', (e)=>{ e.stopPropagation(); openDespesaModal(el.dataset.editDespesa); });
  });
  container.querySelectorAll('[data-antecipar-despesa]').forEach(el=>{
    el.addEventListener('click', (e)=>{ e.stopPropagation(); openAntecipacaoModal(el.dataset.anteciparDespesa); });
  });
  container.querySelectorAll('[data-adiar-despesa]').forEach(el=>{
    el.addEventListener('click', (e)=>{ e.stopPropagation(); openAntecipacaoModal(el.dataset.adiarDespesa,'adiar'); });
  });
  container.querySelectorAll('[data-del-despesa]').forEach(el=>{
    el.addEventListener('click', async (e)=>{
      e.stopPropagation();
      const d = byId(state.despesas, el.dataset.delDespesa);
      if(d && d.parcelamentoId){
        const serie = state.despesas.filter(x=>x.parcelamentoId===d.parcelamentoId);
        const op = await escolher('Excluir parcela', 'Esta despesa faz parte de uma compra parcelada.', [['esta','Excluir só esta parcela'],['todas',`Excluir as ${serie.length} parcelas`,'perigo']]);
        if(op==='todas'){
          for(const item of serie) await deleteDoc(dref('despesas', item.id));
          toast('Parcelas excluídas.');
        } else if(op==='esta'){
          await deleteDoc(dref('despesas', d.id));
          toast('Parcela excluída.');
        }
      } else if(d && d.recorrenciaId){
        const serie = state.despesas.filter(x=>x.recorrenciaId===d.recorrenciaId && monthOrder(x.mes)>=monthOrder(d.mes));
        const op = await escolher('Excluir despesa mensal', 'Esta despesa se repete todo mês.', [['este','Excluir só este mês'],['futuras',`Excluir este mês e os próximos (${serie.length})`,'perigo']]);
        if(op==='futuras'){
          for(const item of serie) await deleteDoc(dref('despesas', item.id));
          toast('Recorrência futura excluída.');
        } else if(op==='este'){
          await deleteDoc(dref('despesas', d.id));
          toast('Despesa excluída.');
        }
      } else if(confirm('Excluir esta despesa?')){
        await deleteDoc(dref('despesas', el.dataset.delDespesa));
        toast('Despesa excluída.');
      }
    });
  });
  container.querySelectorAll('[data-toggle-invoice]').forEach(el=>{
    el.addEventListener('click', ()=>{
      const key = el.dataset.toggleInvoice;
      if(openInvoices.has(key)) openInvoices.delete(key); else openInvoices.add(key);
      renderDespesas();
    });
  });
  container.querySelectorAll('[data-toggle-invoice-status]').forEach(el=>{
    el.addEventListener('click', async (e)=>{
      e.stopPropagation();
      const [mes, cartaoId] = el.dataset.toggleInvoiceStatus.split('|');
      const itens = state.despesas.filter(d=>d.cartaoId===cartaoId && d.mes===mes);
      const todasPagas = itens.length>0 && itens.every(d=>d.pago);
      const novoStatus = !todasPagas;
      await Promise.all(itens.map(d=>updateDoc(dref('despesas', d.id), { pago: novoStatus })));
      toast(novoStatus ? 'Fatura marcada como paga.' : 'Fatura marcada como pendente.');
    });
  });
}
 
function expenseRowHtml(d, isCardItem){
  const cat = byId(state.categorias, d.categoriaId);
  const tipo = byId(state.tipos, d.tipoId);
  const classe = byId(state.classes, d.classeId);
  const conta = byId(state.contas, d.contaId);
  const forma = byId(state.formas, d.formaPagamentoId);
  return `
    <div class="expense-row ${!d.pago?'is-previsto':''}">
      <div class="icon-badge" style="background:${cat?cat.cor+'22':'#33385522'}">${cat?cat.icone:'💳'}</div>
      <div class="exp-main">
        <div class="desc">${d.descricao||''}</div>
        <div class="exp-tags">
          ${cat?`<span class="tag">${cat.nome}${d.subcategoria?' • '+d.subcategoria:''}</span>`:''}
          ${tipo?`<span class="tag">${tipo.nome}</span>`:''}
          ${classe?`<span class="tag">${classe.nome}</span>`:''}
          ${d.essencialidade?`<span class="tag">${ESS[d.essencialidade]}</span>`:''}
          ${!isCardItem && conta?`<span class="tag">${conta.icone||''} ${conta.nome}</span>`:''}
          ${forma?`<span class="tag">${forma.nome}</span>`:''}
          ${d.parcelamentoId?`<span class="tag parcela">Parcela ${d.parcelaAtual}/${d.parcelaTotal}</span>`:''}
          ${d.antecipada?`<span class="tag antecipada">Antecipada de ${monthLabel(d.mesOriginal)}</span>`:''}
          ${d.adiada?`<span class="tag antecipada">Adiada de ${monthLabel(d.mesOriginal)}</span>`:''}
          ${d.recorrenciaId && d.recorrenciaTipo==='fixo'?`<span class="tag recorrente">Fixo mensal</span>`:''}
          ${d.recorrenciaId && d.recorrenciaTipo==='variavel_mensal'?`<span class="tag ${d.sugerido?'sugestao':'recorrente'}">${d.sugerido?'Sugestão — confira o valor':'Mensal variável'}</span>`:''}
        </div>
      </div>
      <div class="exp-val">${fmt(d.valor)}</div>
      ${isCardItem
        ? `<span class="tag" style="align-self:center;">${d.pago?'Na fatura paga':'Na fatura'}</span>`
        : `<button class="status-btn ${d.pago?'pago':'pendente'}" data-toggle-status="${d.id}">${d.pago?'Pago':'Previsto'}</button>`}
      <div class="exp-actions">
        ${d.parcelamentoId && d.parcelaAtual > 1
          ? `<button class="btn btn-icon" data-antecipar-despesa="${d.id}" title="Antecipar parcela" style="color:var(--blue);">${svgIcon('fastforward')}</button>`
          : ''}
        ${d.parcelamentoId?`<button class="btn btn-icon" data-adiar-despesa="${d.id}" title="Adiar parcela" style="color:var(--amber);transform:scaleX(-1);">${svgIcon('fastforward')}</button>`:''}
        <button class="btn btn-icon" data-edit-despesa="${d.id}">${svgIcon('edit')}</button>
        <button class="btn btn-icon" data-del-despesa="${d.id}" style="color:var(--rose);">${svgIcon('trash')}</button>
      </div>
    </div>`;
}
 
function invoiceRowHtml(cartaoId, mes){
  const cartao = byId(state.cartoes, cartaoId);
  if(!cartao) return '';
  const itens = state.despesas.filter(d=>d.cartaoId===cartaoId && d.mes===mes && passaFiltro(d));
  const total = itens.reduce((s,d)=>s+Number(d.valor||0),0);
  const todasPagas = itens.length>0 && itens.every(d=>d.pago);
  const key = mes+'|'+cartaoId;
  const isOpen = openInvoices.has(key);
  const rows = itens.slice().sort((a,b)=>(a.vencimento||0)-(b.vencimento||0)).map(d=>expenseRowHtml(d, true)).join('');
  return `
    <div class="invoice-row ${isOpen?'open':''}" data-invoice="${key}">
      <div class="invoice-head" data-toggle-invoice="${key}">
        <div class="icon-badge" style="background:${(cartao.cor||'#b98cff')+'22'}">${cartao.icone||'💳'}</div>
        <div class="exp-main">
          <div class="desc">Fatura ${cartao.nome}</div>
          <div class="exp-tags"><span class="tag">${itens.length} compra${itens.length!==1?'s':''}</span>${cartao.diaVencimento?`<span class="tag">vence dia ${cartao.diaVencimento}</span>`:''}</div>
        </div>
        <div class="exp-val">${fmt(total)}</div>
        <button class="status-btn ${todasPagas?'pago':'pendente'}" data-toggle-invoice-status="${key}">${todasPagas?'Fatura paga':'Fatura prevista'}</button>
        <div class="chevron" style="margin-left:4px;">${svgIcon('chevron')}</div>
      </div>
      <div class="invoice-body">
        ${rows || '<div class="empty-msg">Nenhuma compra nesta fatura.</div>'}
      </div>
    </div>`;
}
 
function renderClassesResumo(){
  const card = document.getElementById('classesResumoCard');
  const body = document.getElementById('classesResumoBody');
  if(state.classes.length===0){ card.style.display='none'; return; }
  card.style.display='block';
  const mes = todayKey();
  const totalReceitas = state.receitas.filter(r=>r.mes===mes).reduce((s,r)=>s+Number(r.valor||0),0);
  body.innerHTML = state.classes.map(c=>{
    const gasto = state.despesas.filter(d=>d.classeId===c.id && d.mes===mes).reduce((s,d)=>s+Number(d.valor||0),0);
    const realPct = totalReceitas>0 ? (gasto/totalReceitas*100) : 0;
    const meta = Number(c.metaPercentual||0);
    return `
      <div class="bar-row">
        <div class="bl"><span>${c.nome}</span><span>${fmt(gasto)} • real ${realPct.toFixed(0)}% / meta ${meta}%</span></div>
        <div class="bar-track">
          <div class="bar-fill" style="width:${Math.min(realPct,100)}%; background:${c.cor||'#2fe0a8'};"></div>
          <div class="bar-target" style="left:${Math.min(meta,100)}%;"></div>
        </div>
      </div>`;
  }).join('') + (totalReceitas===0?'<div class="empty-msg">Cadastre receitas no mês atual para calcular os percentuais.</div>':'');
}
 
/* ---------- DASHBOARDS ---------- */
function anoAtualJan(){
  const [y] = todayKey().split('-').map(Number);
  return `${y}-01`;
}

function dashboardEls(){
  return {
    periodoInicio: document.getElementById('dashPeriodoInicio'),
    periodoFim: document.getElementById('dashPeriodoFim'),
    resumoBody: document.getElementById('dashResumoBody'),
    porMesBody: document.getElementById('dashPorMesBody'),
    rankDimensao: document.getElementById('rankDimensao'),
    rankMesInicio: document.getElementById('rankMesInicio'),
    rankMesFim: document.getElementById('rankMesFim'),
    rankBody: document.getElementById('rankBody'),
    dimensao: document.getElementById('dashDimensao'),
    valorWrap: document.getElementById('dashCategoriaWrap'),
    valorLabel: document.getElementById('dashValorLabel'),
    valor: document.getElementById('dashValor'),
    subWrap: document.getElementById('dashSubWrap'),
    sub: document.getElementById('dashSub'),
    mesInicio: document.getElementById('dashMesInicio'),
    mesFim: document.getElementById('dashMesFim'),
    chart: document.getElementById('dashChartComparativo'),
    mes523: document.getElementById('dash523Mes'),
    filtro523: document.getElementById('dash523Filtro'),
    subWrap523: document.getElementById('dash523SubWrap'),
    subLabel523: document.getElementById('dash523SubLabel'),
    sub523: document.getElementById('dash523Sub'),
    body523: document.getElementById('dash523Body'),
  };
}

function populateSelectPreserving(sel, options, placeholder){
  if(!sel) return;
  const prev = sel.value;
  sel.innerHTML = (placeholder? `<option value="">${placeholder}</option>`:'') + options.map(o=>`<option value="${o.value}">${o.label}</option>`).join('');
  if([...sel.options].some(o=>o.value===prev)) sel.value = prev;
  else if(placeholder) sel.value = '';
}

function populateMonthSelect(sel, defaultVal){
  if(!sel) return;
  const months = getMonthsList();
  const prev = sel.dataset.inited ? sel.value : defaultVal;
  sel.innerHTML = months.map(m=>`<option value="${m}">${monthLabel(m)}</option>`).join('');
  if(months.includes(prev)) sel.value = prev; else sel.value = months[months.length-1];
  sel.dataset.inited = '1';
}

let dashInited = false;
function initDashboards(){
  if(dashInited) return;
  dashInited = true;
  const els = dashboardEls();
  if(!els.dimensao) return;
  els.dimensao.addEventListener('change', ()=>{ updateDashValorUI(); renderComparativo(); });
  els.valor.addEventListener('change', ()=>{ updateDashSubUI(); renderComparativo(); });
  els.sub.addEventListener('change', renderComparativo);
  els.mesInicio.addEventListener('change', renderComparativo);
  els.mesFim.addEventListener('change', renderComparativo);
  els.mes523.addEventListener('change', render523);
  els.filtro523.addEventListener('change', ()=>{ update523SubUI(); render523(); });
  els.sub523.addEventListener('change', render523);

  els.periodoInicio.addEventListener('change', ()=>{ renderResumoPeriodo(); renderPorMes(); renderEconomia(); renderCharts(); renderDim(); });
  els.periodoFim.addEventListener('change', ()=>{ renderResumoPeriodo(); renderPorMes(); renderEconomia(); renderCharts(); renderDim(); });
  els.rankDimensao.addEventListener('change', renderRanking);
  els.rankMesInicio.addEventListener('change', renderRanking);
  els.rankMesFim.addEventListener('change', renderRanking);
}

function periodoRange(selInicio, selFim){
  const mesIniSel = selInicio.value, mesFimSel = selFim.value;
  if(!mesIniSel || !mesFimSel) return null;
  let start = monthOrder(mesIniSel), end = monthOrder(mesFimSel);
  if(start>end){ const t=start; start=end; end=t; }
  return {start, end};
}

/* ---------- Resumo do período: Receitas x Despesas (agrupado) ---------- */
function renderResumoPeriodo(){
  const els = dashboardEls();
  if(!els.resumoBody) return;
  const range = periodoRange(els.periodoInicio, els.periodoFim);
  if(!range) return;
  const { start, end } = range;
  const receitas = state.receitas.filter(r=>monthOrder(r.mes)>=start && monthOrder(r.mes)<=end).reduce((s,r)=>s+Number(r.valor||0),0);
  const despesas = state.despesas.filter(d=>monthOrder(d.mes)>=start && monthOrder(d.mes)<=end).reduce((s,d)=>s+Number(d.valor||0),0);
  const saldo = receitas - despesas;
  const aPagar = state.despesas.filter(d=>monthOrder(d.mes)>=start && monthOrder(d.mes)<=end && !d.pago).reduce((s,d)=>s+Number(d.valor||0),0);
  const pctComp = receitas>0 ? despesas/receitas*100 : 0;
  const max = Math.max(1, receitas, despesas);
  els.resumoBody.innerHTML = `
    <div class="resumo-stats">
      <div class="stat"><div class="k">Total recebido</div><div class="v mono" style="color:var(--emerald)">${fmt(receitas)}</div></div>
      <div class="stat"><div class="k">Total gasto</div><div class="v mono" style="color:var(--rose)">${fmt(despesas)}</div></div>
      <div class="stat"><div class="k">Saldo do período</div><div class="v mono" style="color:${saldo>=0?'var(--emerald)':'var(--rose)'}">${fmt(saldo)}</div></div>
      <div class="stat"><div class="k">Renda comprometida</div><div class="v mono" style="color:${pctComp>100?'var(--rose)':(pctComp>80?'var(--amber)':'var(--emerald)')}">${pctComp.toFixed(0)}%</div></div>
      <div class="stat"><div class="k">A pagar (previsto)</div><div class="v mono" style="color:var(--amber)">${fmt(aPagar)}</div></div>
    </div>
    <div class="bar-row">
      <div class="bl"><span>Receitas</span><span>${fmt(receitas)}</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${(receitas/max)*100}%; background:var(--emerald);"></div></div>
    </div>
    <div class="bar-row">
      <div class="bl"><span>Despesas</span><span>${fmt(despesas)}</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${(despesas/max)*100}%; background:var(--rose);"></div></div>
    </div>
  `;
}

/* ---------- Receitas x Despesas por mês (segregado) ---------- */
function renderPorMes(){
  const els = dashboardEls();
  if(!els.porMesBody) return;
  const range = periodoRange(els.periodoInicio, els.periodoFim);
  if(!range) return;
  const { start, end } = range;
  const months = getMonthsList().filter(m=>monthOrder(m)>=start && monthOrder(m)<=end);
  const hoje = todayKey();
  const dados = months.map(m=>{
    const receita = state.receitas.filter(r=>r.mes===m).reduce((s,r)=>s+Number(r.valor||0),0);
    const despesa = state.despesas.filter(d=>d.mes===m).reduce((s,d)=>s+Number(d.valor||0),0);
    return {m, receita, despesa};
  });
  const max = Math.max(1, ...dados.map(x=>Math.max(x.receita, x.despesa)));
  els.porMesBody.innerHTML = dados.map(x=>`
    <div class="dual-month ${x.m===hoje?'is-current':''}">
      <div class="dual-month-head">
        <div class="name">${monthLabel(x.m)}${x.m===hoje?' <span class="badge-atual">Mês atual</span>':''}</div>
        <div class="saldo">Saldo: ${fmt(x.receita-x.despesa)}</div>
      </div>
      <div class="dual-line">
        <div class="dl-lbl">Receita</div>
        <div class="dl-track"><div class="dl-fill" style="width:${(x.receita/max)*100}%; background:var(--emerald);"></div></div>
        <div class="dl-val">${fmt(x.receita)}</div>
      </div>
      <div class="dual-line">
        <div class="dl-lbl">Despesa</div>
        <div class="dl-track"><div class="dl-fill" style="width:${(x.despesa/max)*100}%; background:var(--rose);"></div></div>
        <div class="dl-val">${fmt(x.despesa)}</div>
      </div>
    </div>
  `).join('') || '<div class="empty-msg">Nenhum dado no período selecionado.</div>';
}

/* ---------- Ranking de gastos por categoria/subcategoria/tipo/classe/forma ---------- */
function renderRanking(){
  const els = dashboardEls();
  if(!els.rankBody) return;
  const range = periodoRange(els.rankMesInicio, els.rankMesFim);
  if(!range) return;
  const { start, end } = range;
  const dim = els.rankDimensao.value;
  const despesasPeriodo = state.despesas.filter(d=>monthOrder(d.mes)>=start && monthOrder(d.mes)<=end);
  const totalGeral = despesasPeriodo.reduce((s,d)=>s+Number(d.valor||0),0);

  const grupos = new Map();
  despesasPeriodo.forEach(d=>{
    let key, label, cor;
    if(dim==='categoria'){
      const cat = byId(state.categorias, d.categoriaId);
      key = d.categoriaId || '_sem'; label = cat?(cat.icone+' '+cat.nome):'Sem categoria'; cor = cat?cat.cor:'#666b8c';
    } else if(dim==='subcategoria'){
      const cat = byId(state.categorias, d.categoriaId);
      key = (d.categoriaId||'_sem')+'|'+(d.subcategoria||'');
      label = (cat?cat.nome:'Sem categoria') + (d.subcategoria ? ' • '+d.subcategoria : ' • Sem subcategoria');
      cor = cat?cat.cor:'#666b8c';
    } else if(dim==='tipo'){
      const tipo = byId(state.tipos, d.tipoId);
      key = d.tipoId || '_sem'; label = tipo?tipo.nome:'Sem tipo'; cor = '#5b9dff';
    } else if(dim==='classe'){
      const classe = byId(state.classes, d.classeId);
      key = d.classeId || '_sem'; label = classe?classe.nome:'Sem classe'; cor = classe?classe.cor:'#666b8c';
    } else if(dim==='forma'){
      const forma = byId(state.formas, d.formaPagamentoId);
      key = d.formaPagamentoId || '_sem'; label = forma?forma.nome:'Sem forma'; cor = '#b98cff';
    }
    if(!grupos.has(key)) grupos.set(key, {label, valor:0, cor});
    grupos.get(key).valor += Number(d.valor||0);
  });

  const arr = [...grupos.values()].sort((a,b)=>b.valor-a.valor);
  const max = Math.max(1, ...arr.map(x=>x.valor));

  els.rankBody.innerHTML = arr.map(x=>{
    const pctBar = (x.valor/max)*100;
    const pctTotal = totalGeral>0 ? (x.valor/totalGeral*100) : 0;
    return `
    <div class="rank-row">
      <div class="rank-label">${x.label}</div>
      <div class="rank-track"><div class="rank-fill" style="width:${pctBar}%; background:${x.cor||'#2fe0a8'};"></div></div>
      <div class="rank-val">${fmt(x.valor)}<span class="pct">${pctTotal.toFixed(0)}%</span></div>
    </div>`;
  }).join('') + (arr.length ? `<div class="rank-empty-total">Total do período: ${fmt(totalGeral)}</div>` : '<div class="empty-msg">Nenhuma despesa no período selecionado.</div>');
}

function updateDashValorUI(){
  const els = dashboardEls();
  const dim = els.dimensao.value;
  if(dim==='total'){
    els.valorWrap.style.display='none';
    els.subWrap.style.display='none';
    return;
  }
  els.valorWrap.style.display='block';
  if(dim==='tipo'){
    els.valorLabel.textContent='Tipo';
    populateSelectPreserving(els.valor, state.tipos.map(t=>({value:t.id,label:t.nome})));
    els.subWrap.style.display='none';
  } else if(dim==='categoria'){
    els.valorLabel.textContent='Categoria';
    populateSelectPreserving(els.valor, state.categorias.map(c=>({value:c.id,label:c.nome})));
    els.subWrap.style.display='none';
  } else if(dim==='subcategoria'){
    els.valorLabel.textContent='Categoria';
    populateSelectPreserving(els.valor, state.categorias.map(c=>({value:c.id,label:c.nome})));
    els.subWrap.style.display='block';
    updateDashSubUI();
  } else if(dim==='forma'){
    els.valorLabel.textContent='Forma de pagamento';
    populateSelectPreserving(els.valor, state.formas.map(f=>({value:f.id,label:f.nome})));
    els.subWrap.style.display='none';
  }
}

function updateDashSubUI(){
  const els = dashboardEls();
  if(els.dimensao.value!=='subcategoria') return;
  const cat = byId(state.categorias, els.valor.value);
  populateSelectPreserving(els.sub, (cat?.subcategorias||[]).map(s=>({value:s,label:s})));
}

function update523SubUI(){
  const els = dashboardEls();
  const filtro = els.filtro523.value;
  if(filtro==='total'){ els.subWrap523.style.display='none'; return; }
  els.subWrap523.style.display='block';
  if(filtro==='cartao'){
    els.subLabel523.textContent='Cartão';
    populateSelectPreserving(els.sub523, state.cartoes.map(c=>({value:c.id,label:c.nome})));
  } else if(filtro==='categoria'){
    els.subLabel523.textContent='Categoria';
    populateSelectPreserving(els.sub523, state.categorias.map(c=>({value:c.id,label:c.nome})));
  }
}

function renderComparativo(){
  const els = dashboardEls();
  if(!els.chart) return;
  const dim = els.dimensao.value;
  const mesIni = els.mesInicio.value;
  const mesFimV = els.mesFim.value;
  if(!mesIni || !mesFimV) return;
  let start = monthOrder(mesIni), end = monthOrder(mesFimV);
  if(start>end){ const tmp=start; start=end; end=tmp; }
  const months = getMonthsList().filter(m=>monthOrder(m)>=start && monthOrder(m)<=end);

  function valorFiltro(d){
    if(dim==='total') return true;
    if(dim==='tipo') return d.tipoId === els.valor.value;
    if(dim==='categoria') return d.categoriaId === els.valor.value;
    if(dim==='subcategoria') return d.categoriaId === els.valor.value && d.subcategoria === els.sub.value;
    if(dim==='forma') return d.formaPagamentoId === els.valor.value;
    return true;
  }
  const needsValor = dim!=='total' && !els.valor.value;
  const needsSub = dim==='subcategoria' && !els.sub.value;
  if(needsValor || needsSub){
    els.chart.innerHTML = '<div class="empty-msg">Selecione um valor para comparar.</div>';
    return;
  }

  const dados = months.map(m=>{
    const total = state.despesas.filter(d=>d.mes===m && valorFiltro(d)).reduce((s,d)=>s+Number(d.valor||0),0);
    return {mes:m, total};
  });
  const max = Math.max(1, ...dados.map(x=>x.total));
  const hoje = todayKey();
  els.chart.innerHTML = dados.map(x=>{
    const pct = (x.total/max)*100;
    return `
    <div class="cmp-row ${x.mes===hoje?'is-current':''}">
      <div class="cmp-label">${monthLabel(x.mes)}</div>
      <div class="cmp-track"><div class="cmp-fill" style="width:${pct}%"></div></div>
      <div class="cmp-val">${fmt(x.total)}</div>
    </div>`;
  }).join('') || '<div class="empty-msg">Nenhum dado no período selecionado.</div>';
}

function render523(){
  const els = dashboardEls();
  if(!els.body523) return;
  const mes = els.mes523.value;
  if(!mes) return;
  const filtro = els.filtro523.value;
  const subId = els.sub523.value;

  function escopoFiltro(d){
    if(filtro==='total') return true;
    if(filtro==='cartao') return d.cartaoId === subId;
    if(filtro==='categoria') return d.categoriaId === subId;
    return true;
  }
  const precisaSub = filtro!=='total' && !subId;
  if(precisaSub){
    els.body523.innerHTML = '<div class="empty-msg">Selecione uma opção para ver o detalhamento.</div>';
    return;
  }
  if(state.classes.length===0){
    els.body523.innerHTML = '<div class="empty-msg">Cadastre classes em Configurações para usar a regra 50/30/20.</div>';
    return;
  }

  const totalReceitas = state.receitas.filter(r=>r.mes===mes).reduce((s,r)=>s+Number(r.valor||0),0);
  const despesasEscopo = state.despesas.filter(d=>d.mes===mes && escopoFiltro(d));
  const totalEscopo = despesasEscopo.reduce((s,d)=>s+Number(d.valor||0),0);

  const linhas = state.classes.map(c=>{
    const gasto = despesasEscopo.filter(d=>d.classeId===c.id).reduce((s,d)=>s+Number(d.valor||0),0);
    const realPct = totalReceitas>0 ? (gasto/totalReceitas*100) : 0;
    const meta = Number(c.metaPercentual||0);
    const composicaoPct = totalEscopo>0 ? (gasto/totalEscopo*100) : 0;
    return `
      <div class="bar-row">
        <div class="bl"><span>${c.nome}</span><span>${fmt(gasto)} • ${realPct.toFixed(0)}% da renda (meta ${meta}%) • ${composicaoPct.toFixed(0)}% do escopo</span></div>
        <div class="bar-track">
          <div class="bar-fill" style="width:${Math.min(realPct,100)}%; background:${c.cor||'#2fe0a8'};"></div>
          <div class="bar-target" style="left:${Math.min(meta,100)}%;"></div>
        </div>
      </div>`;
  }).join('');

  const semClasse = despesasEscopo.filter(d=>!d.classeId).reduce((s,d)=>s+Number(d.valor||0),0);
  const semClasseHtml = semClasse>0 ? `
    <div class="bar-row">
      <div class="bl"><span>Sem classe definida</span><span>${fmt(semClasse)} • ${totalReceitas>0?((semClasse/totalReceitas*100).toFixed(0)):0}% da renda</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${totalReceitas>0?Math.min(semClasse/totalReceitas*100,100):0}%; background:var(--text-muted);"></div></div>
    </div>` : '';

  const resumoTopo = `
    <div class="row-between" style="margin-bottom:14px; flex-wrap:wrap; gap:10px;">
      <div class="stat" style="text-align:left;"><div class="k">Total no escopo</div><div class="v mono">${fmt(totalEscopo)}</div></div>
      <div class="stat" style="text-align:left;"><div class="k">Renda do mês</div><div class="v mono" style="color:var(--emerald)">${fmt(totalReceitas)}</div></div>
    </div>`;

  els.body523.innerHTML = resumoTopo + linhas + semClasseHtml +
    (totalReceitas===0 ? '<div class="empty-msg">Cadastre receitas neste mês para calcular os percentuais da renda.</div>' : '');
}

function renderDashboards(){
  const els = dashboardEls();
  if(!els.dimensao) return;
  const hoje = todayKey();
  const months = getMonthsList();
  const idxHoje = months.indexOf(hoje);
  const defaultInicio = months[Math.max(0, idxHoje-5)] || months[0];
  populateMonthSelect(els.mesInicio, defaultInicio);
  populateMonthSelect(els.mesFim, hoje);
  populateMonthSelect(els.mes523, hoje);

  const inicioAno = months.includes(anoAtualJan()) ? anoAtualJan() : months[0];
  populateMonthSelect(els.periodoInicio, inicioAno);
  populateMonthSelect(els.periodoFim, hoje);

  populateMonthSelect(els.rankMesInicio, hoje);
  populateMonthSelect(els.rankMesFim, hoje);
  renderCompromet(); renderEconomia(); renderOrcamento(); renderCharts(); renderDim();

  updateDashValorUI();
  update523SubUI();
  renderComparativo();
  render523();
  renderResumoPeriodo();
  renderPorMes();
  renderRanking();
}

/* ---------- RECEITAS ---------- */
function renderReceitas(){
  const container = document.getElementById('receitasContainer');
  const months = getMonthsList();
  const withData = months.filter(m => state.receitas.some(r=>r.mes===m)).length>0 ? months : months.slice(0,12);
  container.innerHTML = withData.map(mes=>{
    const receitasMes = state.receitas.filter(r=>r.mes===mes);
    if(receitasMes.length===0 && !openMonths.has('r-'+mes)) {
      // ainda mostra o mês, colapsado, para manter consistência
    }
    const total = receitasMes.reduce((s,r)=>s+Number(r.valor||0),0);
    const real = receitasMes.filter(receitaRecebida).reduce((s,r)=>s+Number(r.valor||0),0);
    const isOpen = openMonths.has('r-'+mes);
    const gruposMap = new Map();
    receitasMes.forEach(r=>{
      const key = r.contaId || '_sem';
      if(!gruposMap.has(key)) gruposMap.set(key, []);
      gruposMap.get(key).push(r);
    });
    const grupos = [...gruposMap.entries()].map(([contaId, itens])=>{
      itens.sort((a,b)=>Number(b.valor||0)-Number(a.valor||0));
      const totalGrupo = itens.reduce((s,r)=>s+Number(r.valor||0),0);
      return { contaId, itens, totalGrupo };
    }).sort((a,b)=>b.totalGrupo-a.totalGrupo);
    const rows = grupos.map(g=>{
      const conta = byId(state.contas, g.contaId);
      const contaLabel = conta ? (conta.icone+' '+conta.nome) : 'Sem conta';
      const itensHtml = g.itens.map(r=>`
      <div class="expense-row">
        <div class="icon-badge" style="background:var(--emerald-dim)">💰</div>
        <div class="exp-main">
          <div class="desc">${r.descricao||''}</div>
          <div class="exp-tags"><span class="tag">${contaLabel}</span></div>
        </div>
        <div class="exp-val" style="color:var(--emerald)">${fmt(r.valor)}</div>
        <button class="status-btn ${receitaRecebida(r)?'pago':'pendente'}" data-toggle-receita="${r.id}">${receitaRecebida(r)?'Recebida':'Prevista'}</button>
        <div class="exp-actions">
          <button class="btn btn-icon" data-edit-receita="${r.id}">${svgIcon('edit')}</button>
          <button class="btn btn-icon" data-del-receita="${r.id}" style="color:var(--rose);">${svgIcon('trash')}</button>
        </div>
      </div>`).join('');
      return `
      <div class="receita-group">
        <div class="receita-group-head"><span>${contaLabel}</span><span>${fmt(g.totalGrupo)}</span></div>
        ${itensHtml}
      </div>`;
    }).join('');
    return `
    <div class="month-card ${isOpen?'open':''}">
      <div class="month-head" data-toggle-r="${mes}">
        <div class="month-info">
          <div class="name">${monthLabel(mes)}</div>
          <div class="sub">${receitasMes.length} receita${receitasMes.length!==1?'s':''}</div>
        </div>
        <div class="month-stats">
          <div class="stat"><div class="k">Total</div><div class="v mono" style="color:var(--emerald)">${fmt(total)}</div></div><div class="stat"><div class="k">Real (recebido)</div><div class="v mono pago">${fmt(real)}</div></div><div class="stat"><div class="k">Previsto</div><div class="v mono pendente">${fmt(total-real)}</div></div>
        </div>
        <div class="chevron">${svgIcon('chevron')}</div>
      </div>
      <div class="month-body">
        ${rows || '<div class="empty-msg">Nenhuma receita neste mês ainda.</div>'}
      </div>
    </div>`;
  }).join('');
 
  container.querySelectorAll('[data-toggle-r]').forEach(el=>{
    el.addEventListener('click', ()=>{
      const key = 'r-'+el.dataset.toggleR;
      if(openMonths.has(key)) openMonths.delete(key); else openMonths.add(key);
      renderReceitas();
    });
  });
  container.querySelectorAll('[data-edit-receita]').forEach(el=>{
    el.addEventListener('click',(e)=>{ e.stopPropagation(); openReceitaModal(el.dataset.editReceita); });
  });
  container.querySelectorAll('[data-toggle-receita]').forEach(el=>{
    el.addEventListener('click', async (e)=>{ e.stopPropagation(); const r=byId(state.receitas, el.dataset.toggleReceita); await updateDoc(dref('receitas',r.id),{recebido:!receitaRecebida(r)}); });
  });
  container.querySelectorAll('[data-del-receita]').forEach(el=>{
    el.addEventListener('click', async (e)=>{
      e.stopPropagation();
      if(confirm('Excluir esta receita?')){
        await deleteDoc(dref('receitas', el.dataset.delReceita));
        toast('Receita excluída.');
      }
    });
  });
}
 
/* ---------- CONTAS ---------- */
function renderContas(){
  renderTransfMetas();
  const container = document.getElementById('contasContainer');
  container.innerHTML = state.contas.map(c=>{
    const saldo = saldoConta(c.id);
    return `
    <div class="account-card">
      <div class="top">
        <div class="icon-badge" style="background:${(c.cor||'#2fe0a8')+'22'}">${c.icone||'🏦'}</div>
        <div class="name">${c.nome}</div>
      </div>
      <div class="saldo mono" style="color:${saldo>=0?'var(--emerald)':'var(--rose)'}">${fmt(saldo)}</div>
      <div style="color:var(--text-muted); font-size:11.5px; margin-top:4px;">Saldo inicial: ${fmt(c.saldoInicial||0)}</div>
      <div class="foot">
        <button class="btn btn-ghost btn-sm" data-edit-conta="${c.id}">${svgIcon('edit')} Editar</button>
        <button class="btn btn-danger-outline btn-sm" data-del-conta="${c.id}">${svgIcon('trash')}</button>
      </div>
    </div>`;
  }).join('') || '<div class="empty-msg">Nenhuma conta cadastrada ainda.</div>';
 
  container.querySelectorAll('[data-edit-conta]').forEach(el=>{
    el.addEventListener('click', ()=>openContaModal(el.dataset.editConta));
  });
  container.querySelectorAll('[data-del-conta]').forEach(el=>{
    el.addEventListener('click', async ()=>{
      if(confirm('Excluir esta conta? Despesas e receitas vinculadas a ela não serão excluídas.')){
        await deleteDoc(dref('contas', el.dataset.delConta));
        toast('Conta excluída.');
      }
    });
  });
}
 
/* ---------- CARTÕES ---------- */
function renderCartoes(){
  renderParcelamentos();
  const container = document.getElementById('cartoesContainer');
  if(!container) return;
  const mesAtual = todayKey();
  container.innerHTML = state.cartoes.map(c=>{
    const contaVinculada = byId(state.contas, c.contaId);
    const totalMesAtual = faturaTotal(c.id, mesAtual);
    const limite = Number(c.limite||0);
    const usado = limiteUsadoCartao(c.id);
    const disponivel = limite - usado;
    const pct = limite>0 ? Math.min((usado/limite)*100, 100) : 0;
    const barClass = limite>0 ? (usado>limite ? 'over' : (pct>=80 ? 'warn':'')) : '';
    const proximosMeses = getMonthsList()
      .filter(m=>monthOrder(m)>=monthOrder(mesAtual))
      .map(m=>({m, total:faturaTotal(c.id,m)}))
      .filter(x=>x.total>0)
      .slice(0,5);
    return `
    <div class="account-card">
      <div class="top">
        <div class="icon-badge" style="background:${(c.cor||'#b98cff')+'22'}">${c.icone||'💳'}</div>
        <div class="name">${c.nome}</div>
      </div>
      <div class="saldo mono" style="color:var(--rose)">${fmt(totalMesAtual)}</div>
      <div style="color:var(--text-muted); font-size:11.5px; margin-top:4px;">Fatura do mês atual</div>
 
      ${limite>0 ? `
        <div class="limit-bar-track"><div class="limit-bar-fill ${barClass}" style="width:${pct}%"></div></div>
        <div class="limit-row"><span>Usado: ${fmt(usado)}</span><span>${disponivel>=0?'Disponível':'Excedido'}: ${fmt(Math.abs(disponivel))}</span></div>
        <div class="limit-row"><span>Limite total</span><span>${fmt(limite)}</span></div>
      ` : `
        <div class="limit-row" style="margin-top:8px;"><span>Dívida em aberto</span><span class="mono">${fmt(usado)}</span></div>
      `}
 
      <div style="color:var(--text-muted); font-size:11.5px; margin-top:10px;">
        ${contaVinculada?`Débito em: ${contaVinculada.icone||''} ${contaVinculada.nome}<br>`:''}
        ${c.diaFechamento?`Fecha dia ${c.diaFechamento} · `:''}${c.diaVencimento?`Vence dia ${c.diaVencimento}`:''}
      </div>
 
      ${proximosMeses.length ? `
        <div class="upcoming-mini">
          ${proximosMeses.map(x=>`<div class="row"><span>${monthLabel(x.m)}</span><span class="mono">${fmt(x.total)}</span></div>`).join('')}
        </div>
      `:''}
 
      <div class="foot">
        <button class="btn btn-ghost btn-sm" data-edit-cartao="${c.id}">${svgIcon('edit')} Editar</button>
        <button class="btn btn-danger-outline btn-sm" data-del-cartao="${c.id}">${svgIcon('trash')}</button>
      </div>
    </div>`;
  }).join('') || '<div class="empty-msg">Nenhum cartão de crédito cadastrado ainda.</div>';
 
  container.querySelectorAll('[data-edit-cartao]').forEach(el=>{
    el.addEventListener('click', ()=>openCartaoModal(el.dataset.editCartao));
  });
  container.querySelectorAll('[data-del-cartao]').forEach(el=>{
    el.addEventListener('click', async ()=>{
      if(confirm('Excluir este cartão? As despesas já lançadas nele não serão excluídas.')){
        await deleteDoc(dref('cartoes', el.dataset.delCartao));
        toast('Cartão excluído.');
      }
    });
  });
}
 
function openCartaoModal(id){
  const c = id ? byId(state.cartoes, id) : null;
  const emojis = ['💳','🟣','🔵','⚫','🟠','🔴','🟡'];
  openModal(`
    <div class="modal-head"><h3>${c?'Editar cartão de crédito':'Novo cartão de crédito'}</h3>
      <button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="form-grid">
      <div class="field full"><label>Nome</label><input id="fNome" value="${c?c.nome:''}" placeholder="Ex: Nubank Ultravioleta"></div>
      <div class="field"><label>Ícone</label><select id="fIcone">${emojis.map(e=>`<option ${c&&c.icone===e?'selected':''}>${e}</option>`).join('')}</select></div>
      <div class="field"><label>Cor</label><input id="fCor" type="color" value="${c?c.cor:'#b98cff'}"></div>
      <div class="field full"><label>Limite total (R$)</label><input id="fLimite" type="number" step="0.01" min="0" value="${c?(c.limite||''):''}" placeholder="Ex: 5000 (deixe em branco se não quiser controlar)"></div>
      <div class="field full"><label>Conta de onde sai o pagamento da fatura</label><select id="fConta">${optionsHtml(state.contas, c?c.contaId:null)}</select></div>
      <div class="field"><label>Dia de fechamento</label><input id="fFechamento" type="number" min="1" max="31" value="${c?(c.diaFechamento||''):''}" placeholder="Ex: 25"></div>
      <div class="field"><label>Dia de vencimento</label><input id="fVencimento" type="number" min="1" max="31" value="${c?(c.diaVencimento||''):''}" placeholder="Ex: 5"></div>
    </div>
    <div class="modal-actions">
      ${c?`<button class="btn btn-danger-outline" id="mDelete">Excluir</button>`:''}
      <button class="btn btn-ghost" id="mCancel">Cancelar</button>
      <button class="btn btn-primary" id="mSave">Salvar</button>
    </div>
  `);
  document.getElementById('mClose').addEventListener('click', closeModal);
  document.getElementById('mCancel').addEventListener('click', closeModal);
  if(c) document.getElementById('mDelete').addEventListener('click', async ()=>{
    if(confirm('Excluir este cartão?')){ await deleteDoc(dref('cartoes', id)); closeModal(); }
  });
  document.getElementById('mSave').addEventListener('click', async ()=>{
    const nome = document.getElementById('fNome').value.trim();
    if(!nome){ toast('Informe o nome do cartão.'); return; }
    const payload = {
      nome,
      icone: document.getElementById('fIcone').value,
      cor: document.getElementById('fCor').value,
      limite: Number(document.getElementById('fLimite').value)||0,
      contaId: document.getElementById('fConta').value || null,
      diaFechamento: Number(document.getElementById('fFechamento').value)||null,
      diaVencimento: Number(document.getElementById('fVencimento').value)||null,
    };
    if(c) await updateDoc(dref('cartoes', id), payload);
    else await addDoc(col('cartoes'), payload);
    closeModal(); toast('Cartão salvo.');
  });
}
 
/* ---------- CONFIG: categorias ---------- */
function renderConfigCategorias(){
  const container = document.getElementById('categoriasList');
  container.innerHTML = state.categorias.map(c=>`
    <div class="cfg-item">
      <div class="cfg-item-head">
        <div class="icon-badge" style="background:${(c.cor||'#666')+'22'}">${c.icone||'📦'}</div>
        <div class="name">${c.nome}</div>
        <button class="btn btn-icon" data-edit-cat="${c.id}">${svgIcon('edit')}</button>
        <button class="btn btn-icon" data-del-cat="${c.id}" style="color:var(--rose);">${svgIcon('trash')}</button>
      </div>
      <div class="chip-list">
        ${(c.subcategorias||[]).map(s=>`<span class="chip">${s} <button data-del-sub="${c.id}|${s}">${svgIcon('x')}</button></span>`).join('')}
      </div>
      <div class="add-inline">
        <input type="text" placeholder="Nova subcategoria" data-sub-input="${c.id}">
        <button class="btn btn-ghost btn-sm" data-add-sub="${c.id}">Adicionar</button>
      </div>
    </div>
  `).join('') || '<div class="empty-msg">Nenhuma categoria cadastrada.</div>';
 
  container.querySelectorAll('[data-edit-cat]').forEach(el=>el.addEventListener('click',()=>openCategoriaModal(el.dataset.editCat)));
  container.querySelectorAll('[data-del-cat]').forEach(el=>el.addEventListener('click', async ()=>{
    if(confirm('Excluir esta categoria?')){ await deleteDoc(dref('categorias', el.dataset.delCat)); }
  }));
  container.querySelectorAll('[data-add-sub]').forEach(el=>el.addEventListener('click', async ()=>{
    const catId = el.dataset.addSub;
    const input = container.querySelector(`[data-sub-input="${catId}"]`);
    const val = input.value.trim();
    if(!val) return;
    const cat = byId(state.categorias, catId);
    const novasSubs = [...(cat.subcategorias||[]), val];
    await updateDoc(dref('categorias', catId), { subcategorias: novasSubs });
    input.value='';
  }));
  container.querySelectorAll('[data-del-sub]').forEach(el=>el.addEventListener('click', async ()=>{
    const [catId, sub] = el.dataset.delSub.split('|');
    const cat = byId(state.categorias, catId);
    const novasSubs = (cat.subcategorias||[]).filter(s=>s!==sub);
    await updateDoc(dref('categorias', catId), { subcategorias: novasSubs });
  }));
}
 
function renderConfigTipos(){
  const container = document.getElementById('tiposList');
  container.innerHTML = state.tipos.map(t=>`
    <div class="cfg-item"><div class="cfg-item-head">
      <div class="name">${t.nome} <span class="mono" style="color:var(--text-muted); font-weight:400; font-size:11px;">— ${RECORRENCIA_LABELS[t.recorrencia]||'Variável'}</span></div>
      <button class="btn btn-icon" data-edit-tipo="${t.id}">${svgIcon('edit')}</button>
      <button class="btn btn-icon" data-del-tipo="${t.id}" style="color:var(--rose);">${svgIcon('trash')}</button>
    </div>
    <div style="font-size:11.5px; color:var(--text-muted); margin-top:6px;">${RECORRENCIA_HELP[t.recorrencia]||RECORRENCIA_HELP.variavel}</div>
    </div>`).join('') || '<div class="empty-msg">Nenhum tipo cadastrado.</div>';
  container.querySelectorAll('[data-edit-tipo]').forEach(el=>el.addEventListener('click',()=>openTipoModal(el.dataset.editTipo)));
  container.querySelectorAll('[data-del-tipo]').forEach(el=>el.addEventListener('click', async ()=>{
    if(confirm('Excluir este tipo?')) await deleteDoc(dref('tipos', el.dataset.delTipo));
  }));
}
 
function openTipoModal(id){
  const t = id ? byId(state.tipos, id) : null;
  const opcoes = [
    ['fixo','Mensal fixo'],['variavel_mensal','Mensal variável'],['ocasional','Ocasional'],['variavel','Variável'],
  ];
  openModal(`
    <div class="modal-head"><h3>${t?'Editar tipo':'Novo tipo'}</h3>
      <button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="field full" style="margin-bottom:12px;"><label>Nome</label><input id="fNome" value="${t?t.nome:''}" placeholder="Ex: Fixa"></div>
    <div class="field full"><label>Padrão de recorrência</label>
      <select id="fRecorrencia">${opcoes.map(([v,l])=>`<option value="${v}" ${t&&t.recorrencia===v?'selected':''}>${l}</option>`).join('')}</select>
    </div>
    <div class="pagar-com-note" style="display:block; margin-top:10px;" id="tipoHelp"></div>
    <div class="modal-actions">
      ${t?`<button class="btn btn-danger-outline" id="mDelete">Excluir</button>`:''}
      <button class="btn btn-ghost" id="mCancel">Cancelar</button>
      <button class="btn btn-primary" id="mSave">Salvar</button>
    </div>
  `);
  const recSel = document.getElementById('fRecorrencia');
  const help = document.getElementById('tipoHelp');
  function updateHelp(){ help.textContent = RECORRENCIA_HELP[recSel.value]; }
  updateHelp();
  recSel.addEventListener('change', updateHelp);
  document.getElementById('mClose').addEventListener('click', closeModal);
  document.getElementById('mCancel').addEventListener('click', closeModal);
  if(t) document.getElementById('mDelete').addEventListener('click', async ()=>{
    if(confirm('Excluir este tipo?')){ await deleteDoc(dref('tipos', id)); closeModal(); }
  });
  document.getElementById('mSave').addEventListener('click', async ()=>{
    const nome = document.getElementById('fNome').value.trim();
    if(!nome){ toast('Informe o nome.'); return; }
    const payload = { nome, recorrencia: recSel.value };
    if(t) await updateDoc(dref('tipos', id), payload);
    else await addDoc(col('tipos'), payload);
    closeModal(); toast('Tipo salvo.');
  });
}
 
function renderConfigClasses(){
  const container = document.getElementById('classesList');
  const somaPct = state.classes.reduce((s,c)=>s+Number(c.metaPercentual||0),0);
  container.innerHTML = `
    ${somaPct!==100 && state.classes.length>0 ? `<div class="empty-msg" style="color:var(--amber); text-align:left; padding:0 0 12px;">⚠️ A soma das metas é ${somaPct}% (ideal: 100%).</div>`:''}
    ${state.classes.map(c=>`
    <div class="cfg-item"><div class="cfg-item-head">
      <div class="icon-badge" style="background:${(c.cor||'#666')+'22'}"></div>
      <div class="name">${c.nome} <span class="mono" style="color:var(--text-muted); font-weight:400;">— meta ${c.metaPercentual||0}%</span></div>
      <button class="btn btn-icon" data-edit-classe="${c.id}">${svgIcon('edit')}</button>
      <button class="btn btn-icon" data-del-classe="${c.id}" style="color:var(--rose);">${svgIcon('trash')}</button>
    </div></div>`).join('')}` || '<div class="empty-msg">Nenhuma classe cadastrada.</div>';
  container.querySelectorAll('[data-edit-classe]').forEach(el=>el.addEventListener('click',()=>openClasseModal(el.dataset.editClasse)));
  container.querySelectorAll('[data-del-classe]').forEach(el=>el.addEventListener('click', async ()=>{
    if(confirm('Excluir esta classe?')) await deleteDoc(dref('classes', el.dataset.delClasse));
  }));
}
 
function renderConfigFormas(){
  const container = document.getElementById('formasList');
  container.innerHTML = state.formas.map(f=>`
    <div class="cfg-item"><div class="cfg-item-head">
      <div class="name">${f.nome}</div>
      <button class="btn btn-icon" data-edit-forma="${f.id}">${svgIcon('edit')}</button>
      <button class="btn btn-icon" data-del-forma="${f.id}" style="color:var(--rose);">${svgIcon('trash')}</button>
    </div></div>`).join('') || '<div class="empty-msg">Nenhuma forma de pagamento cadastrada.</div>';
  container.querySelectorAll('[data-edit-forma]').forEach(el=>el.addEventListener('click',()=>openSimpleModal('formasPagamento', el.dataset.editForma, 'Forma de pagamento')));
  container.querySelectorAll('[data-del-forma]').forEach(el=>el.addEventListener('click', async ()=>{
    if(confirm('Excluir esta forma de pagamento?')) await deleteDoc(dref('formasPagamento', el.dataset.delForma));
  }));
}
 
/* ---------- MODAIS ---------- */
const overlay = document.getElementById('modalOverlay');
const modalBox = document.getElementById('modalBox');
function closeModal(){ overlay.classList.remove('active'); modalBox.innerHTML=''; modalBox.style.maxWidth=''; }
overlay.addEventListener('click', e=>{ if(e.target===overlay) closeModal(); });
function openModal(html){ modalBox.innerHTML = '<div class="modal-drag-handle"></div>' + html; overlay.classList.add('active'); }
 
function optionsHtml(arr, selectedId, labelKey='nome'){
  return arr.map(x=>`<option value="${x.id}" ${x.id===selectedId?'selected':''}>${x[labelKey]}</option>`).join('');
}
function monthOptionsHtml(selected){
  return getMonthsList().map(m=>`<option value="${m}" ${m===selected?'selected':''}>${monthLabel(m)}</option>`).join('');
}
 
function openDespesaModal(id, defaultMes){
  const d = id ? byId(state.despesas, id) : null;
  const mes = d ? d.mes : (defaultMes || todayKey());
  const cat = d ? byId(state.categorias, d.categoriaId) : state.categorias[0];
  const pagarComVal = d ? (d.cartaoId ? 'cartao:'+d.cartaoId : (d.contaId ? 'conta:'+d.contaId : '')) : '';
  const pagarComOptions = `
    <option value="">Selecione…</option>
    ${state.contas.length?`<optgroup label="Contas (débito/pix/dinheiro)">${state.contas.map(c=>`<option value="conta:${c.id}" ${pagarComVal==='conta:'+c.id?'selected':''}>${c.icone||''} ${c.nome}</option>`).join('')}</optgroup>`:''}
    ${state.cartoes.length?`<optgroup label="Cartões de crédito">${state.cartoes.map(c=>`<option value="cartao:${c.id}" ${pagarComVal==='cartao:'+c.id?'selected':''}>${c.icone||'💳'} ${c.nome}</option>`).join('')}</optgroup>`:''}
  `;
  openModal(`
    <div class="modal-head"><h3>${d?'Editar despesa':'Nova despesa'}</h3>
      <button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="form-grid">
      <div class="field full"><label>Descrição</label><input id="fDesc" value="${d?d.descricao:''}" placeholder="Ex: Conta de luz"></div>
 
      ${d?'':`
      <div class="field full">
        <label>É parcelado ou à vista?</label>
        <div class="segmented" id="fModo">
          <button type="button" class="seg-btn active" data-modo="avista">À vista</button>
          <button type="button" class="seg-btn" data-modo="parcelado">Parcelado</button>
        </div>
      </div>`}
 
      <div class="field"><label id="lblValor">Valor (R$)</label><input id="fValor" type="number" step="0.01" value="${d?d.valor:''}" placeholder="0,00"></div>
      <div class="field"><label id="lblMes">Mês</label><input id="fMes" type="month" value="${mes}"></div>
 
      ${d?'':`
      <div class="field full" id="parcelaCamposWrap" style="display:none;">
        <div class="form-grid">
          <div class="field"><label>Total de parcelas</label><input id="fTotalParcelas" type="number" min="1" max="120" value="12"></div>
          <div class="field"><label>Qual parcela é essa?</label><input id="fParcelaAtual" type="number" min="1" max="120" value="1"></div>
        </div>
        <div class="parcela-preview" id="parcelaResumo"></div>
      </div>`}
 
      <details class="field full adv" ${d?'open':''}><summary>⚙️ Categoria, tipo, classe… <em>(opcional — a IA preenche ao salvar)</em></summary><div class="form-grid" style="margin-top:10px;">
      <div class="field"><label>Categoria</label><select id="fCat"><option value="">✨ Automático (IA)</option>${optionsHtml(state.categorias, d?d.categoriaId:null)}</select></div>
      <div class="field"><label>Subcategoria</label><input id="fSub" list="subList" value="${d?(d.subcategoria||''):''}" placeholder="Selecione ou digite"><datalist id="subList"></datalist></div>
      <div class="field"><label>Tipo</label><select id="fTipo"><option value="">${d?'Não definido':'✨ Automático (IA)'}</option>${optionsHtml(state.tipos, d?d.tipoId:null)}</select></div>
      <div class="field"><label>Classe</label><select id="fClasse"><option value="">${d?'Não definida':'✨ Automático (IA)'}</option>${optionsHtml(state.classes, d?d.classeId:null)}</select></div>
      <div class="field full"><label>Essencialidade (esse gasto é evitável?)</label><select id="fEss"><option value="">${d?'Não classificado':'✨ Automático (IA)'}</option>${Object.entries(ESS).map(([k,l])=>`<option value="${k}" ${d&&d.essencialidade===k?'selected':''}>${l}</option>`).join('')}</select></div>
      </div></details>
 
      ${d?'':`
      <div class="field full" id="tipoRecorrenciaWrap" style="display:none;">
        <div class="pagar-com-note" id="tipoRecorrenciaNote" style="display:block;"></div>
        <div class="check-row" style="margin-top:8px;" id="tipoRecorrenciaCheckWrap">
          <input type="checkbox" id="fRepetirAuto" checked>
          <label style="margin:0;" for="fRepetirAuto">Preencher automaticamente os próximos meses</label>
        </div>
      </div>`}
 
      <div class="field full"><label>Pagar com</label><select id="fPagarCom">${pagarComOptions}</select></div>
      <div class="field full"><div class="pagar-com-note" id="pagarComNote"></div></div>
      <div class="field"><label>Forma de pagamento</label><select id="fForma">${optionsHtml(state.formas, d?d.formaPagamentoId:null)}</select></div>
      <div class="field"><label>Dia de vencimento</label><input id="fVenc" type="number" min="1" max="31" value="${d?(d.vencimento||''):''}" placeholder="Ex: 10"></div>
      <div class="field full" style="display:flex; align-items:center; gap:16px;">
        <div class="check-row"><input type="checkbox" id="fPago" ${d&&d.pago?'checked':''}><label style="margin:0;" for="fPago">Já foi pago (neste mês)</label></div>
      </div>
    </div>
    <div class="modal-actions">
      ${d?`<button class="btn btn-danger-outline" id="mDelete">Excluir</button>`:''}
      <button class="btn btn-ghost" id="mCancel">Cancelar</button>
      <button class="btn btn-primary" id="mSave">Salvar</button>
    </div>
  `);
  function updateSubList(){
    const catId = document.getElementById('fCat').value;
    const c = byId(state.categorias, catId);
    document.getElementById('subList').innerHTML = (c?.subcategorias||[]).map(s=>`<option value="${s}">`).join('');
  }
  updateSubList();
  document.getElementById('fCat').addEventListener('change', updateSubList);
  document.getElementById('mClose').addEventListener('click', closeModal);
  document.getElementById('mCancel').addEventListener('click', closeModal);
 
  const pagarComEl = document.getElementById('fPagarCom');
  const noteEl = document.getElementById('pagarComNote');
  const modoWrap = document.getElementById('fModo');
  const parcelaCamposWrap = document.getElementById('parcelaCamposWrap');
  const tipoWrap = document.getElementById('tipoRecorrenciaWrap');
  const tipoNote = document.getElementById('tipoRecorrenciaNote');
  const tipoSel = document.getElementById('fTipo');
  let modo = 'avista';
 
  function updatePagarComUI(){
    const ehCartao = pagarComEl.value.startsWith('cartao:');
    if(ehCartao){
      const cartao = byId(state.cartoes, pagarComEl.value.split(':')[1]);
      noteEl.style.display = 'block';
      noteEl.innerHTML = `💳 Despesa no crédito — entrará na fatura de <strong>${cartao?cartao.nome:'cartão'}</strong>. Pagando a fatura, quita tudo o que estiver nela.`;
    } else {
      noteEl.style.display = 'none';
    }
  }
  function normalizeStr(s){ return (s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase(); }
  function encontrarFormaCredito(){
    return state.formas.find(f=>normalizeStr(f.nome).includes('credito'));
  }
  function autoFillCartaoCampos(){
    if(!pagarComEl.value.startsWith('cartao:')) return;
    const cartao = byId(state.cartoes, pagarComEl.value.split(':')[1]);
    if(!cartao) return;
    // Vencimento automático conforme o dia de vencimento do cartão
    if(cartao.diaVencimento){
      document.getElementById('fVenc').value = cartao.diaVencimento;
    }
    // Forma de pagamento automática para "Crédito"
    const formaCredito = encontrarFormaCredito();
    if(formaCredito){
      document.getElementById('fForma').value = formaCredito.id;
    }
  }
  pagarComEl.addEventListener('change', ()=>{
    updatePagarComUI();
    autoFillCartaoCampos();
  });
  updatePagarComUI();
 
  function updateParcelaResumo(){
    const resumo = document.getElementById('parcelaResumo');
    if(!resumo) return;
    const total = Math.max(1, Number(document.getElementById('fTotalParcelas').value)||1);
    const atual = Math.max(1, Number(document.getElementById('fParcelaAtual').value)||1);
    const restantes = Math.max(1, total - atual + 1);
    const mesInicio = document.getElementById('fMes').value;
    const mesFim = mesInicio ? addMonths(mesInicio, restantes-1) : '';
    resumo.textContent = mesInicio
      ? `Serão lançadas ${restantes} parcela${restantes!==1?'s':''} (${atual}/${total} até ${total}/${total}), de ${monthLabel(mesInicio)} até ${monthLabel(mesFim)}.`
      : '';
  }
 
  function updateTipoRecorrenciaUI(){
    if(!tipoWrap) return;
    if(modo==='parcelado'){ tipoWrap.style.display='none'; return; }
    const tipo = byId(state.tipos, tipoSel.value);
    const rec = tipo ? tipo.recorrencia : null;
    if(rec==='fixo' || rec==='variavel_mensal'){
      tipoWrap.style.display = 'block';
      tipoNote.innerHTML = rec==='fixo'
        ? `🔁 Tipo <strong>${tipo.nome}</strong> é mensal fixo — o mesmo valor será lançado automaticamente nos próximos meses.`
        : `🔁 Tipo <strong>${tipo.nome}</strong> ocorre todo mês com valor variável — os próximos meses vêm com este valor como sugestão, é só confirmar ou ajustar depois.`;
    } else {
      tipoWrap.style.display = 'none';
    }
  }
 
  if(modoWrap){
    modoWrap.querySelectorAll('.seg-btn').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        modoWrap.querySelectorAll('.seg-btn').forEach(b=>b.classList.remove('active'));
        btn.classList.add('active');
        modo = btn.dataset.modo;
        const parcelado = modo==='parcelado';
        parcelaCamposWrap.style.display = parcelado ? 'block' : 'none';
        document.getElementById('lblValor').textContent = parcelado ? 'Valor de cada parcela (R$)' : 'Valor (R$)';
        document.getElementById('lblMes').textContent = parcelado ? 'Mês desta parcela' : 'Mês';
        if(parcelado) updateParcelaResumo();
        updateTipoRecorrenciaUI();
      });
    });
    document.getElementById('fTotalParcelas').addEventListener('input', updateParcelaResumo);
    document.getElementById('fParcelaAtual').addEventListener('input', updateParcelaResumo);
    document.getElementById('fMes').addEventListener('change', updateParcelaResumo);
  }
  if(tipoSel){ tipoSel.addEventListener('change', updateTipoRecorrenciaUI); updateTipoRecorrenciaUI(); }
 
  if(d) document.getElementById('mDelete').addEventListener('click', async ()=>{
    if(confirm('Excluir esta despesa?')){ await deleteDoc(dref('despesas', id)); closeModal(); }
  });
  document.getElementById('mSave').addEventListener('click', async ()=>{
    const pagarCom = document.getElementById('fPagarCom').value;
    const [pagarTipo, pagarId] = pagarCom ? pagarCom.split(':') : [null, null];
    const base = {
      descricao: document.getElementById('fDesc').value.trim(),
      categoriaId: document.getElementById('fCat').value || null,
      subcategoria: document.getElementById('fSub').value.trim(),
      tipoId: document.getElementById('fTipo').value || null,
      classeId: document.getElementById('fClasse').value || null,
      essencialidade: document.getElementById('fEss').value || null,
      contaId: pagarTipo==='conta' ? pagarId : null,
      cartaoId: pagarTipo==='cartao' ? pagarId : null,
      formaPagamentoId: document.getElementById('fForma').value || null,
      vencimento: Number(document.getElementById('fVenc').value)||null,
    };
    const valorInformado = Number(document.getElementById('fValor').value)||0;
    const mesInicial = document.getElementById('fMes').value;
    const pago = document.getElementById('fPago').checked;
    if(!base.descricao || !valorInformado || !mesInicial){ toast('Preencha descrição, valor e mês.'); return; }
    if(!d){ document.getElementById('mSave').disabled=true; await autoClassificar(base,valorInformado); }
 
    if(d){
      const camposComuns = {
        descricao: base.descricao, categoriaId: base.categoriaId, subcategoria: base.subcategoria,
        tipoId: base.tipoId, classeId: base.classeId, essencialidade: base.essencialidade, contaId: base.contaId, cartaoId: base.cartaoId,
        formaPagamentoId: base.formaPagamentoId, vencimento: base.vencimento, valor: valorInformado,
      };
 
      if(d.parcelamentoId){
        const op = await escolher('Salvar alteração', 'Esta despesa faz parte de uma compra parcelada.', [['esta','Só nesta parcela'],['todas','Em todas as parcelas']]);
        if(!op){ document.getElementById('mSave').disabled=false; return; }
        if(op==='todas'){
          const serie = state.despesas.filter(x=>x.parcelamentoId===d.parcelamentoId);
          await Promise.all(serie.map(item=>updateDoc(dref('despesas', item.id), {
            ...camposComuns,
            descricao: `${base.descricao} (${item.parcelaAtual}/${item.parcelaTotal})`,
          })));
          toast(`Alteração aplicada em ${serie.length} parcelas.`);
        } else {
          await updateDoc(dref('despesas', id), { ...camposComuns, mes: mesInicial, pago });
          toast('Despesa salva.');
        }
      } else if(d.recorrenciaId){
        const op = await escolher('Salvar alteração', 'Esta despesa se repete todo mês.', [['este','Só neste mês'],['futuras','Neste mês e nos próximos']]);
        if(!op){ document.getElementById('mSave').disabled=false; return; }
        const aplicarFuturas = op==='futuras';
        if(aplicarFuturas){
          const serie = state.despesas.filter(x=>x.recorrenciaId===d.recorrenciaId && monthOrder(x.mes)>=monthOrder(d.mes));
          await Promise.all(serie.map(item=>updateDoc(dref('despesas', item.id), camposComuns)));
          toast(`Alteração aplicada em ${serie.length} lançamento${serie.length!==1?'s':''}.`);
        } else {
          await updateDoc(dref('despesas', id), { ...camposComuns, mes: mesInicial, pago });
          toast('Despesa salva.');
        }
      } else {
        await updateDoc(dref('despesas', id), { ...base, valor: valorInformado, mes: mesInicial, pago });
        toast('Despesa salva.');
      }
      closeModal(); return;
    }
 
    const hoje = todayKey();
    const dentroDoPassado = (m)=> monthOrder(m) < monthOrder(hoje);
    const statusPara = (m)=> dentroDoPassado(m) ? true : (m===hoje ? pago : false);
 
    if(modo==='parcelado'){
      const totalParcelas = Math.max(1, Number(document.getElementById('fTotalParcelas').value)||1);
      const parcelaAtualNum = Math.max(1, Math.min(totalParcelas, Number(document.getElementById('fParcelaAtual').value)||1));
      const restantes = totalParcelas - parcelaAtualNum + 1;
      const parcelamentoId = genId();
      const criacoes = [];
      for(let i=0;i<restantes;i++){
        const m = addMonths(mesInicial, i);
        const numero = parcelaAtualNum + i;
        criacoes.push(addDoc(col('despesas'), {
          ...base,
          descricao: `${base.descricao} (${numero}/${totalParcelas})`,
          valor: valorInformado,
          mes: m,
          pago: statusPara(m),
          parcelamentoId, parcelaAtual: numero, parcelaTotal: totalParcelas,
        }));
      }
      await Promise.all(criacoes);
    } else {
      const tipo = byId(state.tipos, base.tipoId);
      const rec = tipo ? tipo.recorrencia : null;
      const repetirAuto = document.getElementById('fRepetirAuto');
      const deveRepetir = (rec==='fixo' || rec==='variavel_mensal') && repetirAuto && repetirAuto.checked;
 
      if(!deveRepetir){
        await addDoc(col('despesas'), { ...base, valor: valorInformado, mes: mesInicial, pago });
      } else {
        const recorrenciaId = genId();
        const criacoes = [];
        for(let i=0;i<MESES_AUTOFILL;i++){
          const m = addMonths(mesInicial, i);
          criacoes.push(addDoc(col('despesas'), {
            ...base,
            valor: valorInformado,
            mes: m,
            pago: statusPara(m),
            recorrenciaId,
            recorrenciaTipo: rec,
            sugerido: rec==='variavel_mensal' && i>0,
          }));
        }
        await Promise.all(criacoes);
      }
    }
    closeModal(); toast('Despesa salva.');
  });
}
 
/* ---------- ANTECIPAÇÃO DE PARCELAS ---------- */
async function anteciparParcela(despesaId, mesDestino, adiada){
  const d = byId(state.despesas, despesaId);
  if(!d) return;
  const mesOriginal = d.mesOriginal || d.mes;
  await updateDoc(dref('despesas', d.id), {
    mes: mesDestino,
    mesOriginal,
    antecipada: !adiada, adiada: !!adiada,
  });
}

function openAntecipacaoModal(despesaId, modo){
  const d = byId(state.despesas, despesaId);
  if(!d) return;
  const mesAtual = todayKey();
  // Qualquer mês anterior ao mês atual da parcela serve como destino — inclusive meses
  // passados/retroativos, já que o preenchimento de despesas nem sempre acompanha o mês corrente.
  const opcoes = getMonthsList().filter(m => modo==='adiar' ? monthOrder(m) > monthOrder(d.mes) : monthOrder(m) < monthOrder(d.mes));
  if(opcoes.length===0){
    toast('Não há meses disponíveis para antecipar esta parcela.');
    return;
  }
  const mesPadrao = modo==='adiar' ? opcoes[0] : opcoes.includes(mesAtual) ? mesAtual : opcoes[opcoes.length-1];
  const cartao = d.cartaoId ? byId(state.cartoes, d.cartaoId) : null;
  openModal(`
    <div class="modal-head"><h3>${modo==='adiar'?'Adiar':'Antecipar'} parcela</h3>
      <button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="pagar-com-note" style="display:block; margin-bottom:14px;">
      A parcela <strong>${d.parcelaAtual}/${d.parcelaTotal}</strong> de "<strong>${d.descricao}</strong>" (${fmt(d.valor)}) está agendada para <strong>${monthLabel(d.mes)}</strong>${cartao?` na fatura do ${cartao.nome}`:''}.
      Escolha para qual mês deseja ${modo==='adiar'?'adiar':'antecipar'} essa cobrança. O número da parcela (${d.parcelaAtual}/${d.parcelaTotal}) e o histórico da compra são mantidos.
    </div>
    <div class="field full"><label>${modo==='adiar'?'Adiar para':'Antecipar para'}</label>
      <select id="fMesDestino">${opcoes.map(m=>`<option value="${m}" ${m===mesPadrao?'selected':''}>${monthLabel(m)}</option>`).join('')}</select>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="mCancel">Cancelar</button>
      <button class="btn btn-primary" id="mConfirm">${modo==='adiar'?'Adiar':'Antecipar'} parcela</button>
    </div>
  `);
  document.getElementById('mClose').addEventListener('click', closeModal);
  document.getElementById('mCancel').addEventListener('click', closeModal);
  document.getElementById('mConfirm').addEventListener('click', async ()=>{
    const mesDestino = document.getElementById('fMesDestino').value;
    if(!mesDestino){ toast('Selecione um mês.'); return; }
    if(confirm(`${modo==='adiar'?'Adiar':'Antecipar'} a parcela ${d.parcelaAtual}/${d.parcelaTotal} de ${monthLabel(d.mes)} para ${monthLabel(mesDestino)}?`)){
      await anteciparParcela(d.id, mesDestino, modo==='adiar');
      closeModal();
      toast(`Parcela ${modo==='adiar'?'adiada':'antecipada'} para ${monthLabel(mesDestino)}.`);
    }
  });
}

function openReceitaModal(id){
  const r = id ? byId(state.receitas, id) : null;
  openModal(`
    <div class="modal-head"><h3>${r?'Editar receita':'Nova receita'}</h3>
      <button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="form-grid">
      <div class="field full"><label>Descrição</label><input id="fDesc" value="${r?r.descricao:''}" placeholder="Ex: Salário"></div>
      <div class="field"><label>Valor (R$)</label><input id="fValor" type="number" step="0.01" value="${r?r.valor:''}"></div>
      <div class="field"><label>Mês</label><select id="fMes">${monthOptionsHtml(r?r.mes:todayKey())}</select></div>
      <div class="field full"><label>Conta de destino</label><select id="fConta">${optionsHtml(state.contas, r?r.contaId:null)}</select></div>
      <div class="field"><div class="check-row" style="margin-top:22px;"><input type="checkbox" id="fRecebido" ${(r?receitaRecebida(r):true)?'checked':''}><label style="margin:0;" for="fRecebido">Já recebida (real)</label></div></div>
      ${r?'':'<div class="field"><label>Repetir (meses, ex: salário)</label><input id="fRepetir" type="number" min="1" max="24" value="1"></div>'}
    </div>
    <div class="modal-actions">
      ${r?`<button class="btn btn-danger-outline" id="mDelete">Excluir</button>`:''}
      <button class="btn btn-ghost" id="mCancel">Cancelar</button>
      <button class="btn btn-primary" id="mSave">Salvar</button>
    </div>
  `);
  document.getElementById('mClose').addEventListener('click', closeModal);
  document.getElementById('mCancel').addEventListener('click', closeModal);
  if(r) document.getElementById('mDelete').addEventListener('click', async ()=>{
    if(confirm('Excluir esta receita?')){ await deleteDoc(dref('receitas', id)); closeModal(); }
  });
  document.getElementById('mSave').addEventListener('click', async ()=>{
    const payload = {
      descricao: document.getElementById('fDesc').value.trim(),
      valor: Number(document.getElementById('fValor').value)||0,
      mes: document.getElementById('fMes').value,
      contaId: document.getElementById('fConta').value || null,
    };
    if(!payload.descricao || !payload.valor){ toast('Preencha descrição e valor.'); return; }
    payload.recebido = document.getElementById('fRecebido').checked;
    if(r) await updateDoc(dref('receitas', id), payload);
    else{ const n=Math.max(1,Number(document.getElementById('fRepetir').value)||1);
      await Promise.all(Array.from({length:n},(_,i)=>addDoc(col('receitas'), {...payload, mes:addMonths(payload.mes,i), recebido: i===0?payload.recebido:false}))); }
    closeModal(); toast('Receita salva.');
  });
}
 
function openContaModal(id){
  const c = id ? byId(state.contas, id) : null;
  const emojis = ['🏦','💳','💰','👛','🐷','🪙','💵','🏧'];
  openModal(`
    <div class="modal-head"><h3>${c?'Editar conta':'Nova conta'}</h3>
      <button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="form-grid">
      <div class="field full"><label>Nome</label><input id="fNome" value="${c?c.nome:''}" placeholder="Ex: Nubank"></div>
      <div class="field"><label>Ícone</label><select id="fIcone">${emojis.map(e=>`<option ${c&&c.icone===e?'selected':''}>${e}</option>`).join('')}</select></div>
      <div class="field"><label>Cor</label><input id="fCor" type="color" value="${c?c.cor:'#2fe0a8'}"></div>
      <div class="field full"><label>Saldo inicial (R$)</label><input id="fSaldo" type="number" step="0.01" value="${c?c.saldoInicial:0}"></div>
    </div>
    <div class="modal-actions">
      ${c?`<button class="btn btn-danger-outline" id="mDelete">Excluir</button>`:''}
      <button class="btn btn-ghost" id="mCancel">Cancelar</button>
      <button class="btn btn-primary" id="mSave">Salvar</button>
    </div>
  `);
  document.getElementById('mClose').addEventListener('click', closeModal);
  document.getElementById('mCancel').addEventListener('click', closeModal);
  if(c) document.getElementById('mDelete').addEventListener('click', async ()=>{
    if(confirm('Excluir esta conta?')){ await deleteDoc(dref('contas', id)); closeModal(); }
  });
  document.getElementById('mSave').addEventListener('click', async ()=>{
    const payload = {
      nome: document.getElementById('fNome').value.trim(),
      icone: document.getElementById('fIcone').value,
      cor: document.getElementById('fCor').value,
      saldoInicial: Number(document.getElementById('fSaldo').value)||0,
    };
    if(!payload.nome){ toast('Informe o nome da conta.'); return; }
    if(c) await updateDoc(dref('contas', id), payload);
    else await addDoc(col('contas'), payload);
    closeModal(); toast('Conta salva.');
  });
}
 
function openCategoriaModal(id){
  const c = id ? byId(state.categorias, id) : null;
  const emojis = ['🏠','🍽️','🚗','💊','🎮','📚','📦','👕','✈️','🐾','🎁','📱','💡','⚽','🎓'];
  openModal(`
    <div class="modal-head"><h3>${c?'Editar categoria':'Nova categoria'}</h3>
      <button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="form-grid">
      <div class="field full"><label>Nome</label><input id="fNome" value="${c?c.nome:''}" placeholder="Ex: Casa"></div>
      <div class="field"><label>Ícone</label><select id="fIcone">${emojis.map(e=>`<option ${c&&c.icone===e?'selected':''}>${e}</option>`).join('')}</select></div>
      <div class="field"><label>Cor</label><input id="fCor" type="color" value="${c?c.cor:'#5b9dff'}"></div>
      <div class="field full"><label>Orçamento mensal (R$) — opcional</label><input id="fOrc" type="number" min="0" step="0.01" value="${c?(c.orcamento||''):''}"></div>
    </div>
    <div class="modal-actions">
      ${c?`<button class="btn btn-danger-outline" id="mDelete">Excluir</button>`:''}
      <button class="btn btn-ghost" id="mCancel">Cancelar</button>
      <button class="btn btn-primary" id="mSave">Salvar</button>
    </div>
  `);
  document.getElementById('mClose').addEventListener('click', closeModal);
  document.getElementById('mCancel').addEventListener('click', closeModal);
  if(c) document.getElementById('mDelete').addEventListener('click', async ()=>{
    if(confirm('Excluir esta categoria?')){ await deleteDoc(dref('categorias', id)); closeModal(); }
  });
  document.getElementById('mSave').addEventListener('click', async ()=>{
    const nome = document.getElementById('fNome').value.trim();
    if(!nome){ toast('Informe o nome.'); return; }
    const payload = { nome, icone: document.getElementById('fIcone').value, cor: document.getElementById('fCor').value, orcamento: Number(document.getElementById('fOrc').value)||0 };
    if(c) await updateDoc(dref('categorias', id), payload);
    else await addDoc(col('categorias'), {...payload, subcategorias:[]});
    closeModal(); toast('Categoria salva.');
  });
}
 
function openClasseModal(id){
  const c = id ? byId(state.classes, id) : null;
  openModal(`
    <div class="modal-head"><h3>${c?'Editar classe':'Nova classe'}</h3>
      <button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="form-grid">
      <div class="field full"><label>Nome</label><input id="fNome" value="${c?c.nome:''}" placeholder="Ex: Lazer"></div>
      <div class="field"><label>Meta (% do salário)</label><input id="fMeta" type="number" min="0" max="100" value="${c?c.metaPercentual:''}" placeholder="Ex: 30"></div>
      <div class="field"><label>Cor</label><input id="fCor" type="color" value="${c?c.cor:'#b98cff'}"></div>
    </div>
    <div class="modal-actions">
      ${c?`<button class="btn btn-danger-outline" id="mDelete">Excluir</button>`:''}
      <button class="btn btn-ghost" id="mCancel">Cancelar</button>
      <button class="btn btn-primary" id="mSave">Salvar</button>
    </div>
  `);
  document.getElementById('mClose').addEventListener('click', closeModal);
  document.getElementById('mCancel').addEventListener('click', closeModal);
  if(c) document.getElementById('mDelete').addEventListener('click', async ()=>{
    if(confirm('Excluir esta classe?')){ await deleteDoc(dref('classes', id)); closeModal(); }
  });
  document.getElementById('mSave').addEventListener('click', async ()=>{
    const nome = document.getElementById('fNome').value.trim();
    if(!nome){ toast('Informe o nome.'); return; }
    const payload = { nome, metaPercentual:Number(document.getElementById('fMeta').value)||0, cor: document.getElementById('fCor').value };
    if(c) await updateDoc(dref('classes', id), payload);
    else await addDoc(col('classes'), payload);
    closeModal(); toast('Classe salva.');
  });
}
 
function openSimpleModal(colName, id, label){
  const arr = colName==='tipos'?state.tipos:state.formas;
  const item = id ? byId(arr, id) : null;
  openModal(`
    <div class="modal-head"><h3>${item?'Editar':'Novo(a)'} ${label}</h3>
      <button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="field full"><label>Nome</label><input id="fNome" value="${item?item.nome:''}" placeholder="${label}"></div>
    <div class="modal-actions">
      ${item?`<button class="btn btn-danger-outline" id="mDelete">Excluir</button>`:''}
      <button class="btn btn-ghost" id="mCancel">Cancelar</button>
      <button class="btn btn-primary" id="mSave">Salvar</button>
    </div>
  `);
  document.getElementById('mClose').addEventListener('click', closeModal);
  document.getElementById('mCancel').addEventListener('click', closeModal);
  if(item) document.getElementById('mDelete').addEventListener('click', async ()=>{
    if(confirm('Excluir?')){ await deleteDoc(dref(colName, id)); closeModal(); }
  });
  document.getElementById('mSave').addEventListener('click', async ()=>{
    const nome = document.getElementById('fNome').value.trim();
    if(!nome){ toast('Informe o nome.'); return; }
    if(item) await updateDoc(dref(colName, id), {nome});
    else await addDoc(col(colName), {nome});
    closeModal(); toast('Salvo.');
  });
}
 
function openMesRetroModal(){
  openModal(`
    <div class="modal-head"><h3>Adicionar mês retroativo</h3>
      <button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="field full"><label>Selecione o mês</label><input id="fMes" type="month" value="${todayKey()}"></div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="mCancel">Cancelar</button>
      <button class="btn btn-primary" id="mSave">Adicionar</button>
    </div>
  `);
  document.getElementById('mClose').addEventListener('click', closeModal);
  document.getElementById('mCancel').addEventListener('click', closeModal);
  document.getElementById('mSave').addEventListener('click', async ()=>{
    const mes = document.getElementById('fMes').value;
    if(!mes){ closeModal(); return; }
    const atual = state.config.mesesRetroativos || [];
    if(!atual.includes(mes)){
      await setDoc(dref('meta','geral'), { mesesRetroativos:[...atual, mes] }, {merge:true});
    }
    openMonths.add(mes);
    closeModal(); toast('Mês adicionado.');
  });
}
 
/* ---------- eventos gerais / navegação ---------- */
let activeTab = 'inicio'; document.body.dataset.tab='inicio';
document.querySelectorAll('nav.tabs button').forEach(btn=>{
  if(!btn.dataset.tab) return;
  btn.addEventListener('click', ()=>{
    document.querySelectorAll('nav.tabs button').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    document.querySelectorAll('section.view').forEach(v=>v.classList.remove('active'));
    document.getElementById('view-'+btn.dataset.tab).classList.add('active');
    activeTab = btn.dataset.tab; document.body.dataset.tab = activeTab;
    if(['contas','dashboards','config'].includes(activeTab)) document.querySelector('nav.tabs [data-more]').classList.add('active');
    scrollTo(0,0);
    updateFab();
    if(activeTab==='dashboards'){ initDashboards(); renderDashboards(); }
  });
});
function updateFab(){
  const fab = document.getElementById('fabAdd');
  fab.style.display = (activeTab==='config' || activeTab==='dashboards' || activeTab==='inicio') ? 'none' : '';
  fab.dataset.l = {despesas:'Nova despesa',receitas:'Nova receita',contas:'Nova conta',cartoes:'Novo cartão'}[activeTab]||'';
}
document.getElementById('fabAdd').addEventListener('click', ()=>{
  if(activeTab==='despesas') openDespesaModal(null, todayKey());
  else if(activeTab==='receitas') openReceitaModal(null);
  else if(activeTab==='contas') openContaModal(null);
  else if(activeTab==='cartoes') openCartaoModal(null);
});
document.querySelectorAll('.tab-nav-sm button').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    document.querySelectorAll('.tab-nav-sm button').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    document.querySelectorAll('.cfg-view').forEach(v=>v.style.display='none');
    document.getElementById('cfg-'+btn.dataset.cfg).style.display='block';
    if(btn.dataset.cfg==='ia') renderConfigIA();
  });
});
document.getElementById('btnAddMesRetro').addEventListener('click', openMesRetroModal);
document.getElementById('chkOcultarRetroativos').addEventListener('change', (e)=>{
  ocultarRetroativos = e.target.checked;
  localStorage.setItem('cofre_ocultarRetroativos', ocultarRetroativos ? '1' : '0');
  renderDespesas();
});
document.getElementById('btnNovaReceita').addEventListener('click', ()=>openReceitaModal(null));
document.getElementById('btnNovaConta').addEventListener('click', ()=>openContaModal(null));
document.getElementById('btnNovoCartao').addEventListener('click', ()=>openCartaoModal(null));
document.getElementById('btnNovaCategoria').addEventListener('click', ()=>openCategoriaModal(null));
document.getElementById('btnNovoTipo').addEventListener('click', ()=>openTipoModal(null));
document.getElementById('btnNovaClasse').addEventListener('click', ()=>openClasseModal(null));
document.getElementById('btnNovaForma').addEventListener('click', ()=>openSimpleModal('formasPagamento', null, 'Forma de pagamento'));
 

/* ---------- Dashboards: comprometimento e economia ---------- */
function renderCompromet(){
  const el=document.getElementById('dashComprometBody'); if(!el) return;
  const hoje=todayKey(), ho=monthOrder(hoje);
  const meses=getMonthsList().filter(m=>monthOrder(m)>=ho).slice(0,12);
  let acc=state.contas.reduce((s,c)=>s+saldoConta(c.id),0)+netPrev(m=>monthOrder(m)<ho);
  const sum=(arr,f)=>arr.filter(f).reduce((s,x)=>s+Number(x.valor||0),0);
  const dados=meses.map(m=>{
    const rr=sum(state.receitas,r=>r.mes===m&&receitaRecebida(r)), rp=sum(state.receitas,r=>r.mes===m&&!receitaRecebida(r));
    const dr=sum(state.despesas,d=>d.mes===m&&d.pago), dp=sum(state.despesas,d=>d.mes===m&&!d.pago);
    acc+=rp-dp; return {m,rr,rp,dr,dp,acc};
  });
  const max=Math.max(1,...dados.map(x=>Math.max(x.rr+x.rp,x.dr+x.dp)));
  const seg=(v,cor,prev)=>`<span class="seg ${prev?'prev':''}" style="width:${v/max*100}%;background-color:${cor}"></span>`;
  el.innerHTML=dados.map(x=>{
    const renda=x.rr+x.rp, desp=x.dr+x.dp, pct=renda>0?desp/renda*100:(desp>0?100:0), livre=renda-desp;
    return `<div class="dual-month ${x.m===hoje?'is-current':''}">
      <div class="dual-month-head"><div class="name">${monthLabel(x.m)}</div><div class="saldo" style="color:${livre<0?'var(--rose)':'var(--text-muted)'}">${livre<0?'⚠️ ':''}Livre: ${fmt(livre)} • ${pct.toFixed(0)}% comprometido</div></div>
      <div class="dual-line"><div class="dl-lbl">Renda</div><div class="dl-track" style="display:flex">${seg(x.rr,'var(--emerald)')}${seg(x.rp,'var(--emerald)',1)}</div><div class="dl-val">${fmt(renda)}</div></div>
      <div class="dual-line"><div class="dl-lbl">Gastos</div><div class="dl-track" style="display:flex">${seg(x.dr,'var(--rose)')}${seg(x.dp,'var(--rose)',1)}</div><div class="dl-val">${fmt(desp)}</div></div>
      <div class="limit-row" style="margin-top:4px"><span>Real ${fmt(x.rr)} / ${fmt(x.dr)} • Previsto ${fmt(x.rp)} / ${fmt(x.dp)}</span><span>Saldo projetado: <strong style="color:${x.acc>=0?'var(--emerald)':'var(--rose)'}">${fmt(x.acc)}</strong></span></div></div>`;
  }).join('')||'<div class="empty-msg">Sem dados.</div>';
}
function renderEconomia(){
  const el=document.getElementById('dashEconomiaBody'); if(!el) return;
  const e=dashboardEls(), rg=periodoRange(e.periodoInicio,e.periodoFim); if(!rg) return;
  const ds=state.despesas.filter(d=>{const o=monthOrder(d.mes);return o>=rg.start&&o<=rg.end;});
  const sum=a=>a.reduce((s,d)=>s+Number(d.valor||0),0), tot=sum(ds);
  const gr=[['essencial','Essencial','var(--emerald)'],['reduzivel','Reduzível','var(--amber)'],['superfluo','Supérfluo','var(--rose)'],['','Não classificado','var(--text-muted)']]
    .map(([k,l,c])=>({l,c,v:sum(ds.filter(d=>(d.essencialidade||'')===k))}));
  const evit=gr[1].v+gr[2].v, top=new Map();
  ds.filter(d=>d.essencialidade==='reduzivel'||d.essencialidade==='superfluo').forEach(d=>{const k=d.descricao.replace(/\s*\(\d+\/\d+\)$/,''); top.set(k,(top.get(k)||0)+Number(d.valor||0));});
  el.innerHTML=gr.map(x=>`<div class="bar-row"><div class="bl"><span>${x.l}</span><span>${fmt(x.v)} • ${tot?(x.v/tot*100).toFixed(0):0}%</span></div><div class="bar-track"><div class="bar-fill" style="width:${tot?x.v/tot*100:0}%;background:${x.c}"></div></div></div>`).join('')
   +`<div class="dash-hint">Reduzível + supérfluo = <strong>${fmt(evit)}</strong>. Cortando 10% você economiza ${fmt(evit*.1)}; cortando 20%, ${fmt(evit*.2)} no período.</div>`
   +[...top.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5).map(([k,v])=>`<div class="row-between" style="font-size:12.5px;padding:3px 0;"><span>${esc(k)}</span><span class="mono">${fmt(v)}</span></div>`).join('');
}

/* ---------- Parcelamentos ---------- */
function renderParcelamentos(){
  const el=document.getElementById('parcelamentosBody'); if(!el) return;
  const g=new Map();
  state.despesas.filter(d=>d.parcelamentoId).forEach(d=>{ if(!g.has(d.parcelamentoId)) g.set(d.parcelamentoId,[]); g.get(d.parcelamentoId).push(d); });
  const ativos=[...g.values()].map(its=>{
    its.sort((a,b)=>monthOrder(a.mes)-monthOrder(b.mes));
    const ab=its.filter(i=>!i.pago), u=its[0];
    return {nome:u.descricao.replace(/\s*\(\d+\/\d+\)$/,''), cartao:byId(state.cartoes,u.cartaoId), tp:u.parcelaTotal||its.length, ab, valor:Number(u.valor||0), fim:its[its.length-1].mes, saldo:ab.reduce((s,i)=>s+Number(i.valor||0),0)};
  }).filter(x=>x.ab.length>0);
  if(!ativos.length){ el.innerHTML='<div class="empty-msg">Nenhuma compra parcelada em aberto.</div>'; return; }
  const porCartao=new Map();
  ativos.forEach(a=>{ const k=a.cartao?(a.cartao.icone||'💳')+' '+a.cartao.nome:'Sem cartão'; if(!porCartao.has(k)) porCartao.set(k,[]); porCartao.get(k).push(a); });
  const hoje=todayKey(), meses=Array.from({length:12},(_,i)=>addMonths(hoje,i));
  const pm=meses.map(m=>({m,t:state.despesas.filter(d=>d.parcelamentoId&&!d.pago&&d.mes===m).reduce((s,d)=>s+Number(d.valor||0),0)}));
  const mx=Math.max(1,...pm.map(x=>x.t));
  el.innerHTML=[...porCartao.entries()].map(([k,arr])=>`<div class="receita-group"><div class="receita-group-head"><span>${esc(k)}</span><span>Saldo devedor ${fmt(arr.reduce((s,a)=>s+a.saldo,0))}</span></div>`
    +arr.sort((a,b)=>b.saldo-a.saldo).map(a=>`<div class="row-between" style="padding:6px 0;font-size:12.5px;"><span>${esc(a.nome)} <span class="tag parcela">${a.tp-a.ab.length}/${a.tp} pagas</span></span><span class="mono">${fmt(a.valor)}/mês • até ${monthLabel(a.fim)} • resta ${fmt(a.saldo)}</span></div>`).join('')+'</div>').join('')
    +'<div class="receita-group-head" style="margin-top:8px;"><span>Parcelas por mês (renda comprometida)</span><span></span></div>'
    +pm.map(x=>`<div class="cmp-row ${x.m===hoje?'is-current':''}"><div class="cmp-label">${monthLabel(x.m)}</div><div class="cmp-track"><div class="cmp-fill" style="width:${x.t/mx*100}%;background:var(--violet)"></div></div><div class="cmp-val">${fmt(x.t)}</div></div>`).join('');
}

/* ---------- Login, backup ---------- */
let started=false;
/* Migração única: copia os dados antigos (coleções na raiz) para users/{uid}, mantendo os IDs.
   Os dados da raiz NÃO são apagados aqui; ficam como cópia até o dono conferir. */
const COLS_RAIZ=['categorias','tipos','classes','formasPagamento','contas','cartoes','despesas','receitas','transferencias','metas','meta'];
async function migrarDadosRaiz(){
  const marca=doc(db,'users',uid);
  let m=null;
  try{ m=await getDocFromServer(marca); }
  catch(e){ const c=await getDoc(marca).catch(()=>null); if(c&&c.exists()&&c.data().migracaoRaiz) return true; throw e; }
  if(m.exists()&&m.data().migracaoRaiz) return true;
  let total=0, b=writeBatch(db), n=0;
  for(const nome of COLS_RAIZ){
    let snap;
    try{ snap=await getDocsFromServer(collection(db,nome)); }
    catch(e){ if(e.code==='permission-denied') continue; throw e; } // sem acesso à raiz = nada a migrar para esta conta
    for(const d of snap.docs){
      b.set(doc(db,'users',uid,nome,d.id), d.data()); total++;
      if(++n%400===0){ await b.commit(); b=writeBatch(db); }
    }
  }
  b.set(marca,{migracaoRaiz:Date.now(), docsMigrados:total},{merge:true});
  await b.commit();
  if(total) toast(`Seus dados foram movidos para a sua área protegida (${total} registros).`);
  return true;
}
let migrando=false;
async function iniciarDados(){
  if(started||migrando) return;
  migrando=true;
  try{ await migrarDadosRaiz(); started=true; startListeners(); }
  catch(e){
    console.error('migração', e);
    toast('Não foi possível preparar seus dados ('+(e.code||'erro')+'). Verifique a conexão; vou tentar de novo.');
    setTimeout(()=>{ if(uid) iniciarDados(); }, 15000);
  }
  finally{ migrando=false; }
}
addEventListener('online',()=>{ if(uid&&!started) iniciarDados(); });
onAuthStateChanged(auth,u=>{
  document.getElementById('loginGate').style.display=u?'none':'flex';
  splashPronto('auth'); if(!u) splashPronto('dados'); else { setSpTag('Sincronizando seus dados…'); setTimeout(acaoURL,2700); }
  if(u&&uid&&u.uid!==uid){ location.reload(); return; }
  uid=u?u.uid:null;
  if(u) iniciarDados();
  if(ANDROID){ if(u) sincronizarAndroid(false); else ANDROID.sair(); }
});
if(!PARAMS_INICIO.has('app-login')) getRedirectResult(auth).catch(()=>{});
document.getElementById('btnLogin').addEventListener('click',async()=>{
  if(ANDROID){ ANDROID.entrarGoogle(); toast('Abrindo o navegador para você escolher a conta Google…'); return; }
  const p=new GoogleAuthProvider();
  try{ await signInWithPopup(auth,p); }
  catch(e){ if(['auth/popup-blocked','auth/operation-not-supported-in-this-environment','auth/web-storage-unsupported'].includes(e.code)) signInWithRedirect(auth,p);
    else if(!['auth/popup-closed-by-user','auth/cancelled-popup-request'].includes(e.code)) toast('Falha no login: '+e.code); }
});
document.getElementById('btnLogout').addEventListener('click',()=>{ if(confirm('Sair da conta?')) signOut(auth).then(()=>location.reload()); });
const COLS={categorias:'categorias',tipos:'tipos',classes:'classes',contas:'contas',formas:'formasPagamento',cartoes:'cartoes',despesas:'despesas',receitas:'receitas',transferencias:'transferencias',metas:'metas',dividas:'dividas',entrada:'entrada'};
const BACKUP_VERSAO=2;
document.getElementById('btnExport').addEventListener('click',()=>{
  const data={versao:BACKUP_VERSAO, exportadoEm:new Date().toISOString(), ...Object.fromEntries(Object.keys(COLS).map(k=>[k,state[k]||[]])),
    ia:state.ia||{}, config:{mesesRetroativos:state.config?.mesesRetroativos||[], plano:state.config?.plano||null, entradaRegras:state.config?.entradaRegras||[], entradaAuto:state.config?.entradaAuto||null}};
  const nome='cofre-backup-'+todayKey()+'.json', json=JSON.stringify(data,null,1);
  if(ANDROID){ ANDROID.salvarArquivo(nome,'application/json',json); return; } // WebView não baixa arquivos: o Android pergunta onde salvar
  const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([json],{type:'application/json'}));
  a.download=nome; a.click(); toast('Backup exportado.');
});
document.getElementById('btnImport').addEventListener('click',()=>document.getElementById('fileImport').click());
document.getElementById('fileImport').addEventListener('change',async e=>{
  const f=e.target.files[0]; if(!f) return;
  let data;
  try{ data=JSON.parse(await f.text()); if(!data||typeof data!=='object'||Array.isArray(data)) throw 0; }
  catch(err){ toast('Arquivo inválido.'); e.target.value=''; return; }
  e.target.value='';
  if(!confirm('Importar este backup? Registros com o mesmo ID serão sobrescritos.')) return;
  try{
    let b=writeBatch(db), n=0, total=0;
    const gravar=async(ref,val,opts)=>{ opts?b.set(ref,val,opts):b.set(ref,val); total++; if(++n>=400){ await b.commit(); b=writeBatch(db); n=0; } };
    for(const [k,nomeCol] of Object.entries(COLS)){
      if(!Array.isArray(data[k])) continue;
      for(const {id,...rest} of data[k]) if(id) await gravar(dref(nomeCol,String(id)),rest);
    }
    if(data.ia && typeof data.ia==='object' && Object.keys(data.ia).length) await gravar(dref('meta','ia'),data.ia);
    const retro=data.config?.mesesRetroativos;
    if(Array.isArray(retro) && retro.length){
      const unidos=[...new Set([...(state.config?.mesesRetroativos||[]),...retro])].sort();
      await gravar(dref('meta','geral'),{mesesRetroativos:unidos,seeded:true},{merge:true});
    }
    if(data.config?.entradaAuto && typeof data.config.entradaAuto==='object') await gravar(dref('meta','geral'),{entradaAuto:data.config.entradaAuto},{merge:true});
    if(Array.isArray(data.config?.entradaRegras) && data.config.entradaRegras.length) await gravar(dref('meta','geral'),{entradaRegras:data.config.entradaRegras},{merge:true});
    if(data.config?.plano && typeof data.config.plano==='object') await gravar(dref('meta','geral'),{plano:data.config.plano},{merge:true});
    if(n) await b.commit();
    toast('Backup importado: '+total+' registros.');
  }catch(err){ console.error(err); toast('Falha ao importar: '+(err.code||err.message||err)); }
});

/* ---------- Lançamento inteligente (IA via workers) ---------- */
const PROXIES_WORKERS=[
  "https://certificados-groq-proxy.genesisgns.workers.dev/",
  "https://gns91-groq-proxy.genesisgns.workers.dev/",
  "https://forzion-gpt-proxy.genesisgns.workers.dev/",
  "https://mamoot-gpt-proxy.genesisgns.workers.dev/",
  "https://astro-gns-proxy.genesisgns.workers.dev/",
  "https://shiny-sky-21dd.genesisgns.workers.dev/",
  "https://astro2.genesisgns.workers.dev/",
  "https://interno.genesisgns.workers.dev/"
];
let iaIdx=0, iaMsgs=null, iaRodadas=0;
const hojeISO=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
function mesFaturaCartao(c,iso){
  const [y,m,d]=iso.split('-').map(Number); let mes=`${y}-${String(m).padStart(2,'0')}`;
  if(c.diaFechamento && d>=c.diaFechamento) mes=addMonths(mes,1);           // compra após o fechamento cai na fatura seguinte
  if(c.diaFechamento && c.diaVencimento && c.diaVencimento<=c.diaFechamento) mes=addMonths(mes,1); // vence no mês seguinte ao fechamento
  return mes;
}
function contextoIA(){
  const nomeDe=(arr,id)=>(byId(arr,id)||{}).nome||'';
  const hist=new Map();
  state.despesas.slice().sort((a,b)=>monthOrder(b.mes)-monthOrder(a.mes)).forEach(d=>{
    const k=(d.descricao||'').replace(/\s*\(\d+\/\d+\)$/,'').toLowerCase(); if(!k||hist.has(k)||hist.size>=100) return;
    hist.set(k,[nomeDe(state.categorias,d.categoriaId),d.subcategoria||'',d.essencialidade||'',nomeDe(state.classes,d.classeId),nomeDe(state.tipos,d.tipoId)]);
  });
  return {hoje:hojeISO(), padroes:state.ia.padroes||{}, regras_do_usuario:(state.ia.regras||'').slice(0,6000),
    categorias:state.categorias.map(c=>({id:c.id,nome:c.nome,subs:c.subcategorias||[]})),
    tipos:state.tipos.map(t=>({id:t.id,nome:t.nome})), classes:state.classes.map(c=>({id:c.id,nome:c.nome})),
    contas:state.contas.map(c=>({id:'conta:'+c.id,nome:c.nome})),
    cartoes:state.cartoes.map(c=>({id:'cartao:'+c.id,nome:c.nome,fecha:c.diaFechamento,vence:c.diaVencimento})),
    formas:state.formas.map(f=>({id:f.id,nome:f.nome})),
    historico_descricao__categoria_sub_essencialidade_classe_tipo:Object.fromEntries(hist)};
}
function promptIA(arquivo){
  return `Você é o assistente de lançamentos de um app de finanças pessoais. Converta o texto em UMA OU MAIS despesas (ex.: "30 no Uber e 50 no mercado" = 2 lançamentos). Responda SOMENTE com JSON válido, sem texto fora do JSON.
PRIORIDADE: preencher SEM perguntar. Decida sozinho usando, nesta ordem: (1) "regras_do_usuario" e "padroes"; (2) o "historico" (descrição→categoria/sub/essencialidade/classe/tipo); (3) bom senso (farmácia→Saúde/Farmácia, supermercado→Alimentação/Mercado, mesmo que o nome do estabelecimento seja desconhecido).
Quando faltar informação use os padrões: sem meio de pagamento → padroes.pagarCom; "débito/pix/dinheiro" sem conta → padroes.contaDebito; "crédito/cartão" sem nome → padroes.cartaoCredito; "Visa", "Nubank" etc. → cartão cadastrado com esse nome. Sem data → hoje. Parcelado com valor ambíguo → assuma que é o valor TOTAL. Essencialidade, classe e tipo: decida você.
Só pergunte se for IMPOSSÍVEL decidir (sem padrão, sem histórico e sem como deduzir o meio de pagamento) — no máximo 1 pergunta.
Sempre liste em "suposicoes" (curtas) o que você assumiu ou inferiu.
Formatos: {"lancamentos":[{"descricao":"","valor":0,"valorTipo":"total|parcela","data":"YYYY-MM-DD","parcelas":1,"parcelaAtual":1,"categoriaId":"","subcategoria":"","tipoId":"","classeId":"","essencialidade":"essencial|reduzivel|superfluo","pagarCom":"id de contas/cartoes do contexto","formaPagamentoId":"","suposicoes":["..."]}]} ou {"perguntas":["..."]}.
Use SOMENTE ids do contexto.${arquivo?`
O texto vem de recibo, fatura, extrato ou planilha: extraia CADA gasto como um lançamento (ignore saldos, totais, pagamentos recebidos e estornos; recibo único = 1 lançamento com o total). Se houver 'parcela X/Y', use parcelas=Y, parcelaAtual=X e valorTipo=parcela. Datas dd/mm sem ano usam o ano de hoje. NÃO faça perguntas.`:''}
CONTEXTO: ${JSON.stringify(contextoIA())}`;
}
function maiorString(o,d=0){
  if(typeof o==='string') return o;
  if(!o||typeof o!=='object'||d>4) return '';
  let best=''; for(const v of Object.values(o)){ const t=maiorString(v,d+1); if(t.length>best.length) best=t; } return best;
}
function extrairTextoIA(j){
  if(typeof j==='string') return j;
  const c=j?.choices?.[0]?.message?.content ?? j?.candidates?.[0]?.content?.parts?.[0]?.text ?? j?.reply ?? j?.response ?? j?.text ?? j?.output ?? j?.content ?? j?.message ?? j?.answer ?? j?.resposta ?? j?.result ?? j?.resultado;
  if(Array.isArray(c)) return c.map(b=>b.text||'').join('');
  if(typeof c==='string') return c;
  return maiorString(c!=null?c:j);
}
async function tentarWorker(url,body,ms){
  const ac=new AbortController(), t=setTimeout(()=>ac.abort(),ms);
  try{
    const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:ac.signal});
    const raw=await r.text();
    if(!r.ok) throw new Error('HTTP '+r.status+' '+raw.slice(0,90));
    let j; try{ j=JSON.parse(raw); }catch(_){ j=raw; }
    const direto=[j,j&&j.response,j&&j.result,j&&j.data].find(x=>x&&typeof x==='object'&&(x.lancamento||x.perguntas));
    if(direto) return direto;
    const txt=extrairTextoIA(j)||''; const a=txt.indexOf('{'), b=txt.lastIndexOf('}');
    if(a<0||b<a) throw new Error('resposta sem JSON: '+(txt||raw).slice(0,90));
    return JSON.parse(txt.slice(a,b+1));
  }catch(e){ throw new Error(e.name==='AbortError'?'tempo esgotado':e.message); }
  finally{ clearTimeout(t); }
}
async function chamarIA(messages){
  const conversa=messages.slice(1).map(m=>(m.role==='user'?'USUÁRIO: ':'ASSISTENTE: ')+m.content).join('\n\n');
  const formatos=[['prompt',{prompt:messages[0].content+'\n\n'+conversa+'\n\nResponda apenas com o JSON.'}],['messages',{messages}]];
  const erros=[];
  for(const url of PROXIES_WORKERS){            // ordem de prioridade: só passa para a próxima se esta falhar
    const nome=new URL(url).hostname.split('.')[0];
    for(const [nf,body] of formatos){
      try{ return await tentarWorker(url,body,25000); }
      catch(e){ erros.push(nome+' ('+nf+'): '+e.message); if(!/HTTP 4(00|22)/.test(e.message)) break; }
    }
  }
  const err=new Error('nenhuma worker respondeu'); err.detalhes=erros; throw err;
}
function openIAModal(){
  iaMsgs=null; iaRodadas=0;
  openModal(`<div class="modal-head"><h3>✨ Lançamento inteligente</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="field full"><label>Descreva um ou mais gastos (digite, fale ou envie um arquivo)</label><textarea id="iaTexto" rows="3" placeholder="Ex: ontem gastei 900 no Jacomar no Visa em 5x, e 30 de Uber no débito"></textarea></div>
    <div class="mic-wrap"><button type="button" class="mic-big" id="iaMic" aria-label="Falar seus gastos"><svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/></svg><span class="mic-bars"><i></i><i></i><i></i><i></i><i></i></span></button><div class="mic-label">Toque e fale seus gastos</div></div>
    <div style="display:flex;justify-content:center;margin-top:4px;"><button class="btn btn-ghost btn-sm" id="iaAnexo">📎 Foto, PDF ou planilha</button><input type="file" id="iaArq" accept="image/*,.pdf,.xlsx,.xls,.csv,.ofx,.txt" hidden></div>
    <div style="font-size:11.5px;color:var(--text-muted);margin-top:8px;">Arquivos são lidos só no seu aparelho e descartados: nada é salvo, e só o texto extraído vai para a IA.</div>
    <div class="pagar-com-note" id="iaResp" style="display:block;margin-top:10px;">Eu preencho o formulário e você confere antes de salvar. Se eu tiver dúvida, pergunto.</div>
    <div class="modal-actions"><button class="btn btn-ghost" id="mCancel">Cancelar</button><button class="btn btn-primary" id="iaEnviar">Interpretar</button></div>`);
  document.getElementById('mClose').addEventListener('click',closeModal);
  document.getElementById('mCancel').addEventListener('click',closeModal);
  const ta=document.getElementById('iaTexto'), resp=document.getElementById('iaResp'), btn=document.getElementById('iaEnviar');
  const mic=document.getElementById('iaMic'), arq=document.getElementById('iaArq');
  mic.addEventListener('click',()=>ditar(ta,mic,()=>btn.click()));
  document.getElementById('iaAnexo').addEventListener('click',()=>arq.click());
  arq.addEventListener('change',e=>{ const f=e.target.files[0]; e.target.value=''; if(f) processarArquivo(f,resp,btn); });
  btn.addEventListener('click',async()=>{
    const txt=ta.value.trim(); if(!txt) return;
    const txtF=iaRodadas>0?txt+' (Não faça mais perguntas: preencha com sua melhor estimativa e registre em suposicoes.)':txt;
    if(!iaMsgs) iaMsgs=[{role:'system',content:promptIA()},{role:'user',content:txtF}]; else iaMsgs.push({role:'user',content:txtF});
    resp.innerHTML='Interpretando…'; btn.disabled=true; const lbl=document.querySelector('.mic-label'); if(lbl) lbl.textContent='Toque e fale seus gastos';
    try{
      const r=await chamarIA(iaMsgs); iaMsgs.push({role:'assistant',content:JSON.stringify(r)});
      if(r.perguntas&&r.perguntas.length){ iaRodadas++; resp.innerHTML='🤔 Preciso confirmar:<br>'+r.perguntas.map(p=>'• '+esc(p)).join('<br>'); ta.value=''; ta.placeholder='Responda aqui…'; ta.focus(); }
      else if(r.lancamentos||r.lancamento){ const L=r.lancamentos||[r.lancamento]; closeModal(); if(L.length===1) aplicarLancamentoIA(L[0]); else openRevisaoLote(L); }
      else throw new Error('resposta inesperada');
    }catch(e){ resp.innerHTML='Não consegui interpretar ('+esc(e.message)+'). Reescreva ou use "Nova despesa".'+(e.detalhes?'<br><small style="color:var(--text-muted)">Detalhes técnicos:<br>'+e.detalhes.slice(0,12).map(esc).join('<br>')+'</small>':''); }
    btn.disabled=false;
  });
}
function aplicarLancamentoIA(l){
  if(!l.pagarCom && state.ia.padroes && state.ia.padroes.pagarCom) l.pagarCom=state.ia.padroes.pagarCom;
  const data=/^\d{4}-\d{2}-\d{2}$/.test(l.data)?l.data:hojeISO();
  const cartao=String(l.pagarCom||'').startsWith('cartao:')?byId(state.cartoes,l.pagarCom.split(':')[1]):null;
  const n=Math.max(1,Number(l.parcelas)||1);
  const mes=cartao?mesFaturaCartao(cartao,data):data.slice(0,7);
  const valor=l.valorTipo==='parcela'?Number(l.valor):round2(Number(l.valor)/n);
  openDespesaModal(null,mes);
  if(Array.isArray(l.suposicoes)&&l.suposicoes.length) document.querySelector('#modalBox .modal-head').insertAdjacentHTML('afterend',`<div class="pagar-com-note" style="display:block;margin-bottom:10px;">🤖 Assumi: ${l.suposicoes.map(esc).join(' • ')}</div>`);
  const set=(id,v)=>{ const e=document.getElementById(id); if(!e||v==null||v==='') return; e.value=v; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); };
  set('fDesc',l.descricao); set('fCat',l.categoriaId); set('fSub',l.subcategoria); set('fTipo',l.tipoId); set('fClasse',l.classeId); set('fEss',l.essencialidade);
  set('fForma',l.formaPagamentoId); set('fPagarCom',l.pagarCom);
  if(n>1){ document.querySelector('#fModo [data-modo="parcelado"]').click(); set('fTotalParcelas',n); set('fParcelaAtual',1); }
  set('fValor',valor); set('fMes',mes);
  if(!cartao && n===1 && data<=hojeISO()) document.getElementById('fPago').checked=true;
  toast(cartao?`Fatura de ${monthLabel(mes)} — confira e salve.`:'Confira e salve.');
}
document.getElementById('btnIA').addEventListener('click',openIAModal);


/* ---------- Filtros de despesas ---------- */
const normalizar=t=>(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const filtro={q:'',cat:'',st:''};
const filtroAtivo=()=>!!(filtro.q||filtro.cat||filtro.st);
function passaFiltro(d){
  if(filtro.q && !normalizar((d.descricao||'')+' '+(d.subcategoria||'')).includes(normalizar(filtro.q))) return false;
  if(filtro.cat && d.categoriaId!==filtro.cat) return false;
  if(filtro.st==='pago' && !d.pago) return false;
  if(filtro.st==='previsto' && d.pago) return false;
  return true;
}
function popularFiltroCat(){
  const sel=document.getElementById('fltCat'); if(!sel) return;
  sel.innerHTML='<option value="">Todas as categorias</option>'+state.categorias.map(c=>`<option value="${c.id}">${esc(c.nome)}</option>`).join('');
  sel.value=filtro.cat;
}
document.getElementById('fltQ').addEventListener('input',e=>{ filtro.q=e.target.value.trim(); renderDespesas(); });
document.getElementById('fltCat').addEventListener('change',e=>{ filtro.cat=e.target.value; renderDespesas(); });
document.getElementById('fltSt').addEventListener('change',e=>{ filtro.st=e.target.value; renderDespesas(); });

/* ---------- Vencimentos ---------- */
function renderVencimentos(){
  const el=document.getElementById('vencBody'), card=document.getElementById('vencCard'); if(!el) return;
  const hoje=new Date(); hoje.setHours(0,0,0,0);
  const itens=[], faturas=new Map();
  state.despesas.filter(d=>!d.pago).forEach(d=>{
    if(d.cartaoId){
      const c=byId(state.cartoes,d.cartaoId); if(!c||!c.diaVencimento) return;
      const k=d.mes+'|'+d.cartaoId; if(!faturas.has(k)) faturas.set(k,{desc:'Fatura '+c.nome,mes:d.mes,dia:c.diaVencimento,valor:0});
      faturas.get(k).valor+=Number(d.valor||0);
    } else if(d.vencimento) itens.push({desc:d.descricao,mes:d.mes,dia:d.vencimento,valor:Number(d.valor||0)});
  });
  const lim=new Date(hoje); lim.setDate(lim.getDate()+14);
  const lista=[...itens,...faturas.values()].map(x=>{const [y,m]=x.mes.split('-').map(Number); return {...x,data:new Date(y,m-1,Math.min(x.dia,new Date(y,m,0).getDate()))};})
    .filter(x=>x.data<=lim).sort((a,b)=>a.data-b.data);
  vencLista=lista; renderInicio();
  card.style.display=lista.length?'block':'none';
  el.innerHTML=lista.map(x=>{
    const atr=x.data<hoje, dd=Math.round((x.data-hoje)/864e5);
    return `<div class="row-between" style="padding:5px 0;font-size:12.5px;"><span style="color:${atr?'var(--rose)':'var(--text-primary)'}">${atr?'⚠️ Atrasada • ':''}${x.data.toLocaleDateString('pt-BR')} ${dd===0?'(hoje)':(atr?'':'(em '+dd+'d)')} — ${esc(x.desc)}</span><span class="mono">${fmt(x.valor)}</span></div>`;
  }).join('');
}

/* ---------- Orçamento por categoria ---------- */
function renderOrcamento(){
  const el=document.getElementById('dashOrcBody'); if(!el) return;
  const mes=todayKey(), cats=state.categorias.filter(c=>Number(c.orcamento)>0);
  if(!cats.length){ el.innerHTML='<div class="empty-msg">Defina o orçamento mensal em Config → Categorias → editar.</div>'; return; }
  const sum=(c,p)=>state.despesas.filter(d=>d.mes===mes&&d.categoriaId===c.id&&!!d.pago===p).reduce((s,d)=>s+Number(d.valor||0),0);
  el.innerHTML=cats.map(c=>{
    const real=sum(c,true), prev=sum(c,false), tot=real+prev, lim=Number(c.orcamento), mx=Math.max(lim,tot), pct=tot/lim*100;
    const cor=pct>100?'var(--rose)':(pct>=80?'var(--amber)':'var(--emerald)');
    return `<div class="bar-row"><div class="bl"><span>${esc(c.icone||'')} ${esc(c.nome)}</span><span style="color:${cor}">${fmt(tot)} de ${fmt(lim)} (${pct.toFixed(0)}%)${pct>100?' ⚠️ estourou '+fmt(tot-lim):''}</span></div>
      <div class="bar-track" style="display:flex"><span class="seg" style="width:${real/mx*100}%;background-color:${cor}"></span><span class="seg prev" style="width:${prev/mx*100}%;background-color:${cor}"></span><div class="bar-target" style="left:${lim/mx*100}%"></div></div></div>`;
  }).join('');
}

/* ---------- Gráficos (Chart.js) ---------- */
let chCat=null, chMes=null;
function despesasPeriodo(rg){ return state.despesas.filter(d=>{const o=monthOrder(d.mes);return o>=rg.start&&o<=rg.end;}); }
function renderCharts(){
  if(typeof Chart==='undefined') return;
  const cv1=document.getElementById('chartCat'), cv2=document.getElementById('chartMes'); if(!cv1||!cv2) return;
  const e=dashboardEls(), rg=periodoRange(e.periodoInicio,e.periodoFim); if(!rg) return;
  Chart.defaults.color='#9ba0c2'; Chart.defaults.borderColor='#2d3148';
  const porCat=new Map(); despesasPeriodo(rg).forEach(d=>{const k=d.categoriaId||'_'; porCat.set(k,(porCat.get(k)||0)+Number(d.valor||0));});
  const arr=[...porCat.entries()].sort((a,b)=>b[1]-a[1]), cats=arr.map(([k])=>byId(state.categorias,k));
  if(chCat) chCat.destroy();
  chCat=new Chart(cv1,{type:'doughnut',data:{labels:cats.map(c=>c?c.nome:'Sem categoria'),datasets:[{data:arr.map(a=>a[1]),backgroundColor:cats.map(c=>c?c.cor:'#666b8c'),borderColor:'#171a27'}]},
    options:{maintainAspectRatio:false,plugins:{legend:{position:'bottom'},tooltip:{callbacks:{label:c=>' '+fmt(c.parsed)}}},onClick:(ev,els)=>{ if(els.length) detalharCategoria(arr[els[0].index][0],rg); }}});
  const meses=getMonthsList().filter(m=>monthOrder(m)>=rg.start&&monthOrder(m)<=rg.end);
  const S=(a,m)=>a.filter(x=>x.mes===m).reduce((s,x)=>s+Number(x.valor||0),0);
  const rec=meses.map(m=>S(state.receitas,m)), des=meses.map(m=>S(state.despesas,m));
  if(chMes) chMes.destroy();
  chMes=new Chart(cv2,{data:{labels:meses.map(m=>monthLabel(m).slice(0,3)+'/'+m.slice(2,4)),datasets:[
    {type:'bar',label:'Renda',data:rec,backgroundColor:'#2fe0a8'},{type:'bar',label:'Gastos',data:des,backgroundColor:'#ff6b81'},
    {type:'line',label:'Saldo do mês',data:rec.map((v,i)=>v-des[i]),borderColor:'#5b9dff',backgroundColor:'#5b9dff',tension:.3}]},
    options:{maintainAspectRatio:false,plugins:{tooltip:{callbacks:{label:c=>' '+c.dataset.label+': '+fmt(c.parsed.y)}}},scales:{y:{ticks:{callback:v=>fmt(v)}}}}});
}
function detalharCategoria(k,rg){
  const el=document.getElementById('chartDetalhe'), c=byId(state.categorias,k);
  const ds=despesasPeriodo(rg).filter(d=>(d.categoriaId||'_')===k), subs=new Map();
  ds.forEach(d=>{const n=d.subcategoria||'Sem subcategoria'; subs.set(n,(subs.get(n)||0)+Number(d.valor||0));});
  const row=(a,b)=>`<div class="row-between" style="padding:3px 0;font-size:12.5px;"><span>${esc(a)}</span><span class="mono">${fmt(b)}</span></div>`;
  el.innerHTML=`<div class="receita-group-head"><span>${c?esc(c.icone+' '+c.nome):'Sem categoria'}</span><span>${fmt(ds.reduce((s,d)=>s+Number(d.valor||0),0))}</span></div>`
    +[...subs.entries()].sort((a,b)=>b[1]-a[1]).map(([n,v])=>row(n,v)).join('')
    +'<div class="receita-group-head" style="margin-top:8px;"><span>Maiores lançamentos</span><span></span></div>'
    +ds.slice().sort((a,b)=>b.valor-a.valor).slice(0,5).map(d=>row(d.descricao+' • '+monthLabel(d.mes),d.valor)).join('');
}

/* ---------- Transferências e metas ---------- */
function renderTransfMetas(){
  const t=document.getElementById('transfBody'), m=document.getElementById('metasBody'); if(!t||!m) return;
  const nome=id=>esc((byId(state.contas,id)||{}).nome||'?');
  t.innerHTML=state.transferencias.slice().sort((a,b)=>(b.data||'').localeCompare(a.data||'')).slice(0,10).map(x=>
    `<div class="row-between" style="padding:6px 0;font-size:12.5px;"><span>${esc(x.data||'')} • ${nome(x.origemId)} → ${nome(x.destinoId)} ${esc(x.descricao||'')}</span><span class="mono">${fmt(x.valor)} <button class="btn btn-icon" data-del-transf="${x.id}" style="color:var(--rose)">${svgIcon('trash')}</button></span></div>`).join('')||'<div class="empty-msg">Nenhuma transferência.</div>';
  t.querySelectorAll('[data-del-transf]').forEach(b=>b.addEventListener('click',async()=>{ if(confirm('Excluir transferência?')) await deleteDoc(dref('transferencias',b.dataset.delTransf)); }));
  m.innerHTML=state.metas.map(x=>{
    const alvo=Number(x.alvo||0), g=Number(x.guardado||0), pct=alvo?Math.min(g/alvo*100,100):0;
    const rest=x.prazo?Math.max(1,monthOrder(x.prazo)-monthOrder(todayKey())+1):0, mensal=rest?Math.max(0,alvo-g)/rest:0;
    return `<div class="cfg-item"><div class="cfg-item-head"><div class="name">${esc(x.nome)}</div><button class="btn btn-ghost btn-sm" data-aporte-meta="${x.id}">+ Aporte</button><button class="btn btn-icon" data-edit-meta="${x.id}">${svgIcon('edit')}</button><button class="btn btn-icon" data-del-meta="${x.id}" style="color:var(--rose)">${svgIcon('trash')}</button></div>
      <div class="limit-bar-track"><div class="limit-bar-fill" style="width:${pct}%"></div></div>
      <div class="limit-row"><span>${fmt(g)} de ${fmt(alvo)} (${pct.toFixed(0)}%)</span><span>${x.prazo?'até '+monthLabel(x.prazo)+' • guardar '+fmt(mensal)+'/mês':''}</span></div></div>`;
  }).join('')||'<div class="empty-msg">Nenhuma meta cadastrada.</div>';
  m.querySelectorAll('[data-aporte-meta]').forEach(b=>b.addEventListener('click',async()=>{
    const x=byId(state.metas,b.dataset.aporteMeta), v=Number(String(prompt('Valor do aporte (R$):')||'').replace(',','.'));
    if(v>0) await updateDoc(dref('metas',x.id),{guardado:round2(Number(x.guardado||0)+v)});
  }));
  m.querySelectorAll('[data-edit-meta]').forEach(b=>b.addEventListener('click',()=>openMetaModal(b.dataset.editMeta)));
  m.querySelectorAll('[data-del-meta]').forEach(b=>b.addEventListener('click',async()=>{ if(confirm('Excluir esta meta?')) await deleteDoc(dref('metas',b.dataset.delMeta)); }));
}
function openTransfModal(){
  openModal(`<div class="modal-head"><h3>Transferir entre contas</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="form-grid"><div class="field"><label>De</label><select id="fOri">${optionsHtml(state.contas,null)}</select></div>
    <div class="field"><label>Para</label><select id="fDes">${optionsHtml(state.contas,state.contas[1]?state.contas[1].id:null)}</select></div>
    <div class="field"><label>Valor (R$)</label><input id="fValor" type="number" step="0.01"></div>
    <div class="field"><label>Data</label><input id="fData" type="date" value="${hojeISO()}"></div>
    <div class="field full"><label>Descrição (opcional)</label><input id="fDesc" placeholder="Ex: Reserva de emergência"></div></div>
    <div class="modal-actions"><button class="btn btn-ghost" id="mCancel">Cancelar</button><button class="btn btn-primary" id="mSave">Transferir</button></div>`);
  document.getElementById('mClose').addEventListener('click',closeModal); document.getElementById('mCancel').addEventListener('click',closeModal);
  document.getElementById('mSave').addEventListener('click',async()=>{
    const p={origemId:document.getElementById('fOri').value,destinoId:document.getElementById('fDes').value,valor:Number(document.getElementById('fValor').value)||0,data:document.getElementById('fData').value,descricao:document.getElementById('fDesc').value.trim()};
    if(!p.valor||p.origemId===p.destinoId){ toast('Informe um valor e duas contas diferentes.'); return; }
    await addDoc(col('transferencias'),p); closeModal(); toast('Transferência registrada.');
  });
}
function openMetaModal(id){
  const m=id?byId(state.metas,id):null;
  openModal(`<div class="modal-head"><h3>${m?'Editar meta':'Nova meta'}</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="form-grid"><div class="field full"><label>Nome</label><input id="fNome" value="${m?esc(m.nome):''}" placeholder="Ex: Reserva de emergência"></div>
    <div class="field"><label>Valor alvo (R$)</label><input id="fAlvo" type="number" step="0.01" value="${m?m.alvo:''}"></div>
    <div class="field"><label>Já guardado (R$)</label><input id="fGuard" type="number" step="0.01" value="${m?(m.guardado||0):0}"></div>
    <div class="field full"><label>Prazo (opcional)</label><input id="fPrazo" type="month" value="${m?(m.prazo||''):''}"></div></div>
    <div class="modal-actions"><button class="btn btn-ghost" id="mCancel">Cancelar</button><button class="btn btn-primary" id="mSave">Salvar</button></div>`);
  document.getElementById('mClose').addEventListener('click',closeModal); document.getElementById('mCancel').addEventListener('click',closeModal);
  document.getElementById('mSave').addEventListener('click',async()=>{
    const p={nome:document.getElementById('fNome').value.trim(),alvo:Number(document.getElementById('fAlvo').value)||0,guardado:Number(document.getElementById('fGuard').value)||0,prazo:document.getElementById('fPrazo').value||null};
    if(!p.nome||!p.alvo){ toast('Informe nome e valor alvo.'); return; }
    if(m) await updateDoc(dref('metas',id),p); else await addDoc(col('metas'),p);
    closeModal(); toast('Meta salva.');
  });
}
document.getElementById('btnTransf').addEventListener('click',openTransfModal);
document.getElementById('btnNovaMeta').addEventListener('click',()=>openMetaModal(null));
if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});


/* ---------- Dívidas, empréstimos e valores a receber de pessoas ---------- */
/* Coleção "dividas": {lado:'devo'|'receber', nome, pessoa, valorTotal, parcelas, valorParcela, primeiroMes, diaVencimento,
   contaId, categoriaId, juros, obs}. Com parcelas, cada parcela vira uma despesa (devo) ou receita (receber) com dividaId,
   e entra sozinha no saldo, nos vencimentos e na projeção. Sem parcelas, vale o valorTotal (pagamentos o reduzem). */
function infoDivida(v){
  const arr=v.lado==='receber'?state.receitas:state.despesas, feito=x=>v.lado==='receber'?receitaRecebida(x):!!x.pago;
  const its=arr.filter(x=>x.dividaId===v.id).sort((a,b)=>monthOrder(a.mes)-monthOrder(b.mes));
  if(Number(v.parcelas)>0){
    const ab=its.filter(x=>!feito(x));
    return {restante:ab.reduce((s,x)=>s+Number(x.valor||0),0), pagas:its.length-ab.length, total:its.length, fim:ab.length?ab[ab.length-1].mes:null, proxima:ab[0]||null};
  }
  return {restante:Number(v.valorTotal||0), pagas:0, total:0, fim:null, proxima:null};
}
function renderDividas(){
  ['devo','receber'].forEach(lado=>{
    const el=document.getElementById(lado==='devo'?'dividasBody':'receberBody'); if(!el) return;
    const lista=state.dividas.filter(v=>v.lado===lado).map(v=>({v,i:infoDivida(v)})).sort((a,b)=>b.i.restante-a.i.restante);
    const tot=lista.reduce((s,x)=>s+x.i.restante,0);
    el.innerHTML=(lista.length?`<div class="receita-group-head"><span>${lado==='devo'?'Total que você deve':'Total que te devem'}</span><span class="mono">${fmt(tot)}</span></div>`:'')+lista.map(({v,i})=>{
      const quem=v.pessoa?` • ${esc(v.pessoa)}`:'', quitada=i.restante<=0.005;
      const det=Number(v.parcelas)>0
        ?`${i.pagas}/${i.total} ${lado==='devo'?'pagas':'recebidas'} • ${fmt(v.valorParcela)}/mês${i.fim?' • até '+monthLabel(i.fim):''}`
        :'Sem parcelas'+(v.juros?` • juros ${String(v.juros).replace('.',',')}% a.m.`:'');
      const pct=Number(v.parcelas)>0&&i.total?i.pagas/i.total*100:0;
      return `<div class="cfg-item"><div class="cfg-item-head"><div class="name">${esc(v.nome)}<span style="color:var(--text-muted);font-weight:400">${quem}</span></div>
        ${!(Number(v.parcelas)>0)&&!quitada?`<button class="btn btn-ghost btn-sm" data-pagar-divida="${v.id}">${lado==='devo'?'Registrar pagamento':'Registrar recebimento'}</button>`:''}
        <button class="btn btn-icon" data-edit-divida="${v.id}">${svgIcon('edit')}</button><button class="btn btn-icon" data-del-divida="${v.id}" style="color:var(--rose)">${svgIcon('trash')}</button></div>
        ${Number(v.parcelas)>0?`<div class="limit-bar-track"><div class="limit-bar-fill" style="width:${pct}%"></div></div>`:''}
        <div class="limit-row"><span>${det}</span><span class="mono" style="color:${quitada?'var(--emerald)':(lado==='devo'?'var(--violet)':'var(--emerald)')}">${quitada?'✓ quitada':'resta '+fmt(i.restante)}</span></div>
        ${v.obs?`<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px">${esc(v.obs)}</div>`:''}</div>`;
    }).join('')||`<div class="empty-msg">${lado==='devo'?'Nenhuma dívida ou empréstimo cadastrado. Faturas e parcelados no cartão já são contados sozinhos.':'Ninguém te devendo por aqui.'}</div>`;
    el.querySelectorAll('[data-edit-divida]').forEach(b=>b.addEventListener('click',()=>openDividaModal(b.dataset.editDivida)));
    el.querySelectorAll('[data-del-divida]').forEach(b=>b.addEventListener('click',()=>excluirDivida(b.dataset.delDivida)));
    el.querySelectorAll('[data-pagar-divida]').forEach(b=>b.addEventListener('click',()=>pagarDivida(b.dataset.pagarDivida)));
  });
}
async function excluirDivida(id){
  const v=byId(state.dividas,id); if(!v) return;
  const nomeCol=v.lado==='receber'?'receitas':'despesas', arr=v.lado==='receber'?state.receitas:state.despesas;
  const abertas=arr.filter(x=>x.dividaId===id&&!(v.lado==='receber'?receitaRecebida(x):x.pago));
  if(!confirm(`Excluir "${v.nome}"?`+(abertas.length?`\n\nAs ${abertas.length} parcela(s) em aberto também serão excluídas. As já ${v.lado==='receber'?'recebidas':'pagas'} continuam no histórico.`:''))) return;
  const b=writeBatch(db); abertas.forEach(x=>b.delete(dref(nomeCol,x.id))); b.delete(dref('dividas',id)); await b.commit();
  toast('Excluído.');
}
async function pagarDivida(id){
  const v=byId(state.dividas,id); if(!v) return;
  const resta=Number(v.valorTotal||0), val=Number(String(prompt(`Valor ${v.lado==='devo'?'pago':'recebido'} (R$). Resta ${fmt(resta)}:`)||'').replace(/\./g,'').replace(',','.'));
  if(!(val>0)) return;
  const conta=v.contaId||(state.contas[0]||{}).id, mes=todayKey(), b=writeBatch(db);
  if(v.lado==='devo') b.set(doc(col('despesas')),{descricao:'Pagamento: '+v.nome,valor:round2(val),mes,contaId:conta||null,pago:true,categoriaId:v.categoriaId||null,dividaPagamentoId:id});
  else b.set(doc(col('receitas')),{descricao:'Recebido: '+v.nome,valor:round2(val),mes,contaId:conta||null,recebido:true,dividaPagamentoId:id});
  b.update(dref('dividas',id),{valorTotal:round2(Math.max(0,resta-val))});
  await b.commit(); toast('Registrado.');
}
function openDividaModal(id,ladoNovo){
  const v=id?byId(state.dividas,id):null, lado=v?v.lado:(ladoNovo||'devo'), comParc=v?Number(v.parcelas)>0:false;
  const titulo=v?(lado==='devo'?'Editar dívida':'Editar valor a receber'):(lado==='devo'?'Nova dívida ou empréstimo':'Novo valor a receber');
  openModal(`<div class="modal-head"><h3>${titulo}</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="form-grid">
      <div class="field full"><label>Descrição</label><input id="dvNome" value="${v?esc(v.nome):''}" placeholder="${lado==='devo'?'Ex: Empréstimo consignado, financiamento do carro':'Ex: Empréstimo para o João'}"></div>
      <div class="field"><label>${lado==='devo'?'Credor (banco ou pessoa)':'Quem te deve'}</label><input id="dvPessoa" value="${v?esc(v.pessoa||''):''}"></div>
      <div class="field"><label>Conta ${lado==='devo'?'que paga':'que recebe'}</label><select id="dvConta">${optionsHtml(state.contas,v?v.contaId:null)}</select></div>
      ${lado==='devo'?`<div class="field"><label>Categoria (opcional)</label><select id="dvCat"><option value="">—</option>${optionsHtml(state.categorias,v?v.categoriaId:null)}</select></div>
      <div class="field"><label>Juros (% ao mês, opcional)</label><input id="dvJuros" type="number" step="0.01" value="${v&&v.juros?v.juros:''}"></div>`:''}
      ${v?(comParc?`<div class="field full"><div class="dash-hint">Parcelado em ${v.parcelas}x de ${fmt(v.valorParcela)}. Para mudar valor ou data de uma parcela, edite-a na lista de ${lado==='devo'?'despesas':'receitas'}.</div></div>`
          :`<div class="field full"><label>Valor que ainda falta (R$)</label><input id="dvTotal" type="number" step="0.01" value="${v.valorTotal||0}"></div>`)
      :`<div class="field full"><label>Como é pago</label><select id="dvModo"><option value="parc">Em parcelas mensais</option><option value="livre">Sem parcelas fixas (só o saldo)</option></select></div>
      <div class="field dv-parc"><label>Parcelas que faltam</label><input id="dvParcelas" type="number" min="1" max="480" value="12"></div>
      <div class="field dv-parc"><label>Valor da parcela (R$)</label><input id="dvValorParc" type="number" step="0.01"></div>
      <div class="field dv-parc"><label>Primeira parcela que falta</label><input id="dvMes" type="month" value="${todayKey()}"></div>
      <div class="field dv-parc"><label>Dia do vencimento</label><input id="dvDia" type="number" min="1" max="31" placeholder="Ex: 10"></div>
      <div class="field dv-livre" style="display:none"><label>Valor que ainda falta (R$)</label><input id="dvTotalNovo" type="number" step="0.01"></div>`}
      <div class="field full"><label>Observação (opcional)</label><input id="dvObs" value="${v?esc(v.obs||''):''}"></div>
    </div>
    <div class="modal-actions"><button class="btn btn-ghost" id="mCancel">Cancelar</button><button class="btn btn-primary" id="mSave">Salvar</button></div>`);
  const $=i=>document.getElementById(i);
  $('mClose').addEventListener('click',closeModal); $('mCancel').addEventListener('click',closeModal);
  if(!v) $('dvModo').addEventListener('change',e=>{ const p=e.target.value==='parc'; modalBox.querySelectorAll('.dv-parc').forEach(n=>n.style.display=p?'':'none'); modalBox.querySelectorAll('.dv-livre').forEach(n=>n.style.display=p?'none':''); });
  $('mSave').addEventListener('click',async()=>{
    const base={lado, nome:$('dvNome').value.trim(), pessoa:$('dvPessoa').value.trim(), contaId:$('dvConta').value||null, obs:$('dvObs').value.trim()};
    if(lado==='devo'){ base.categoriaId=$('dvCat').value||null; base.juros=Number($('dvJuros').value)||0; }
    if(!base.nome){ toast('Informe a descrição.'); return; }
    if(v){
      if(!comParc) base.valorTotal=round2(Math.max(0,Number($('dvTotal').value)||0));
      await updateDoc(dref('dividas',id),base);
      if(comParc){ // mantém descrição e conta das parcelas em aberto alinhadas
        const nomeCol=lado==='receber'?'receitas':'despesas', arr=lado==='receber'?state.receitas:state.despesas, b=writeBatch(db);
        arr.filter(x=>x.dividaId===id&&!(lado==='receber'?receitaRecebida(x):x.pago)).forEach(x=>b.update(dref(nomeCol,x.id),{descricao:`${base.nome} (${x.parcelaAtual}/${x.parcelaTotal})`,contaId:base.contaId}));
        await b.commit();
      }
      closeModal(); toast('Salvo.'); return;
    }
    if($('dvModo').value==='livre'){
      const t=Number($('dvTotalNovo').value)||0; if(!(t>0)){ toast('Informe o valor que falta.'); return; }
      await addDoc(col('dividas'),{...base,parcelas:0,valorTotal:round2(t),criadoEm:Date.now()}); closeModal(); toast('Cadastrado.'); return;
    }
    const n=Math.round(Number($('dvParcelas').value)||0), vp=round2(Number($('dvValorParc').value)||0), m0=$('dvMes').value||todayKey(), dia=Number($('dvDia').value)||null;
    if(!(n>0)||!(vp>0)){ toast('Informe as parcelas e o valor da parcela.'); return; }
    const ref=doc(col('dividas')); let b=writeBatch(db), k=0;
    b.set(ref,{...base,parcelas:n,valorParcela:vp,primeiroMes:m0,diaVencimento:dia,valorTotal:round2(n*vp),criadoEm:Date.now()});
    for(let i=0;i<n;i++){
      const m=addMonths(m0,i), desc=`${base.nome} (${i+1}/${n})`;
      if(lado==='devo') b.set(doc(col('despesas')),{descricao:desc,valor:vp,mes:m,contaId:base.contaId,categoriaId:base.categoriaId,pago:false,vencimento:dia,dividaId:ref.id,parcelaAtual:i+1,parcelaTotal:n});
      else b.set(doc(col('receitas')),{descricao:desc,valor:vp,mes:m,contaId:base.contaId,recebido:false,dividaId:ref.id,parcelaAtual:i+1,parcelaTotal:n});
      if(++k>=400){ await b.commit(); b=writeBatch(db); k=0; }
    }
    await b.commit(); closeModal(); toast(`Cadastrado com ${n} parcelas.`);
  });
}
document.getElementById('btnNovaDivida').addEventListener('click',()=>openDividaModal(null,'devo'));
document.getElementById('btnNovoReceber').addEventListener('click',()=>openDividaModal(null,'receber'));

/* ---------- Caixa "A conferir": lançamentos que chegam prontos para confirmar ---------- */
/* Coleção "entrada": {origem, texto, tipo:'despesa'|'receita', valor, data:'YYYY-MM-DD', descricao, pagarCom:'conta:id'|'cartao:id'|'',
   categoriaId, criadoEm}. Hoje entra por "colar texto"; nas próximas etapas, também por notificação, e-mail e extrato.
   Ao confirmar, o app procura um lançamento PREVISTO parecido (mesmo valor, mês próximo, descrição parecida) e só marca
   como pago/recebido; se não achar, cria o lançamento. Regras por banco/app ficam em meta/geral.entradaRegras. */
const RX_RECEITA=/(recebe(u|mos)|recebid[oa]|pix recebido|transfer[eê]ncia recebida|dep[oó]sito|cr[eé]dito (em conta|de sal)|sal[aá]rio|cashback|estorno|reembolso|rendimento)/i;
function parseValorBR(t){
  const m=String(t).match(/R\$\s*(-?[\d.]+,\d{2})/i)||String(t).match(/(?:^|[^\d,.])(\d{1,3}(?:\.\d{3})*,\d{2})(?![\d])/);
  return m?Number(m[1].replace(/\./g,'').replace(',','.')):0;
}
function parseDataBR(t){
  const m=String(t).match(/\b(\d{2})\/(\d{2})(?:\/(\d{2,4}))?\b/); if(!m) return hojeISO();
  const hoje=new Date(), a=m[3]?(m[3].length===2?'20'+m[3]:m[3]):String(hoje.getFullYear()), iso=`${a}-${m[2]}-${m[1]}`;
  return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(iso)?iso:hojeISO();
}
function parseDescricao(t){
  const s=String(t).replace(/\s+/g,' ').replace(/R\$\s*-?[\d.,]+/g,' ');
  const IGN=/^(PIX|TED|DOC|CPF|CNPJ|BRL|APROVADA|APROVADO|COMPRA|VALOR|CARTAO|CARTÃO|FINAL|DEBITO|DÉBITO|CREDITO|CRÉDITO|ITAU|ITAÚ|NUBANK|CAIXA|BRADESCO)$/;
  // 1) nome em MAIÚSCULAS (como os bancos costumam mostrar o estabelecimento)
  const runs=(s.match(/\b[A-ZÀ-Ý0-9*&'.-]{2,}(?:\s+[A-ZÀ-Ý0-9*&'.-]{2,})*/g)||[]).map(x=>x.split(' ').filter(w=>!IGN.test(w)&&!/^\d+([\/.:-]\d+)*$/.test(w)).join(' ').trim()).filter(x=>/[A-ZÀ-Ý]{2}/.test(x));
  if(runs.length) return runs.sort((a,b)=>b.length-a.length)[0].slice(0,40);
  // 2) o que vem depois de "em/no/na/para/de"
  const ruim=/^(d[eé]bito|cr[eé]dito|valor|r\$|seu|sua|conta|cart[aã]o|um|uma|hoje|\d)/i;
  const ms=[...s.matchAll(/\b(?:em|no|na|para|de)\s+([A-Za-zÀ-ú0-9*][^,.;:!\n]{1,40}?)(?=\s+(?:no valor|em \d|dia|às|com|foi)\b|[,.;!\n]|\s*$)/gi)].map(m=>m[1].trim()).filter(x=>!ruim.test(x));
  if(ms.length) return ms[ms.length-1].slice(0,40);
  return '';
}
const regrasEntrada=()=>Array.isArray(state.config?.entradaRegras)?state.config.entradaRegras:[];
function regraPara(texto){
  const t=normalizar(texto);
  return regrasEntrada().find(r=>String(r.contem||'').split(',').map(x=>normalizar(x.trim())).filter(Boolean).some(x=>t.includes(x)))||null;
}
function interpretarEntrada(texto,origem){
  const r=regraPara(texto), tipo=r&&r.tipo&&r.tipo!=='auto'?r.tipo:(RX_RECEITA.test(texto)?'receita':'despesa');
  return {origem:origem||'texto', texto:String(texto).slice(0,600), tipo, valor:parseValorBR(texto), data:parseDataBR(texto),
    descricao:parseDescricao(texto)||(r&&r.nome)||(tipo==='receita'?'Recebimento':'Gasto'), pagarCom:r?(r.pagarCom||''):'', categoriaId:r?(r.categoriaId||null):null, regra:r?r.nome||'':'' , criadoEm:Date.now()};
}
const tokens=t=>new Set(normalizar(String(t).replace(/\s*\(\d+\/\d+\)$/,'')).split(/[^a-z0-9]+/).filter(w=>w.length>2));
function similaridade(a,b){ const A=tokens(a), B=tokens(b); if(!A.size||!B.size) return 0; let i=0; A.forEach(x=>{ if(B.has(x)) i++; }); return i/Math.min(A.size,B.size); }
/* procura um lançamento previsto que provavelmente é este */
function encontrarPrevisto(e){
  if(!(e.valor>0)) return null;
  const mes=String(e.data||hojeISO()).slice(0,7), mo=monthOrder(mes);
  const pool=e.tipo==='receita'?state.receitas.filter(r=>!receitaRecebida(r)||r.recebido===false):state.despesas.filter(d=>!d.pago&&!d.cartaoId);
  let melhor=null;
  pool.forEach(x=>{
    if(Math.abs(monthOrder(x.mes)-mo)>1) return;
    const v=Number(x.valor||0), dif=Math.abs(v-e.valor)/Math.max(v,e.valor), sim=similaridade(x.descricao,e.descricao);
    if(!(dif<=0.03||(sim>=0.5&&dif<=0.25))) return;
    const score=sim*2+(1-dif)*1.5+(x.mes===mes?0.5:0);
    if(!melhor||score>melhor.score) melhor={x,score,sim,dif};
  });
  return melhor;
}
function renderEntradaAviso(){
  const n=state.entrada.length, el=document.getElementById('entradaAviso');
  if(el) el.innerHTML=n?`<button class="entrada-aviso" id="abrirEntrada"><span class="ea-n">${n}</span><span><b>${n===1?'1 lançamento':n+' lançamentos'} para conferir</b><small>Confirme em um toque</small></span><span class="ea-go">›</span></button>`:'';
  const b=document.getElementById('abrirEntrada'); if(b) b.addEventListener('click',openEntradaModal);
  const bd=document.getElementById('entradaBadge'); if(bd){ bd.textContent=n||''; bd.style.display=n?'':'none'; }
  if(modalBox&&modalBox.querySelector('#entradaLista')) desenharEntrada();
}
function pagarComOpts(sel,tipo){
  return '<option value="">—</option><optgroup label="Contas">'+state.contas.map(c=>`<option value="conta:${c.id}" ${sel==='conta:'+c.id?'selected':''}>${esc(c.nome)}</option>`).join('')+'</optgroup>'
    +(tipo==='receita'?'':'<optgroup label="Cartões">'+state.cartoes.map(c=>`<option value="cartao:${c.id}" ${sel==='cartao:'+c.id?'selected':''}>${esc(c.nome)}</option>`).join('')+'</optgroup>');
}
function desenharEntrada(){
  const box=modalBox.querySelector('#entradaLista'); if(!box) return;
  const itens=state.entrada.slice().sort((a,b)=>(b.criadoEm||0)-(a.criadoEm||0));
  box.innerHTML=itens.map(e=>{
    const m=encontrarPrevisto(e), mx=m&&m.x;
    return `<div class="en-item ${e.tipo}" data-id="${e.id}">
      <div class="en-top"><span class="tag ${e.tipo==='receita'?'':'parcela'}">${e.tipo==='receita'?'Entrada':'Saída'}</span>${e.regra?`<span class="tag">${esc(e.regra)}</span>`:''}<span class="en-orig">${esc(e.origem||'')}</span></div>
      ${e.texto?`<div class="en-texto">${esc(e.texto)}</div>`:''}
      <div class="en-campos">
        <div class="field"><label>Tipo</label><select class="enTipo"><option value="despesa" ${e.tipo!=='receita'?'selected':''}>Despesa</option><option value="receita" ${e.tipo==='receita'?'selected':''}>Receita</option></select></div>
        <div class="field en-desc"><label>Descrição</label><input class="enDesc" value="${esc(e.descricao||'')}"></div>
        <div class="field"><label>Valor (R$)</label><input class="enVal" type="number" step="0.01" value="${e.valor||''}"></div>
        <div class="field"><label>Data</label><input class="enData" type="date" value="${esc(e.data||hojeISO())}"></div>
        <div class="field"><label>${e.tipo==='receita'?'Recebido em':'Pago com'}</label><select class="enPag">${pagarComOpts(e.pagarCom,e.tipo)}</select></div>
        ${e.tipo==='receita'?'':`<div class="field"><label>Categoria</label><select class="enCat"><option value="">Automática</option>${optionsHtml(state.categorias,e.categoriaId)}</select></div>`}
      </div>
      ${mx?`<label class="en-match"><input type="checkbox" class="enMatch" value="${mx.id}" checked><span>Já estava previsto: <b>${esc(mx.descricao)}</b> (${monthLabel(mx.mes)}, ${fmt(mx.valor)}). Marcar como ${e.tipo==='receita'?'recebido':'pago'} em vez de lançar de novo.</span></label>`:''}
      <div class="en-acoes"><button class="btn btn-ghost btn-sm enDesc-x">Descartar</button><button class="btn btn-primary btn-sm enOk">Confirmar</button></div>
    </div>`;
  }).join('')||'<div class="empty-msg">Nada para conferir. 🎉</div>';
  box.querySelectorAll('.enTipo').forEach(s=>s.addEventListener('change',async()=>{ const id=s.closest('.en-item').dataset.id; await updateDoc(dref('entrada',id),{tipo:s.value}); }));
  box.querySelectorAll('.enOk').forEach(b=>b.addEventListener('click',async()=>{ b.disabled=true; await confirmarEntrada(b.closest('.en-item'),true); }));
  box.querySelectorAll('.enDesc-x').forEach(b=>b.addEventListener('click',async()=>{ await deleteDoc(dref('entrada',b.closest('.en-item').dataset.id)); }));
  const tudo=modalBox.querySelector('#enTudo'); if(tudo) tudo.style.display=itens.length>1?'':'none';
}
/* confirma um item da caixa: concilia com o previsto ou cria o lançamento */
async function confirmarEntrada(row,classificar){
  const id=row.dataset.id, e=byId(state.entrada,id); if(!e) return false;
  const q=c=>{ const n=row.querySelector(c); return n?n.value:''; };
  const tipo=q('.enTipo')||e.tipo, valor=round2(Number(q('.enVal'))||0), data=dataOk(q('.enData')), descricao=q('.enDesc').trim()||e.descricao, pagarCom=q('.enPag');
  if(!(valor>0)){ toast('Informe o valor.'); return false; }
  const [pt,pid]=String(pagarCom||'').split(':'), match=row.querySelector('.enMatch:checked');
  try{
    if(match){
      const nomeCol=tipo==='receita'?'receitas':'despesas', upd=tipo==='receita'?{recebido:true,valor}:{pago:true,valor};
      if(pt==='conta') upd.contaId=pid;
      if(e.chave) upd.importChave=e.chave;
      await updateDoc(dref(nomeCol,match.value),upd);
    } else if(tipo==='receita'){
      await addDoc(col('receitas'),{descricao,valor,mes:data.slice(0,7),contaId:pt==='conta'?pid:((state.contas[0]||{}).id||null),recebido:true,...(e.chave?{importChave:e.chave}:{})});
    } else {
      const l={descricao,valor,valorTipo:'total',data,parcelas:1,pagarCom,categoriaId:q('.enCat')||e.categoriaId||null,importChave:e.chave||null};
      if(classificar) await autoClassificar(l,valor);
      await salvarLancamentoIA(l);
    }
    await deleteDoc(dref('entrada',id));
    return true;
  }catch(err){ console.error(err); toast('Não foi possível confirmar: '+(err.code||err.message)); return false; }
}
function openEntradaModal(){
  openModal(`<div class="modal-head"><h3>A conferir</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="dash-hint">Lançamentos que chegaram prontos. Confira, ajuste se precisar e confirme. Se já estava previsto, o app só marca como pago.</div>
    <details class="en-colar"><summary>＋ Colar texto de notificação, SMS ou comprovante</summary>
      <textarea id="enTexto" rows="4" placeholder="Ex: Compra aprovada no valor de R$ 45,90 em PADARIA CENTRAL. Separe vários com uma linha em branco."></textarea>
      <button class="btn btn-ghost btn-sm" id="enAdd">Adicionar à lista</button></details>
    <details class="en-colar"><summary>＋ Importar extrato do banco ou fatura (OFX ou CSV)</summary>
      <div class="form-grid" style="margin-top:8px">
        <div class="field"><label>De qual conta ou cartão é</label><select id="exPag">${pagarComOpts('')}</select></div>
        <div class="field"><label>Nos valores do arquivo, positivo é</label><select id="exSinal"><option value="auto">Detectar (cartão: saída; conta: entrada)</option><option value="saida">Saída (gasto)</option><option value="entrada">Entrada (recebimento)</option></select></div>
      </div>
      <input type="file" id="exArq" accept=".ofx,.csv,.txt" hidden><button class="btn btn-ghost btn-sm" id="exBtn">Escolher arquivo</button>
      <div class="dash-hint" id="exRes" style="display:none;margin-top:8px"></div></details>
    <div id="entradaLista"></div>
    <div class="modal-actions"><button class="btn btn-ghost" id="mCancel">Fechar</button><button class="btn btn-primary" id="enTudo">Confirmar todos</button></div>`);
  modalBox.style.maxWidth='860px';
  const $=i=>document.getElementById(i);
  $('mClose').addEventListener('click',closeModal); $('mCancel').addEventListener('click',closeModal);
  $('enAdd').addEventListener('click',async()=>{
    const partes=$('enTexto').value.split(/\n\s*\n/).map(x=>x.trim()).filter(Boolean); if(!partes.length) return;
    await Promise.all(partes.map(t=>addDoc(col('entrada'),interpretarEntrada(t,'colado'))));
    $('enTexto').value=''; toast(partes.length+' adicionado'+(partes.length>1?'s':'')+'.');
  });
  $('enTudo').addEventListener('click',async ev=>{
    const b=ev.currentTarget; b.disabled=true; b.textContent='Confirmando…'; let ok=0;
    for(const row of [...modalBox.querySelectorAll('.en-item')]) if(await confirmarEntrada(row,false)) ok++;
    b.disabled=false; b.textContent='Confirmar todos'; toast(ok+' confirmado'+(ok!==1?'s':'')+'.');
  });
  $('exBtn').addEventListener('click',async()=>{
    if(!arquivoPendente) return $('exArq').click();
    const f=arquivoPendente, res=$('exRes'); arquivoPendente=null; $('exBtn').textContent='Escolher arquivo'; res.style.display='block'; res.textContent='Lendo o arquivo…';
    try{ res.innerHTML=await importarExtrato(f,$('exPag').value,$('exSinal').value); }catch(err){ res.textContent='Não consegui ler: '+(err.message||err); }
  });
  $('exArq').addEventListener('change',async ev=>{
    const f=ev.target.files[0]; ev.target.value=''; if(!f) return;
    const res=$('exRes'); res.style.display='block'; res.textContent='Lendo o arquivo…';
    try{ res.innerHTML=await importarExtrato(f,$('exPag').value,$('exSinal').value); }
    catch(err){ console.error(err); res.textContent='Não consegui ler: '+(err.message||err); }
  });
  desenharEntrada();
}
/* ---- Importar extrato OFX/CSV (leitura exata, sem IA) para a caixa "A conferir" ---- */
function lerOFX(txt){
  const tag=(b,t)=>{ const m=b.match(new RegExp('<'+t+'>([^<\\r\\n]*)','i')); return m?m[1].trim():''; };
  return (txt.match(/<STMTTRN>[\s\S]*?(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi)||[]).map(b=>{
    const d=tag(b,'DTPOSTED'), v=Number(tag(b,'TRNAMT').replace(',','.'));
    return {data:/^\d{8}/.test(d)?`${d.slice(0,4)}-${d.slice(4,6)}-${d.slice(6,8)}`:'', valor:v, descricao:(tag(b,'MEMO')||tag(b,'NAME')).replace(/\s+/g,' '), id:tag(b,'FITID')};
  }).filter(x=>x.data&&x.valor);
}
function lerCSV(txt){
  const linhas=txt.replace(/^﻿/,'').split(/\r?\n/).filter(l=>l.trim());
  if(linhas.length<2) return [];
  const sep=(linhas[0].match(/;/g)||[]).length>=(linhas[0].match(/,/g)||[]).length?';':',';
  const cel=l=>{ const out=[]; let cur='', q=false; for(const ch of l){ if(ch==='"') q=!q; else if(ch===sep&&!q){ out.push(cur); cur=''; } else cur+=ch; } out.push(cur); return out.map(x=>x.trim()); };
  let hi=0, H=[];
  for(let i=0;i<Math.min(10,linhas.length);i++){ const h=cel(linhas[i]).map(normalizar); if(h.some(x=>/^(data|date)/.test(x))&&h.some(x=>/(valor|amount|quantia)/.test(x))){ hi=i; H=h; break; } }
  if(!H.length) throw new Error('não achei as colunas de data e valor no CSV');
  const iD=H.findIndex(x=>/^(data|date)/.test(x)), iV=H.findIndex(x=>/(valor|amount|quantia)/.test(x)),
    iT=H.findIndex(x=>/(descri|histor|title|lancamento|estabelec|memo|identific)/.test(x)), iId=H.findIndex(x=>/^(id|identificador|fitid)$/.test(x));
  const num=v=>{ v=String(v||'').replace(/R\$|\s/g,''); if(/,\d{1,2}$/.test(v)) v=v.replace(/\./g,'').replace(',','.'); else v=v.replace(/,/g,''); return Number(v); };
  const dt=v=>{ v=String(v||'').trim(); let m=v.match(/^(\d{4})-(\d{2})-(\d{2})/); if(m) return `${m[1]}-${m[2]}-${m[3]}`; m=v.match(/^(\d{2})\/(\d{2})\/(\d{2,4})/); if(m) return `${m[3].length===2?'20'+m[3]:m[3]}-${m[2]}-${m[1]}`; return ''; };
  return linhas.slice(hi+1).map(l=>{ const c=cel(l); return {data:dt(c[iD]), valor:num(c[iV]), descricao:iT>=0?(c[iT]||''):'', id:iId>=0?(c[iId]||''):''}; }).filter(x=>x.data&&x.valor);
}
const IGNORAR_EXTRATO=/^(saldo|s\.?a\.?l\.?d\.?o|pagamento (de fatura|recebido|efetuado)|pgto\.? fatura|pagto fatura|resgate autom|aplica[cç][aã]o autom)/i;
async function importarExtrato(f,pagarCom,sinal){
  const txt=await f.text(), ehOFX=/<OFX>|<STMTTRN>/i.test(txt);
  const trs=ehOFX?lerOFX(txt):lerCSV(txt);
  if(!trs.length) throw new Error('nenhuma transação encontrada');
  const cartao=String(pagarCom).startsWith('cartao:'), posSaida=sinal==='saida'||(sinal==='auto'&&cartao&&!ehOFX);
  const chaves=new Set([...state.entrada,...state.despesas,...state.receitas].map(x=>x.chave||x.importChave).filter(Boolean));
  const jaLancado=(tipo,t)=>(tipo==='receita'?state.receitas.filter(r=>receitaRecebida(r)):state.despesas.filter(d=>d.pago||d.cartaoId))
    .some(x=>Math.abs(Number(x.valor||0)-Math.abs(t.valor))<0.01&&Math.abs(monthOrder(x.mes)-monthOrder(t.data.slice(0,7)))<=(x.cartaoId?1:0)&&similaridade(x.descricao,t.descricao)>=0.5);
  let novos=0, dup=0, ign=0, b=writeBatch(db), n=0;
  for(const t of trs){
    if(IGNORAR_EXTRATO.test(t.descricao.trim())){ ign++; continue; }
    const saida=posSaida?t.valor>0:t.valor<0, tipo=saida?'despesa':'receita';
    const chave='x:'+(t.id?pagarCom+'|'+t.id:[pagarCom,t.data,t.valor.toFixed(2),normalizar(t.descricao).replace(/\s+/g,' ')].join('|'));
    if(chaves.has(chave)||jaLancado(tipo,t)){ dup++; continue; }
    chaves.add(chave);
    const r=regraPara(t.descricao);
    b.set(doc(col('entrada')),{origem:'extrato',texto:`${t.descricao} • ${t.valor.toFixed(2).replace('.',',')}`,tipo,valor:round2(Math.abs(t.valor)),data:t.data,
      descricao:t.descricao.slice(0,60)||(saida?'Gasto':'Recebimento'),pagarCom:pagarCom||(r&&r.pagarCom)||'',categoriaId:r?(r.categoriaId||null):null,regra:r?r.nome||'':'',chave,criadoEm:Date.now()});
    novos++; if(++n>=400){ await b.commit(); b=writeBatch(db); n=0; }
  }
  if(n) await b.commit();
  return `<b>${novos}</b> lançamento${novos!==1?'s':''} novo${novos!==1?'s':''} na lista abaixo • ${dup} já existia${dup!==1?'m':''}${ign?` • ${ign} ignorado${ign!==1?'s':''} (saldo, pagamento de fatura)`:''}.`;
}

/* ---- Notificações do celular: fila no Worker "cofre-entrada" (pasta worker/) → caixa "A conferir" ---- */
const cfgAuto=()=>({url:'',token:'',...(state.config?.entradaAuto||{})});
const urlAuto=(rota)=>{ const c=cfgAuto(); return c.url&&c.token?c.url.replace(/\/+$/,'')+rota+'?t='+encodeURIComponent(c.token):''; };
let buscandoFila=false, ultimaBusca=0;
async function buscarFilaNotificacoes(forcar){
  const u=urlAuto('/fila'); if(!u||!uid||buscandoFila) return null;
  if(!forcar&&Date.now()-ultimaBusca<60000) return null;
  buscandoFila=true; ultimaBusca=Date.now();
  try{
    const r=await fetch(u,{cache:'no-store'}); if(!r.ok) throw new Error('HTTP '+r.status);
    const itens=(await r.json()).itens||[]; if(!itens.length) return {novos:0,ignorados:0};
    const chaves=new Set([...state.entrada,...state.despesas,...state.receitas].map(x=>x.chave||x.importChave).filter(Boolean));
    let novos=0, ign=0; const b=writeBatch(db);
    for(const it of itens){
      const chave='n:'+it.id, texto=[it.app,it.title,it.text].filter(Boolean).join(' — ');
      if(chaves.has(chave)) continue;
      const e=interpretarEntrada(texto,'notificação'+(it.app?' '+it.app:''));
      if(!(e.valor>0)){ ign++; continue; } // sem valor = aviso/propaganda do banco
      if(it.recebidoEm) e.data=String(it.recebidoEm).slice(0,10)===hojeISO()?e.data:(/\d{2}\/\d{2}/.test(texto)?e.data:String(it.recebidoEm).slice(0,10));
      b.set(doc(col('entrada')),{...e,chave}); novos++;
    }
    if(novos) await b.commit();
    await fetch(urlAuto('/ok'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:itens.map(x=>x.id)})});
    if(novos) toast(`📥 ${novos} lançamento${novos>1?'s':''} novo${novos>1?'s':''} para conferir.`);
    return {novos,ignorados:ign};
  }catch(err){ console.warn('fila de notificações',err); if(forcar) toast('Não consegui falar com o Worker: '+(err.message||err)); return null; }
  finally{ buscandoFila=false; }
}
setInterval(()=>{ if(document.visibilityState==='visible') buscarFilaNotificacoes(); },120000);
document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='visible') buscarFilaNotificacoes(); });
function novoToken(){ const a=new Uint8Array(24); crypto.getRandomValues(a); return [...a].map(x=>x.toString(16).padStart(2,'0')).join(''); }
function renderConfigAuto(){
  const el=document.getElementById('cfgAutoBody'); if(!el) return;
  const c=cfgAuto(), link=urlAuto('/in');
  el.innerHTML=`<div class="form-grid">
      <div class="field full"><label>Endereço do seu Worker de entrada</label><input id="auUrl" value="${esc(c.url)}" placeholder="https://cofre-entrada.SEU-USUARIO.workers.dev"></div>
    </div>
    <div class="row-between" style="margin-top:10px;justify-content:flex-start;gap:8px">
      <button class="btn btn-primary btn-sm" id="auSalvar">Salvar</button>
      <button class="btn btn-ghost btn-sm" id="auToken">${c.token?'Trocar código secreto':'Gerar código secreto'}</button>
      ${link?'<button class="btn btn-ghost btn-sm" id="auTeste">Enviar teste</button><button class="btn btn-ghost btn-sm" id="auBuscar">Buscar agora</button>':''}
    </div>
    ${link?`<div class="field full" style="margin-top:12px"><label>Endereço para o MacroDroid (Requisição HTTP, método POST). Não compartilhe.</label>
      <div class="au-link"><code id="auLink">${esc(link)}</code><button class="btn btn-ghost btn-sm" id="auCopiar">Copiar</button></div></div>`:''}
    <div class="dash-hint" style="margin-top:10px">Passo a passo (publicar o Worker e configurar o MacroDroid no Android) no README do projeto, seção "Notificações do banco".</div>`;
  const $=i=>document.getElementById(i);
  const salvar=async extra=>{ await setDoc(dref('meta','geral'),{entradaAuto:{...cfgAuto(),url:$('auUrl').value.trim(),...extra}},{merge:true}); };
  $('auSalvar').addEventListener('click',async()=>{ await salvar({}); toast('Salvo.'); });
  $('auToken').addEventListener('click',async()=>{
    if(cfgAuto().token&&!confirm('Gerar um código novo? O endereço antigo para de funcionar e você precisa trocar no MacroDroid.')) return;
    await salvar({token:novoToken()}); toast('Código gerado. Copie o endereço para o MacroDroid.');
  });
  if($('auCopiar')) $('auCopiar').addEventListener('click',()=>{ navigator.clipboard.writeText(link).then(()=>toast('Copiado.'),()=>toast('Selecione e copie o endereço.')); });
  if($('auTeste')) $('auTeste').addEventListener('click',async()=>{
    try{ const r=await fetch(link,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({app:'Teste',title:'Cofre',text:'Compra aprovada de R$ 1,23 em TESTE DO COFRE'})}); if(!r.ok) throw new Error('HTTP '+r.status);
      toast('Teste enviado. Buscando…'); setTimeout(async()=>{ const x=await buscarFilaNotificacoes(true); if(x) toast(x.novos?'Funcionou! Veja em A conferir.':'O Worker recebeu; a fila pode levar até 1 minuto para aparecer. Toque em "Buscar agora".'); },1500);
    }catch(err){ toast('Falhou: '+(err.message||err)+'. Confira o endereço do Worker.'); }
  });
  if($('auBuscar')) $('auBuscar').addEventListener('click',async()=>{ const x=await buscarFilaNotificacoes(true); if(x) toast(x.novos?`${x.novos} novo(s).`:'Nada novo na fila.'); });
}
/* Config → Entrada automática: regras por banco/app (personalizáveis por cada pessoa) */
function renderConfigEntrada(){
  const el=document.getElementById('cfgEntradaBody'); if(!el) return;
  const rs=regrasEntrada(), pag=v=>{ const [t,id]=String(v||'').split(':'), x=byId(t==='cartao'?state.cartoes:state.contas,id); return x?x.nome:'—'; };
  el.innerHTML=rs.map((r,i)=>`<div class="cfg-item"><div class="cfg-item-head"><div class="name">${esc(r.nome||'Regra')} <span class="mono" style="color:var(--text-muted);font-weight:400;font-size:11px">contém: ${esc(r.contem||'')}</span></div>
      <button class="btn btn-icon" data-edit-regra="${i}">${svgIcon('edit')}</button><button class="btn btn-icon" data-del-regra="${i}" style="color:var(--rose)">${svgIcon('trash')}</button></div>
      <div class="limit-row"><span>${{auto:'Detectar entrada/saída',despesa:'Sempre saída',receita:'Sempre entrada'}[r.tipo||'auto']} • ${esc(pag(r.pagarCom))}${r.categoriaId?' • '+esc((byId(state.categorias,r.categoriaId)||{}).nome||''):''}</span></div></div>`).join('')
    ||'<div class="empty-msg">Nenhuma regra. Sem regra, o app ainda lê valor, data e descrição; a regra só diz de qual conta ou cartão é.</div>';
  el.querySelectorAll('[data-edit-regra]').forEach(b=>b.addEventListener('click',()=>openRegraModal(+b.dataset.editRegra)));
  el.querySelectorAll('[data-del-regra]').forEach(b=>b.addEventListener('click',async()=>{ if(!confirm('Excluir esta regra?')) return; const n=regrasEntrada().slice(); n.splice(+b.dataset.delRegra,1); await setDoc(dref('meta','geral'),{entradaRegras:n},{merge:true}); }));
}
function openRegraModal(i){
  const r=i==null?null:regrasEntrada()[i];
  openModal(`<div class="modal-head"><h3>${r?'Editar regra':'Nova regra'}</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="form-grid">
      <div class="field"><label>Nome</label><input id="rgNome" value="${r?esc(r.nome||''):''}" placeholder="Ex: Itaú, Ticket Alimentação"></div>
      <div class="field"><label>Se o texto contiver (separe por vírgula)</label><input id="rgContem" value="${r?esc(r.contem||''):''}" placeholder="Ex: Itaú, final 1234"></div>
      <div class="field"><label>Entrada ou saída</label><select id="rgTipo">${[['auto','Detectar pelo texto'],['despesa','Sempre saída'],['receita','Sempre entrada']].map(([v,l])=>`<option value="${v}" ${(r?r.tipo||'auto':'auto')===v?'selected':''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label>Conta ou cartão</label><select id="rgPag">${pagarComOpts(r?r.pagarCom:'')}</select></div>
      <div class="field"><label>Categoria padrão (opcional)</label><select id="rgCat"><option value="">Automática</option>${optionsHtml(state.categorias,r?r.categoriaId:null)}</select></div>
    </div>
    <div class="modal-actions"><button class="btn btn-ghost" id="mCancel">Cancelar</button><button class="btn btn-primary" id="mSave">Salvar</button></div>`);
  const $=x=>document.getElementById(x);
  $('mClose').addEventListener('click',closeModal); $('mCancel').addEventListener('click',closeModal);
  $('mSave').addEventListener('click',async()=>{
    const nova={nome:$('rgNome').value.trim(),contem:$('rgContem').value.trim(),tipo:$('rgTipo').value,pagarCom:$('rgPag').value,categoriaId:$('rgCat').value||null};
    if(!nova.contem){ toast('Informe o texto que identifica a notificação.'); return; }
    const n=regrasEntrada().slice(); if(r) n[i]=nova; else n.push(nova);
    await setDoc(dref('meta','geral'),{entradaRegras:n},{merge:true}); closeModal(); toast('Regra salva.');
  });
}
document.getElementById('btnNovaRegra').addEventListener('click',()=>openRegraModal(null));
document.getElementById('btnConferirTopo').addEventListener('click',openEntradaModal);

/* ---------- IA: padrões e análise do histórico ---------- */
function modaDe(arr){ const m=new Map(); arr.filter(Boolean).forEach(x=>m.set(x,(m.get(x)||0)+1)); const e=[...m.entries()].sort((a,b)=>b[1]-a[1])[0]; return e?e[0]:''; }
function renderConfigIA(){
  const g=id=>document.getElementById(id); if(!g('iaRegras')) return;
  const p=state.ia.padroes||{};
  const co=state.contas.map(c=>`<option value="conta:${c.id}">${esc(c.icone||'')} ${esc(c.nome)}</option>`).join('');
  const ko=state.cartoes.map(c=>`<option value="cartao:${c.id}">${esc(c.icone||'💳')} ${esc(c.nome)}</option>`).join('');
  g('iaPagarCom').innerHTML='<option value="">Sem padrão</option><optgroup label="Contas">'+co+'</optgroup><optgroup label="Cartões">'+ko+'</optgroup>';
  g('iaContaDeb').innerHTML='<option value="">Sem padrão</option>'+co;
  g('iaCartaoCred').innerHTML='<option value="">Sem padrão</option>'+ko;
  g('iaPagarCom').value=p.pagarCom||''; g('iaContaDeb').value=p.contaDebito||''; g('iaCartaoCred').value=p.cartaoCredito||'';
  g('iaRegras').value=state.ia.regras||'';
  g('iaStatus').textContent=state.ia.atualizadoEm?'Última atualização: '+new Date(state.ia.atualizadoEm).toLocaleString('pt-BR'):'Ainda não analisado — clique em "Analisar meus gastos".';
}
function resumoGastos(){
  const nm=(arr,id)=>(byId(arr,id)||{}).nome||'';
  const g=new Map();
  state.despesas.forEach(d=>{
    const base=(d.descricao||'').replace(/\s*\(\d+\/\d+\)$/,'').trim(), k=normalizar(base); if(!k) return;
    if(!g.has(k)) g.set(k,{base,its:[]}); g.get(k).its.push(d);
  });
  const linhas=[...g.values()].sort((a,b)=>b.its.length-a.its.length).slice(0,120).map(({base,its})=>{
    const med=its.reduce((s,d)=>s+Number(d.valor||0),0)/its.length;
    const pag=modaDe(its.map(d=>d.cartaoId?'Cartão '+nm(state.cartoes,d.cartaoId):(d.contaId?'Conta '+nm(state.contas,d.contaId):'')));
    return [base,its.length+'x','R$'+med.toFixed(2),nm(state.categorias,modaDe(its.map(d=>d.categoriaId)))+'/'+modaDe(its.map(d=>d.subcategoria)),nm(state.tipos,modaDe(its.map(d=>d.tipoId))),nm(state.classes,modaDe(its.map(d=>d.classeId))),ESS[modaDe(its.map(d=>d.essencialidade))]||'-',pag].join(' | ');
  });
  const ct=new Map(); state.despesas.forEach(d=>{const n=nm(state.categorias,d.categoriaId)||'Sem categoria'; ct.set(n,(ct.get(n)||0)+Number(d.valor||0));});
  return 'Colunas: descrição | ocorrências | valor médio | categoria/subcategoria | tipo | classe | essencialidade | pagamento mais usado\n'+linhas.join('\n')
    +'\n\nTotal por categoria: '+[...ct.entries()].sort((a,b)=>b[1]-a[1]).map(([n,v])=>n+' R$'+v.toFixed(0)).join('; ')
    +'\nContas: '+state.contas.map(c=>c.nome).join(', ')+'. Cartões: '+state.cartoes.map(c=>c.nome).join(', ')+'.';
}
document.getElementById('btnIAAnalisar').addEventListener('click',async()=>{
  const g=id=>document.getElementById(id), st=g('iaStatus'), btn=g('btnIAAnalisar');
  if(state.despesas.length<5){ toast('Lance mais despesas antes de analisar.'); return; }
  const ds=state.despesas;
  g('iaPagarCom').value=modaDe(ds.map(d=>d.cartaoId?'cartao:'+d.cartaoId:(d.contaId?'conta:'+d.contaId:'')));
  const cd=modaDe(ds.filter(d=>!d.cartaoId).map(d=>d.contaId)), cc=modaDe(ds.map(d=>d.cartaoId));
  g('iaContaDeb').value=cd?'conta:'+cd:''; g('iaCartaoCred').value=cc?'cartao:'+cc:'';
  st.textContent='Padrões de pagamento preenchidos pelo histórico. A IA está estudando seus gastos…'; btn.disabled=true;
  try{
    const r=await chamarIA([{role:'system',content:'Você analisa o histórico de despesas de uma pessoa e escreve o PERFIL DE GASTOS e as REGRAS DE PREENCHIMENTO que outro assistente usará para lançar novas despesas com o mínimo de perguntas. Responda SOMENTE JSON: {"regras":"texto em tópicos curtos, uma regra por linha"}. Inclua: (1) mapa estabelecimento/palavra→categoria, subcategoria, tipo, classe e essencialidade (agrupe nomes parecidos, ex.: todos os supermercados); (2) padrões de pagamento (qual conta ou cartão por tipo de gasto, valores típicos); (3) essencialidade por categoria; (4) gastos recorrentes e valores usuais; (5) o que assumir quando faltar informação. Use os NOMES exatos de categorias, contas e cartões. Máximo de 25 linhas.'},{role:'user',content:resumoGastos()}]);
    g('iaRegras').value=Array.isArray(r.regras)?r.regras.join('\n'):String(r.regras||'');
    st.textContent='Análise pronta — revise, edite se quiser e clique em "Salvar padrões e regras".';
  }catch(e){ st.innerHTML='A IA não respondeu ('+esc(e.message)+'). Os padrões de pagamento já foram sugeridos; você pode salvá-los ou escrever as regras manualmente.'; }
  btn.disabled=false;
});
document.getElementById('btnIASalvar').addEventListener('click',async()=>{
  const g=id=>document.getElementById(id);
  await setDoc(dref('meta','ia'),{regras:g('iaRegras').value.trim(),padroes:{pagarCom:g('iaPagarCom').value,contaDebito:g('iaContaDeb').value,cartaoCredito:g('iaCartaoCred').value},atualizadoEm:Date.now()});
  toast('Padrões e regras da IA salvos.');
});


/* ---------- Zona de perigo: apagar tudo ---------- */
async function apagarColecao(nome){
  const snap=await getDocs(col(nome)); let b=writeBatch(db), n=0;
  for(const d of snap.docs){ b.delete(d.ref); if(++n%400===0){ await b.commit(); b=writeBatch(db); } }
  if(n%400!==0) await b.commit();
}
async function executarLimpeza(manter){
  const lanc=['despesas','receitas','transferencias','metas'], cfg=['categorias','tipos','classes','formasPagamento','contas','cartoes'];
  for(const c of (manter?lanc:[...lanc,...cfg])) await apagarColecao(c);
  await deleteDoc(dref('meta','ia')).catch(()=>{});
  if(manter) await setDoc(dref('meta','geral'),{mesesRetroativos:[],seeded:true});
  else await deleteDoc(dref('meta','geral'));
}
document.getElementById('btnLimparTudo').addEventListener('click',()=>{
  openModal(`<div class="modal-head"><h3>⚠️ Apagar todos os dados?</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="pagar-com-note" style="display:block;">Isso apaga <strong>permanentemente</strong> despesas, receitas, parcelas, transferências, metas e as regras da IA. Não dá para desfazer. Você realmente deseja fazer isso?</div>
    <div class="check-row" style="margin-top:12px;align-items:flex-start;"><input type="checkbox" id="fManter" style="margin-top:3px;"><label style="margin:0;" for="fManter">Manter categorias, tipos, classes, formas de pagamento, contas e cartões (apagar só os lançamentos)</label></div>
    <div class="modal-actions"><button class="btn btn-ghost" id="mNao">Não, cancelar</button><button class="btn btn-danger-outline" id="mSim">Sim, continuar</button></div>`);
  document.getElementById('mClose').addEventListener('click',closeModal);
  document.getElementById('mNao').addEventListener('click',closeModal);
  document.getElementById('mSim').addEventListener('click',()=>{
    const manter=document.getElementById('fManter').checked, email=(auth.currentUser&&auth.currentUser.email)||'';
    openModal(`<div class="modal-head"><h3>Confirme seu e-mail</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
      <div class="pagar-com-note" style="display:block;">Para confirmar, digite o e-mail da sua conta: <strong>${esc(email)}</strong></div>
      <div class="field full" style="margin-top:12px;"><label>E-mail</label><input id="fEmailConf" type="email" autocomplete="off" placeholder="seu@email.com"></div>
      <div class="modal-actions"><button class="btn btn-ghost" id="mNao">Cancelar</button><button class="btn btn-danger-outline" id="mApagar" disabled style="opacity:.5;">Apagar tudo</button></div>`);
    const inp=document.getElementById('fEmailConf'), ok=document.getElementById('mApagar');
    document.getElementById('mClose').addEventListener('click',closeModal);
    document.getElementById('mNao').addEventListener('click',closeModal);
    inp.addEventListener('input',()=>{ const v=email&&inp.value.trim().toLowerCase()===email.toLowerCase(); ok.disabled=!v; ok.style.opacity=v?1:.5; });
    ok.addEventListener('click',async()=>{
      ok.disabled=true; ok.textContent='Apagando…';
      try{ await executarLimpeza(manter); toast('Dados apagados. Recomeçando…'); setTimeout(()=>location.reload(),900); }
      catch(e){ toast('Erro ao apagar: '+(e.code||e.message)); ok.disabled=false; ok.textContent='Apagar tudo'; }
    });
  });
});


/* ---------- Redesign: layout do dashboard, animações e análise por dimensão ---------- */
function animarNumero(el,v){
  const de=el._v||0; el._v=v; const t0=performance.now();
  requestAnimationFrame(function f(t){ const p=Math.min((t-t0)/500,1), e=1-Math.pow(1-p,3); el.textContent=fmt(de+(v-de)*e); if(p<1) requestAnimationFrame(f); });
}
function organizarDashboards(){
  const L=[['Plano — quanto posso gastar',12,-1],['Resumo do período',12,0],['Renda × Gastos',8,1],['Gastos por categoria',4,2],['Análise por dimensão',12,3],['Comprometimento',12,4],['Orçamento por categoria',6,5],['Potencial de economia',6,6],['Regra 50/30/20',6,7],['Ranking de gastos',6,8],['Progressão',12,9]];
  document.querySelectorAll('#view-dashboards > .card').forEach(c=>{
    const t=c.querySelector('.card-title').textContent;
    if(t.includes('Receitas x Despesas por mês')){ c.style.display='none'; return; }
    const m=L.find(x=>t.includes(x[0])); if(m){ c.style.gridColumn='span '+m[1]; c.style.order=m[2]; }
  });
}
let dimSel='tipo', modoSel='total', chDimBar=null, chDimPie=null;
const PAL=['#34e3b0','#6aa8ff','#c09bff','#ffcb5c','#ff7a8f','#4fd1e8','#f78fb3','#9ba0c2','#8bd450','#ff9f68'];
function chaveDim(d,dim){
  const nm=(a,id,v)=>(byId(a,id)||{}).nome||v;
  if(dim==='tipo') return nm(state.tipos,d.tipoId,'Sem tipo');
  if(dim==='classe') return nm(state.classes,d.classeId,'Sem classe');
  if(dim==='forma') return nm(state.formas,d.formaPagamentoId,'Sem forma');
  if(dim==='categoria') return nm(state.categorias,d.categoriaId,'Sem categoria');
  if(dim==='essencial') return ESS[d.essencialidade]||'Não classificado';
  return d.cartaoId?'💳 '+nm(state.cartoes,d.cartaoId,'Cartão'):nm(state.contas,d.contaId,'Sem origem');
}
function renderDim(){
  if(typeof Chart==='undefined') return;
  const cb=document.getElementById('chartDimBar'), cp=document.getElementById('chartDimPie'); if(!cb||!cp) return;
  const e=dashboardEls(), rg=periodoRange(e.periodoInicio,e.periodoFim); if(!rg) return;
  const ds=despesasPeriodo(rg), tot=new Map(), real=new Map();
  ds.forEach(d=>{ const k=chaveDim(d,dimSel), v=Number(d.valor||0); tot.set(k,(tot.get(k)||0)+v); if(d.pago) real.set(k,(real.get(k)||0)+v); });
  const keys=[...tot.entries()].sort((a,b)=>b[1]-a[1]).map(x=>x[0]);
  if(chDimBar) chDimBar.destroy(); if(chDimPie) chDimPie.destroy();
  const tip={callbacks:{label:c=>' '+c.dataset.label+': '+fmt(c.parsed.x!=null&&c.chart.options.indexAxis==='y'?c.parsed.x:c.parsed.y)}};
  if(modoSel==='total'){
    chDimBar=new Chart(cb,{type:'bar',data:{labels:keys,datasets:[
      {label:'Real (pago)',data:keys.map(k=>real.get(k)||0),backgroundColor:'#34e3b0',borderRadius:6},
      {label:'Previsto',data:keys.map(k=>tot.get(k)-(real.get(k)||0)),backgroundColor:'rgba(255,203,92,.55)',borderRadius:6}]},
      options:{indexAxis:'y',maintainAspectRatio:false,plugins:{tooltip:tip},scales:{x:{stacked:true,ticks:{callback:v=>fmt(v)}},y:{stacked:true}}}});
  } else {
    const meses=getMonthsList().filter(m=>monthOrder(m)>=rg.start&&monthOrder(m)<=rg.end), top=keys.slice(0,8);
    chDimBar=new Chart(cb,{type:'bar',data:{labels:meses.map(m=>monthLabel(m).slice(0,3)+'/'+m.slice(2,4)),datasets:top.map((k,i)=>({label:k,backgroundColor:PAL[i%PAL.length],borderRadius:4,
      data:meses.map(m=>ds.filter(d=>d.mes===m&&chaveDim(d,dimSel)===k).reduce((s,d)=>s+Number(d.valor||0),0))}))},
      options:{maintainAspectRatio:false,plugins:{tooltip:tip,legend:{position:'bottom'}},scales:{x:{stacked:true},y:{stacked:true,ticks:{callback:v=>fmt(v)}}}}});
  }
  chDimPie=new Chart(cp,{type:'doughnut',data:{labels:keys,datasets:[{data:keys.map(k=>tot.get(k)),backgroundColor:keys.map((_,i)=>PAL[i%PAL.length]),borderColor:'#171a27'}]},
    options:{maintainAspectRatio:false,cutout:'62%',plugins:{legend:{position:'bottom'},tooltip:{callbacks:{label:c=>{const t=c.dataset.data.reduce((a,b)=>a+b,0);return ' '+c.label+': '+fmt(c.parsed)+' ('+(t?c.parsed/t*100:0).toFixed(0)+'%)';}}}}}});
}
[['dimSeg',v=>dimSel=v],['modoSeg',v=>modoSel=v]].forEach(([id,set])=>{
  const box=document.getElementById(id);
  box.querySelectorAll('.seg-btn').forEach(b=>b.addEventListener('click',()=>{ box.querySelectorAll('.seg-btn').forEach(x=>x.classList.remove('active')); b.classList.add('active'); set(b.dataset.v); renderDim(); }));
});
if(window.Chart){ Chart.defaults.font.family="'Inter',sans-serif"; }
organizarDashboards();


/* ---------- Acabamento: títulos de seção e fundo interativo ---------- */
const VT={despesas:['Despesas','Planeje e acompanhe o que já está comprometido, mês a mês'],receitas:['Receitas','O que entra e em qual conta'],contas:['Contas','Saldos reais, transferências e metas'],cartoes:['Cartões','Faturas, limites e parcelamentos'],dashboards:['Dashboard','Visão completa da sua vida financeira'],config:['Configurações','Categorias, tipos, classes, IA e dados']};
Object.entries(VT).forEach(([k,[t,d]])=>document.getElementById('view-'+k).insertAdjacentHTML('afterbegin',`<div class="view-head"><h2>${t}</h2><p>${d}</p></div>`));
(function(){
  const cv=document.createElement('canvas');
  cv.style.cssText='position:fixed;inset:0;width:100%;height:100%;z-index:0;pointer-events:none';
  document.body.prepend(cv);
  const x=cv.getContext('2d'), dpr=Math.min(window.devicePixelRatio||1,2), G=34, R=170;
  const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W=0,H=0,mx=-999,my=-999,t=0;
  const blobs=[['52,227,176',.12,.08,.55,1],['192,155,255',.88,.05,.5,1.3],['106,168,255',.72,.96,.55,.9],['255,122,143',.04,.9,.4,1.15]];
  function size(){ W=innerWidth; H=innerHeight; cv.width=W*dpr; cv.height=H*dpr; x.setTransform(dpr,0,0,dpr,0,0); }
  addEventListener('resize',()=>{ size(); if(reduce) draw(); }); size();
  addEventListener('pointermove',e=>{ mx=e.clientX; my=e.clientY; },{passive:true});
  addEventListener('pointerleave',()=>{ mx=my=-999; });
  function draw(){
    t++; x.clearRect(0,0,W,H);
    blobs.forEach(([c,bx,by,br,sp],i)=>{
      const px=(bx+Math.sin(t*.0016*sp+i*2)*.1)*W, py=(by+Math.cos(t*.0013*sp+i)*.1)*H, r=br*Math.max(W,H)*.6;
      const g=x.createRadialGradient(px,py,0,px,py,r); g.addColorStop(0,`rgba(${c},.11)`); g.addColorStop(1,`rgba(${c},0)`); x.fillStyle=g; x.fillRect(0,0,W,H);
    });
    x.fillStyle='rgba(155,160,194,.13)';
    for(let gx=G/2;gx<W;gx+=G) for(let gy=G/2;gy<H;gy+=G) x.fillRect(gx-.6,gy-.6,1.2,1.2);
    if(mx>0){
      const i0=Math.floor((mx-R)/G), i1=Math.ceil((mx+R)/G), j0=Math.floor((my-R)/G), j1=Math.ceil((my+R)/G);
      for(let i=i0;i<=i1;i++) for(let j=j0;j<=j1;j++){
        const gx=i*G+G/2, gy=j*G+G/2, k=1-Math.hypot(gx-mx,gy-my)/R; if(k<=0) continue;
        x.fillStyle=`rgba(52,227,176,${.12+k*.6})`; x.beginPath(); x.arc(gx,gy,1+k*2,0,6.283); x.fill();
      }
    }
    if(!reduce) requestAnimationFrame(draw);
  }
  draw();
})();


/* ---------- Voz, arquivos (processados só em memória), lote e chat com os dados ---------- */
let recAtiva=null;
function ditar(ta,btn,fim){
  const SR=window.SpeechRecognition||window.webkitSpeechRecognition, PAD='Toque e fale seus gastos';
  const lb=btn.parentElement&&btn.parentElement.querySelector('.mic-label'), msg=t=>{ if(lb) lb.textContent=t; }, vib=n=>{ if(navigator.vibrate) navigator.vibrate(n); };
  if(!SR&&ANDROID){ // app Android: usa o ditado do próprio Android
    const base=ta.value?ta.value+' ':'';
    window.cofreVozResultado=t=>{ window.cofreVozResultado=null; btn.classList.remove('rec');
      if(t===null){ toast('Ditado indisponível neste aparelho. Use o microfone do teclado.'); msg(PAD); return; }
      if(!t){ msg('Não ouvi nada. Toque e tente de novo'); return; }
      ta.value=base+t; if(fim){ msg('Interpretando…'); fim(); } else msg(PAD); };
    btn.classList.add('rec'); msg('Ouvindo…'); ANDROID.ouvir(); return;
  }
  if(!SR){ toast('Ditado não suportado neste navegador. Use o microfone do teclado.'); msg('Ditado indisponível aqui — use o microfone do teclado'); return; }
  if(recAtiva){ recAtiva.stop(); return; }
  const r=new SR(); recAtiva=r; r.lang='pt-BR'; r.interimResults=true; const base=ta.value?ta.value+' ':''; let erro=false;
  r.onresult=e=>{ ta.value=base+[...e.results].map(x=>x[0].transcript).join(''); };
  r.onerror=e=>{ erro=true; const m={'not-allowed':'Permita o microfone nas configurações do navegador','service-not-allowed':'Permita o microfone nas configurações do navegador','no-speech':'Não ouvi nada. Toque e tente de novo','audio-capture':'Microfone não encontrado','network':'Sem conexão para reconhecer a voz'}[e.error]||'Erro no microfone'; toast(m); msg(m); };
  r.onend=()=>{ recAtiva=null; btn.classList.remove('rec'); vib(15);
    if(!erro){ if(ta.value.trim()&&fim){ msg('Interpretando…'); fim(); } else msg(PAD); } };
  r.start(); btn.classList.add('rec'); msg('Ouvindo… toque para parar'); vib(25);
}
const LIBS={tess:'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',pdf:'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js',pdfw:'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js',xlsx:'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'};
const carregarLib=url=>new Promise((ok,err)=>{ if(document.querySelector(`script[src="${url}"]`)) return ok(); const e=document.createElement('script'); e.src=url; e.onload=ok; e.onerror=()=>err(new Error('falha ao carregar biblioteca (sem internet?)')); document.head.appendChild(e); });
async function ocr(img){ await carregarLib(LIBS.tess); const w=await Tesseract.createWorker('por'); try{ return (await w.recognize(img)).data.text; } finally{ await w.terminate(); } }
async function lerArquivo(f){
  const n=f.name.toLowerCase();
  if(f.type.startsWith('image/')) return ocr(f);
  if(n.endsWith('.pdf')){
    await carregarLib(LIBS.pdf); pdfjsLib.GlobalWorkerOptions.workerSrc=LIBS.pdfw;
    const pdf=await pdfjsLib.getDocument({data:await f.arrayBuffer()}).promise; let txt='';
    for(let p=1;p<=Math.min(pdf.numPages,30);p++){
      const c=await (await pdf.getPage(p)).getTextContent(); let y=null, l='';
      c.items.forEach(it=>{ const yy=Math.round(it.transform[5]); if(y!==null&&Math.abs(yy-y)>3){ txt+=l.trim()+'\n'; l=''; } y=yy; l+=it.str+' '; }); txt+=l+'\n';
    }
    if(txt.replace(/\s/g,'').length<40){ txt='';
      for(let p=1;p<=Math.min(pdf.numPages,5);p++){ const pg=await pdf.getPage(p), vp=pg.getViewport({scale:2}), cv=document.createElement('canvas'); cv.width=vp.width; cv.height=vp.height; await pg.render({canvasContext:cv.getContext('2d'),viewport:vp}).promise; txt+=await ocr(cv)+'\n'; } }
    return txt;
  }
  if(/\.(xlsx|xls|csv)$/.test(n)){
    await carregarLib(LIBS.xlsx); const wb=XLSX.read(await f.arrayBuffer(),{type:'array',cellDates:true});
    return wb.SheetNames.slice(0,3).map(sn=>XLSX.utils.sheet_to_csv(wb.Sheets[sn],{FS:' ; ',dateNF:'yyyy-mm-dd'})).join('\n');
  }
  return f.text();
}
async function processarArquivo(f,resp,btn){
  btn.disabled=true;
  try{
    resp.textContent='Lendo o arquivo no seu aparelho…';
    const linhas=(await lerArquivo(f)).split('\n').map(l=>l.trim()).filter(Boolean);
    if(!linhas.length) throw new Error('não encontrei texto no arquivo');
    const tam=f.type.startsWith('image/')?150:45, partes=[], sys=promptIA(true), lista=[];
    for(let i=0;i<Math.min(linhas.length,tam*10);i+=tam) partes.push(linhas.slice(i,i+tam).join('\n'));
    for(let i=0;i<partes.length;i++){
      resp.textContent=`Interpretando com a IA (${i+1}/${partes.length})…`;
      const r=await chamarIA([{role:'system',content:sys},{role:'user',content:'Texto extraído:\n'+partes[i]}]);
      lista.push(...(r.lancamentos||(r.lancamento?[r.lancamento]:[])));
    }
    if(!lista.length) throw new Error('nenhum gasto identificado');
    closeModal(); openRevisaoLote(lista);
  }catch(e){ resp.textContent='Não consegui ler: '+e.message; }
  btn.disabled=false;
}
const dataOk=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)?d:hojeISO();
async function salvarLancamentoIA(l){
  const data=dataOk(l.data), [pt,pid]=String(l.pagarCom||'').split(':'), cartao=pt==='cartao'?byId(state.cartoes,pid):null;
  const n=Math.max(1,Number(l.parcelas)||1), at=Math.max(1,Math.min(n,Number(l.parcelaAtual)||1));
  const vp=l.valorTipo==='parcela'?Number(l.valor):round2(Number(l.valor)/n), m0=cartao?mesFaturaCartao(cartao,data):data.slice(0,7), hoje=todayKey();
  const forma=cartao?(state.formas.find(f=>normalizar(f.nome).includes('credito'))||{}).id:l.formaPagamentoId;
  const base={descricao:l.descricao,categoriaId:l.categoriaId||null,subcategoria:l.subcategoria||'',tipoId:l.tipoId||null,classeId:l.classeId||null,essencialidade:l.essencialidade||null,contaId:pt==='conta'?pid:null,cartaoId:cartao?cartao.id:null,formaPagamentoId:forma||null,vencimento:cartao?(cartao.diaVencimento||null):null};
  if(l.importChave) base.importChave=l.importChave;
  const pago=m=>monthOrder(m)<monthOrder(hoje)||(m===hoje&&!cartao&&data<=hojeISO());
  if(n===1) return addDoc(col('despesas'),{...base,valor:vp,mes:m0,pago:pago(m0)});
  const parc=genId();
  return Promise.all(Array.from({length:n-at+1},(_,i)=>{ const m=addMonths(m0,i), k=at+i; return addDoc(col('despesas'),{...base,descricao:`${l.descricao} (${k}/${n})`,valor:vp,mes:m,pago:pago(m),parcelamentoId:parc,parcelaAtual:k,parcelaTotal:n}); }));
}
function openRevisaoLote(lista){
  if(!lista.length){ toast('Nada para revisar.'); return; }
  const padrao=(state.ia.padroes||{}).pagarCom||'';
  const L=lista.map(l=>{ const n=Math.max(1,Number(l.parcelas)||1); return {...l,parcelas:n,valor:round2(l.valorTipo==='parcela'?Number(l.valor)*n:Number(l.valor)),valorTipo:'total',data:dataOk(l.data),pagarCom:l.pagarCom||padrao,categoriaId:byId(state.categorias,l.categoriaId)?l.categoriaId:''}; });
  const pOpts=sel=>'<option value="">—</option><optgroup label="Contas">'+state.contas.map(c=>`<option value="conta:${c.id}" ${sel==='conta:'+c.id?'selected':''}>${esc(c.nome)}</option>`).join('')+'</optgroup><optgroup label="Cartões">'+state.cartoes.map(c=>`<option value="cartao:${c.id}" ${sel==='cartao:'+c.id?'selected':''}>${esc(c.nome)}</option>`).join('')+'</optgroup>';
  openModal(`<div class="modal-head"><h3>Revisar ${L.length} lançamento${L.length>1?'s':''}</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="dash-hint">Confira e corrija o que precisar. Desmarque o que não quiser lançar.</div>
    <div class="rv-list">${L.map((l,i)=>`<div class="rv-row" data-i="${i}"><input type="checkbox" class="rvOn" checked>
      <div class="field rv-desc"><label>Descrição</label><input class="rvDesc" value="${esc(l.descricao)}"></div>
      <div class="field"><label>Valor total (R$)</label><input class="rvVal" type="number" step="0.01" value="${l.valor}"></div>
      <div class="field"><label>Parcelas</label><input class="rvPar" type="number" min="1" value="${l.parcelas}"></div>
      <div class="field"><label>Data</label><input class="rvData" type="date" value="${l.data}"></div>
      <div class="field"><label>Categoria</label><select class="rvCat"><option value="">—</option>${optionsHtml(state.categorias,l.categoriaId)}</select></div>
      <div class="field"><label>Pagar com</label><select class="rvPag">${pOpts(l.pagarCom)}</select></div>
      <div class="field"><label>Essencialidade</label><select class="rvEss"><option value="">—</option>${Object.entries(ESS).map(([k,v])=>`<option value="${k}" ${l.essencialidade===k?'selected':''}>${v}</option>`).join('')}</select></div>
      ${Array.isArray(l.suposicoes)&&l.suposicoes.length?`<div class="rv-sup">🤖 ${l.suposicoes.map(esc).join(' • ')}</div>`:''}</div>`).join('')}</div>
    <div class="modal-actions"><button class="btn btn-ghost" id="mCancel">Cancelar</button><button class="btn btn-primary" id="mLancar">Lançar selecionados</button></div>`);
  modalBox.style.maxWidth='1000px';
  document.getElementById('mClose').addEventListener('click',closeModal); document.getElementById('mCancel').addEventListener('click',closeModal);
  document.getElementById('mLancar').addEventListener('click',async e=>{
    const b=e.currentTarget; b.disabled=true; b.textContent='Lançando…'; let ok=0;
    for(const row of modalBox.querySelectorAll('.rv-row')){
      if(!row.querySelector('.rvOn').checked) continue;
      const q=c=>row.querySelector(c).value, base=L[+row.dataset.i];
      const l={...base,descricao:q('.rvDesc').trim(),valor:Number(q('.rvVal'))||0,parcelas:Number(q('.rvPar'))||1,data:q('.rvData'),categoriaId:q('.rvCat')||null,pagarCom:q('.rvPag'),essencialidade:q('.rvEss')||null,valorTipo:'total'};
      if(!l.descricao||!l.valor) continue;
      try{ await salvarLancamentoIA(l); ok++; }catch(_){}
    }
    closeModal(); toast(ok+' lançamento'+(ok!==1?'s':'')+' registrado'+(ok!==1?'s':'')+'.');
  });
}

/* ---- Chat com os dados (a IA monta a consulta; o app calcula) ---- */
let chatMsgs=null;
function promptChat(){
  const c=contextoIA(); Object.keys(c).filter(k=>k.startsWith('historico')||k==='regras_do_usuario'||k==='padroes').forEach(k=>delete c[k]);
  return `Você responde perguntas sobre as finanças do usuário. NÃO calcule nada: devolva uma consulta que o app executa. Responda SOMENTE JSON: {"intro":"frase curta","consulta":{"tipo":"gasto|receita","desde":"YYYY-MM","ate":"YYYY-MM","categoria":"nome ou vazio","subcategoria":"","texto":"trecho da descrição ou vazio","essencialidade":"essencial|reduzivel|superfluo ou vazio","situacao":"pago|previsto|todos","agruparPor":"nenhum|mes|categoria|subcategoria|tipo|classe|forma|conta"}} ou {"resposta":"..."} se a pergunta não for sobre os dados. "últimos 3 meses" = o mês atual e os 2 anteriores; "este ano" = janeiro até dezembro. Use os nomes de categoria exatamente como no contexto; para um estabelecimento específico use "texto". HOJE: ${hojeISO()}. CONTEXTO: ${JSON.stringify(c)}`;
}
function executarConsulta(q){
  const rec=q.tipo==='receita', nz=normalizar;
  let cat=q.categoria?state.categorias.find(c=>nz(c.nome)===nz(q.categoria)):null, sub=q.subcategoria||'', texto=q.texto||'';
  if(q.categoria&&!cat){ const subm=state.categorias.flatMap(c=>c.subcategorias||[]).find(x=>nz(x)===nz(q.categoria)); if(subm) sub=subm; else texto=texto||q.categoria; }
  const ds=(rec?state.receitas:state.despesas).filter(d=>{
    if(q.desde&&monthOrder(d.mes)<monthOrder(q.desde)) return false;
    if(q.ate&&monthOrder(d.mes)>monthOrder(q.ate)) return false;
    if(texto&&!nz(d.descricao).includes(nz(texto))) return false;
    const feito=rec?receitaRecebida(d):d.pago;
    if(q.situacao==='pago'&&!feito) return false; if(q.situacao==='previsto'&&feito) return false;
    if(!rec){ if(cat&&d.categoriaId!==cat.id) return false; if(sub&&nz(d.subcategoria)!==nz(sub)) return false; if(q.essencialidade&&d.essencialidade!==q.essencialidade) return false; }
    return true;
  });
  const g=q.agruparPor, tot=ds.reduce((s,d)=>s+Number(d.valor||0),0), meses=new Set(ds.map(d=>d.mes)).size;
  const grupos=new Map();
  if(g&&g!=='nenhum') ds.forEach(d=>{ const k=g==='mes'?d.mes:(rec?((byId(state.contas,d.contaId)||{}).nome||'Sem conta'):(g==='subcategoria'?(d.subcategoria||'Sem subcategoria'):chaveDim(d,g==='conta'?'pagamento':g))); grupos.set(k,(grupos.get(k)||0)+Number(d.valor||0)); });
  const arr=[...grupos.entries()].sort((a,b)=>g==='mes'?monthOrder(a[0])-monthOrder(b[0]):b[1]-a[1]), mx=Math.max(1,...arr.map(x=>x[1]));
  const linha=(a,b)=>`<div class="row-between" style="font-size:12.5px;padding:3px 0;"><span>${esc(a)}</span><span class="mono">${fmt(b)}</span></div>`;
  return `<div style="font-size:20px;font-weight:700;font-family:'JetBrains Mono',monospace;color:${rec?'var(--emerald)':'var(--rose)'}">${fmt(tot)}</div><div style="color:var(--text-muted);font-size:12px;margin-bottom:8px;">${ds.length} lançamento${ds.length!==1?'s':''}${meses>1?' • média '+fmt(tot/meses)+'/mês':''}</div>`
    +arr.map(([k,v])=>`<div style="margin:5px 0;">${linha(g==='mes'?monthLabel(k):k,v)}<div class="bar-track" style="height:6px"><div class="bar-fill" style="width:${v/mx*100}%;background:${rec?'var(--emerald)':'var(--violet)'}"></div></div></div>`).join('')
    +(arr.length?'':ds.slice().sort((a,b)=>b.valor-a.valor).slice(0,5).map(d=>linha(d.descricao+' • '+monthLabel(d.mes),d.valor)).join(''));
}
function openChatModal(){
  chatMsgs=[{role:'system',content:promptChat()}];
  openModal(`<div class="modal-head"><h3>💬 Pergunte aos seus dados</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div id="chatLog" style="max-height:52vh;overflow:auto;display:flex;flex-direction:column;gap:10px;margin-bottom:12px;"><div class="pagar-com-note" style="display:block;">Ex.: "quanto gastei em mercado nos últimos 3 meses?", "quais meus maiores gastos supérfluos este ano?", "quanto recebi por conta em 2026?"</div></div>
    <div style="display:flex;gap:8px;"><input id="chatIn" placeholder="Pergunte algo…"><button class="btn btn-ghost mic" id="chatMic" title="Falar">🎤</button><button class="btn btn-primary" id="chatSend">Enviar</button></div>`);
  document.getElementById('mClose').addEventListener('click',closeModal);
  const log=document.getElementById('chatLog'), inp=document.getElementById('chatIn');
  const add=(h,me)=>{ const d=document.createElement('div'); d.style.cssText='max-width:92%;padding:10px 14px;border-radius:14px;font-size:13.5px;'+(me?'align-self:flex-end;background:var(--emerald-dim);':'align-self:flex-start;background:var(--bg-elevated-2);'); d.innerHTML=h; log.appendChild(d); log.scrollTop=log.scrollHeight; return d; };
  async function enviar(){
    const q=inp.value.trim(); if(!q) return; inp.value=''; add(esc(q),true); const w=add('Pensando…'); chatMsgs.push({role:'user',content:q});
    try{ const r=await chamarIA(chatMsgs); chatMsgs.push({role:'assistant',content:JSON.stringify(r)});
      w.innerHTML=r.consulta?(r.intro?esc(r.intro)+'<br>':'')+executarConsulta(r.consulta):esc(r.resposta||'Não entendi a pergunta.');
    }catch(e){ w.textContent='Não consegui responder ('+e.message+').'; }
    log.scrollTop=log.scrollHeight;
  }
  document.getElementById('chatSend').addEventListener('click',enviar);
  inp.addEventListener('keydown',e=>{ if(e.key==='Enter') enviar(); });
  const mic=document.getElementById('chatMic'); mic.addEventListener('click',()=>ditar(inp,mic,enviar));
  inp.focus();
}
document.getElementById('btnChat').addEventListener('click',openChatModal);


/* ---------- Classificação automática no cadastro ---------- */
function promptClassificar(){
  return `Classifique UMA despesa. Responda SOMENTE JSON: {"categoriaId":"","subcategoria":"","tipoId":"","classeId":"","essencialidade":"essencial|reduzivel|superfluo"}. Use SOMENTE ids do contexto. Priorize regras_do_usuario e historico; depois bom senso. "tipo" é a recorrência (fixa, mensal variável, ocasional, variável); "classe" é o grupo do orçamento 50/30/20. subcategoria: uma existente da categoria, ou vazio. CONTEXTO: ${JSON.stringify(contextoIA())}`;
}
async function autoClassificar(base,valor){
  const falta=()=>!base.categoriaId||!base.tipoId||!base.classeId||!base.essencialidade||!base.subcategoria;
  if(!falta()) return;
  const k=normalizar(base.descricao.replace(/\s*\(\d+\/\d+\)$/,'')), sim=state.despesas.filter(d=>normalizar((d.descricao||'').replace(/\s*\(\d+\/\d+\)$/,''))===k);
  if(sim.length){ const m=f=>modaDe(sim.map(f))||null;
    base.categoriaId=base.categoriaId||m(d=>d.categoriaId); base.subcategoria=base.subcategoria||m(d=>d.subcategoria)||''; base.tipoId=base.tipoId||m(d=>d.tipoId); base.classeId=base.classeId||m(d=>d.classeId); base.essencialidade=base.essencialidade||m(d=>d.essencialidade); }
  if(!falta()) return;
  toast('✨ Classificando…');
  try{
    const r=await Promise.race([chamarIA([{role:'system',content:promptClassificar()},{role:'user',content:JSON.stringify({descricao:base.descricao,valor,categoriaId:base.categoriaId||''})}]),new Promise((_,rj)=>setTimeout(()=>rj(new Error('tempo esgotado')),15000))]);
    const c=r.classificacao||r;
    if(!base.categoriaId&&byId(state.categorias,c.categoriaId)) base.categoriaId=c.categoriaId;
    if(!base.subcategoria) base.subcategoria=c.subcategoria||'';
    if(!base.tipoId&&byId(state.tipos,c.tipoId)) base.tipoId=c.tipoId;
    if(!base.classeId&&byId(state.classes,c.classeId)) base.classeId=c.classeId;
    if(!base.essencialidade&&ESS[c.essencialidade]) base.essencialidade=c.essencialidade;
    toast('✨ '+[(byId(state.categorias,base.categoriaId)||{}).nome,ESS[base.essencialidade],(byId(state.tipos,base.tipoId)||{}).nome].filter(Boolean).join(' · '));
  }catch(e){ toast('Não consegui classificar agora — edite depois, se quiser.'); }
}

/* ---------- Compartilhar com o Cofre (Android: menu Compartilhar → Cofre) ----------
   O manifest declara share_target; o sw.js guarda texto e arquivos recebidos no cache "cofre-compartilhado"
   e abre ?acao=compartilhado. Aqui o app pega o que chegou: texto → "A conferir"; foto/PDF/planilha → leitura
   com IA (mesmo fluxo do 📎); OFX/CSV → importação de extrato. */
async function receberCompartilhado(){
  if(!('caches' in window)) return;
  const c=await caches.open('cofre-compartilhado'), meta=await c.match('/compartilhado/meta');
  if(!meta) return;
  const info=await meta.json(), arquivos=[];
  for(let i=0;i<(info.arquivos||0);i++){
    const r=await c.match('/compartilhado/'+i); if(!r) continue;
    const blob=await r.blob(); arquivos.push(new File([blob],decodeURIComponent(r.headers.get('X-Nome')||('arquivo'+i)),{type:blob.type}));
  }
  await caches.delete('cofre-compartilhado');
  const texto=[info.title,info.text,info.url].filter(Boolean).join(' ').trim();
  const extrato=arquivos.find(f=>/\.(ofx|csv)$/i.test(f.name)), outro=arquivos.find(f=>f!==extrato);
  if(extrato){
    openEntradaModal();
    const d=[...modalBox.querySelectorAll('.en-colar')][1]; if(d) d.open=true;
    arquivoPendente=extrato; const b=document.getElementById('exBtn'); if(b) b.textContent='Importar '+extrato.name;
    const res=document.getElementById('exRes'); if(res){ res.style.display='block'; res.textContent='Arquivo recebido. Escolha de qual conta ou cartão ele é e toque em "Importar".'; }
    return;
  }
  if(outro){
    openIAModal();
    setTimeout(()=>{ const resp=document.getElementById('iaResp'), btn=document.getElementById('iaEnviar'); if(resp&&btn) processarArquivo(outro,resp,btn); },200);
    return;
  }
  if(texto) await receberTexto(texto);
}
async function receberTexto(texto){
  const e=interpretarEntrada(texto,'compartilhado');
  if(e.valor>0){ await addDoc(col('entrada'),e); toast('Recebido. Confira e confirme.'); openEntradaModal(); }
  else { openIAModal(); setTimeout(()=>{ const ta=document.getElementById('iaTexto'); if(ta) ta.value=texto; },150); }
}
let arquivoPendente=null;

/* ---------- Escolha com botões claros (no lugar de "OK/Cancelar") ---------- */
function escolher(titulo,texto,opcoes){
  return new Promise(ok=>{
    const ov=document.createElement('div'); ov.className='escolha-ov';
    ov.innerHTML=`<div class="escolha" role="dialog" aria-modal="true"><h4>${esc(titulo)}</h4>${texto?`<p>${esc(texto)}</p>`:''}
      ${opcoes.map(([v,l,tipo])=>`<button class="btn ${tipo==='perigo'?'btn-danger-outline':'btn-ghost'}" data-v="${esc(v)}">${esc(l)}</button>`).join('')}
      <button class="btn btn-icon escolha-x" data-v="">Cancelar</button></div>`;
    const fim=v=>{ ov.remove(); ok(v||null); };
    ov.addEventListener('click',e=>{ const b=e.target.closest('[data-v]'); if(b) fim(b.dataset.v); else if(e.target===ov) fim(null); });
    document.body.appendChild(ov);
  });
}
/* ---------- Botão central "+" (celular): todas as formas de lançar ---------- */
function abrirAcoesLancar(){
  openModal(`<div class="modal-head"><h3>Lançar</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>`+[
    ['voz','🎙️','Falar ou escrever','“gastei 40 no mercado no débito”'],
    ['despesa','➖','Nova despesa','Preencher à mão'],
    ['receita','➕','Nova receita','Salário, Pix recebido…'],
    ['conferir','📥','A conferir',(state.entrada.length?state.entrada.length+' para confirmar • ':'')+'colar notificação ou SMS'],
    ['extrato','📄','Importar extrato','OFX ou CSV do banco ou do cartão'],
    ['divida','💸','Dívida ou empréstimo','Parcelas que você deve']
  ].map(([a,i,n,d])=>`<button class="mais-it" data-acao="${a}"><span>${i}</span><b>${n}</b><small>${esc(d)}</small></button>`).join('').replace(/^/,'<div class="acoes-grid">')+'</div>');
  document.getElementById('mClose').addEventListener('click',closeModal);
  modalBox.querySelectorAll('[data-acao]').forEach(b=>b.addEventListener('click',()=>{
    const a=b.dataset.acao; closeModal();
    if(a==='voz'){ openIAModal(); setTimeout(()=>{ const m=document.getElementById('iaMic'); if(m) m.click(); },150); }
    else if(a==='despesa') openDespesaModal(null,todayKey());
    else if(a==='receita') openReceitaModal(null);
    else if(a==='conferir') openEntradaModal();
    else if(a==='extrato'){ openEntradaModal(); const d=[...modalBox.querySelectorAll('.en-colar')][1]; if(d) d.open=true; }
    else if(a==='divida') openDividaModal(null,'devo');
  }));
}
document.querySelector('nav.tabs [data-acao-mais]').addEventListener('click',abrirAcoesLancar);

/* ---------- Início (mobile) ---------- */
let vencLista=[];
function irPara(t){ const b=document.querySelector(`nav.tabs button[data-tab="${t}"]`); if(b) b.click(); }
function abrirMais(){
  openModal(`<div class="modal-head"><h3>Mais</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>`+[['cartoes','💳','Cartões','Faturas e limites'],['dashboards','📊','Dashboard','Gráficos e indicadores'],['contas','🏦','Contas e dívidas','Saldos, metas, dívidas, a receber'],['config','⚙️','Configurações','Categorias, IA, backup']].map(([t,i,n,d])=>`<button class="mais-it" data-go="${t}"><span>${i}</span><b>${n}</b><small>${d}</small></button>`).join(''));
  document.getElementById('mClose').addEventListener('click',closeModal);
  modalBox.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>{ closeModal(); irPara(b.dataset.go); }));
}
function initInicio(){
  const el=document.getElementById('inicioBody');
  const pts=Array.from({length:14},(_,i)=>{ const c=PAL[i%PAL.length], z=4+(i*5)%9; return `<i class="pt" style="left:${(i*83+11)%96}%;width:${z}px;height:${z}px;animation-duration:${9+(i*3)%8}s;animation-delay:-${(i*2.3)%11}s;background:${c};box-shadow:0 0 14px ${c}"></i>`; }).join('');
  el.innerHTML=`<div class="hero" id="hero">${pts}<i class="ring r1"></i><i class="ring r2"></i>
    <div class="hero-top"><div class="hero-brand">${logoSVG('hbr',false)}COFRE</div><div class="hero-mes" id="heroMes"></div></div>
    <div class="hero-k">PODE GASTAR ESTE MÊS</div><div class="hero-num" id="heroNum">R$ 0,00</div><div class="hero-proj" id="heroProj"></div><div class="meter" id="heroMeter"></div></div>
    <div class="acoes"><button class="ac ac-d" id="acDesp"><b>−</b>Despesa</button>
      <button class="mic-hero" id="acMic" aria-label="Falar ou escrever um gasto"><svg viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/></svg><span>✨</span></button>
      <button class="ac ac-r" id="acRec"><b>+</b>Receita</button></div>
    <div class="acoes-lbl">toque no microfone e fale: “gastei 40 no mercado no débito”</div>
    <div id="instBanner"></div>
    <div id="entradaAviso"></div>
    <div class="sec"><h3>Seu plano</h3><div id="planoInicio"></div></div>
    <div class="sec reveal"><h3>Radar de vencimentos</h3><div class="radar" id="radar"></div></div>
    <div class="sec reveal"><h3>Mês em números</h3><div class="chips" id="chips"></div></div>
    <div class="sec reveal"><h3>Maiores gastos do mês</h3><div id="topMes"></div></div>
    <div class="sec reveal"><h3>Ir para</h3><div class="atalhos"><button data-go="dashboards">📊<span>Dashboard</span></button><button data-go="contas">🏦<span>Contas</span></button><button data-go="config">⚙️<span>Ajustes</span></button></div></div>`;
  document.getElementById('acDesp').addEventListener('click',()=>openDespesaModal(null,todayKey()));
  document.getElementById('acRec').addEventListener('click',()=>openReceitaModal(null));
  document.getElementById('acMic').addEventListener('click',()=>{ openIAModal(); setTimeout(()=>{ const m=document.getElementById('iaMic'); if(m) m.click(); },150); });
  el.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>irPara(b.dataset.go)));
  const hero=document.getElementById('hero'); addEventListener('scroll',()=>hero.style.setProperty('--sy',Math.min(scrollY,500)),{passive:true});
  const io=new IntersectionObserver(es=>es.forEach(e=>{ if(e.isIntersecting){ e.target.classList.add('in'); io.unobserve(e.target); } }),{threshold:.12});
  el.querySelectorAll('.reveal').forEach(n=>io.observe(n));
  document.querySelector('nav.tabs [data-more]').addEventListener('click',abrirMais);
}
function renderInicio(){
  const n=document.getElementById('heroNum'); if(!n) return;
  const mes=todayKey(), p=renderPlano();
  animarNumero(n,p.podeGastar); n.classList.toggle('neg',p.podeGastar<0);
  document.getElementById('heroMes').textContent=monthLabel(mes);
  document.getElementById('heroProj').innerHTML=`<b>${fmt(p.porDia)}</b> por dia até dia ${p.ult} • saldo nas contas <b style="color:${p.saldo>=0?'#7dffd9':'#ff9aa9'}">${fmt(p.saldo)}</b>`;
  const S=(a,f)=>a.filter(f).reduce((s,x)=>s+Number(x.valor||0),0);
  const rr=S(state.receitas,r=>r.mes===mes&&receitaRecebida(r)), rp=S(state.receitas,r=>r.mes===mes&&!receitaRecebida(r)), dr=S(state.despesas,d=>d.mes===mes&&d.pago), dp=S(state.despesas,d=>d.mes===mes&&!d.pago);
  const renda=rr+rp, desp=dr+dp, base=Math.max(renda,desp,1), pct=renda>0?desp/renda*100:0;
  document.getElementById('heroMeter').innerHTML=`<div class="meter-h"><span>${pct.toFixed(0)}% da renda do mês comprometida</span><span>${fmt(renda-desp)} livre</span></div><div class="mt-bar"><i class="real" style="width:${dr/base*100}%"></i><i class="prev" style="width:${dp/base*100}%"></i><s style="left:${Math.min(renda/base*100,100)}%"></s></div>`;
  document.getElementById('chips').innerHTML=[['Entrou',rr,'--emerald'],['Saiu',dr,'--rose'],['Falta pagar',dp,'--amber'],['Vai entrar',rp,'--blue']].map(([l,v,c],i)=>`<div class="chip-n" style="--c:var(${c});--i:${i}"><small>${l}</small><b>${fmt(v)}</b></div>`).join('');
  const hoje=new Date(); hoje.setHours(0,0,0,0);
  document.getElementById('radar').innerHTML=vencLista.slice(0,8).map((x,i)=>`<div class="rc ${x.data<hoje?'atr':''}" style="--r:${i%2?1.6:-1.6}deg"><em>${x.data.getDate()}</em><span>${x.data.toLocaleDateString('pt-BR',{month:'short'}).replace('.','')}</span><p>${esc(x.desc)}</p><b>${fmt(x.valor)}</b>${x.data<hoje?'<u>atrasada</u>':''}</div>`).join('')||'<div class="empty-msg" style="width:100%">Nada vencendo nos próximos 14 dias 🎉</div>';
  const top=state.despesas.filter(d=>d.mes===mes).sort((a,b)=>b.valor-a.valor).slice(0,5), mx=top[0]?Number(top[0].valor):1;
  document.getElementById('topMes').innerHTML=top.map(d=>{ const c=byId(state.categorias,d.categoriaId); return `<div class="tp"><span class="tp-i">${c?c.icone:'💳'}</span><div><p>${esc(d.descricao)}</p><i style="width:${Math.max(8,d.valor/mx*100)}%"></i></div><b>${fmt(d.valor)}</b></div>`; }).join('')||'<div class="empty-msg">Nenhuma despesa neste mês ainda.</div>';
}

/* ---------- Plano: quanto posso gastar, dívidas, a receber ---------- */
/* Tudo calculado a partir do que já está lançado (despesas, receitas, contas, cartões).
   Gastos do dia a dia que ainda não foram lançados não entram aqui. */
/* Preferências do planejamento (Config → Planejamento), guardadas em meta/geral.plano */
const PLANO_PADRAO={guardarMensal:0, guardarModo:'antes', estimarVariaveis:true, mesesMedia:3, contasReserva:[]};
const cfgPlano=()=>({...PLANO_PADRAO,...(state.config?.plano||{})});
/* Gasto do dia a dia = despesa avulsa (sem recorrência e sem parcelamento). A média por categoria
   usa os últimos N meses fechados que tiveram algum lançamento. */
const ehDiaADia=d=>!d.recorrenciaId&&!d.parcelamentoId&&!d.dividaId&&!d.dividaPagamentoId;
function mediasDiaADia(){
  const c=cfgPlano(), hoje=todayKey(), ho=monthOrder(hoje), n=Math.max(1,Number(c.mesesMedia)||3);
  const janela=Array.from({length:n},(_,i)=>addMonths(hoje,-(i+1)));
  const comDados=janela.filter(m=>state.despesas.some(d=>d.mes===m)), base=comDados.length;
  const medias=new Map();
  if(!base) return {medias,base:0,n};
  state.despesas.filter(d=>ehDiaADia(d)&&comDados.includes(d.mes)).forEach(d=>{ const k=d.categoriaId||''; medias.set(k,(medias.get(k)||0)+Number(d.valor||0)); });
  for(const [k,v] of medias) medias.set(k,v/base);
  return {medias,base,n};
}
/* quanto do dia a dia ainda deve acontecer no mês m (média − o que já foi lançado, por categoria) */
function diaADiaRestante(m,md){
  if(!cfgPlano().estimarVariaveis||!md.base) return {total:0,itens:[]};
  const itens=[...md.medias.entries()].map(([cat,media])=>{
    const lancado=state.despesas.filter(d=>d.mes===m&&ehDiaADia(d)&&(d.categoriaId||'')===cat).reduce((s,d)=>s+Number(d.valor||0),0);
    return {cat,media,lancado,resta:Math.max(0,media-lancado)};
  }).filter(x=>x.media>0.005).sort((a,b)=>b.media-a.media);
  return {total:itens.reduce((s,x)=>s+x.resta,0),itens};
}
function calcPlano(){
  const hoje=todayKey(), ho=monthOrder(hoje), V=x=>Number(x.valor||0), S=(a,f)=>a.filter(f).reduce((s,x)=>s+V(x),0);
  const cfg=cfgPlano(), reserva=new Set(cfg.contasReserva||[]);
  const saldoTotal=state.contas.reduce((s,c)=>s+saldoConta(c.id),0);
  const saldoReserva=state.contas.filter(c=>reserva.has(c.id)).reduce((s,c)=>s+saldoConta(c.id),0);
  const saldo=saldoTotal-saldoReserva;
  // até o fim deste mês (inclui o que ficou atrasado de meses anteriores)
  const aReceberMes=S(state.receitas,r=>!receitaRecebida(r)&&monthOrder(r.mes)<=ho);
  const aPagarMes=S(state.despesas,d=>!d.pago&&monthOrder(d.mes)<=ho);
  const md=mediasDiaADia(), diaMes=diaADiaRestante(hoje,md);
  // guardar: o que já foi transferido para contas de reserva neste mês conta como guardado
  const guardadoMes=state.transferencias.filter(t=>reserva.has(t.destinoId)&&!reserva.has(t.origemId)&&String(t.data||'').startsWith(hoje)).reduce((s,t)=>s+V(t),0)
    -state.transferencias.filter(t=>reserva.has(t.origemId)&&!reserva.has(t.destinoId)&&String(t.data||'').startsWith(hoje)).reduce((s,t)=>s+V(t),0);
  const meta=Number(cfg.guardarMensal)||0, faltaGuardar=Math.max(0,meta-guardadoMes);
  const separar=cfg.guardarModo==='antes'?faltaGuardar:0;
  const podeGastar=saldo+aReceberMes-aPagarMes-diaMes.total-separar;
  const d=new Date(), ult=new Date(d.getFullYear(),d.getMonth()+1,0).getDate(), dias=ult-d.getDate()+1;
  // dívidas: cartão (compras já feitas; recorrências futuras no cartão não contam) + parcelados fora do cartão
  const abertas=state.despesas.filter(x=>!x.pago);
  const cartaoAtual=S(abertas,x=>x.cartaoId&&monthOrder(x.mes)<=ho);
  const cartaoFut=S(abertas,x=>x.cartaoId&&monthOrder(x.mes)>ho&&!x.recorrenciaId);
  const parcSemCartao=S(abertas,x=>!x.cartaoId&&x.parcelamentoId&&!x.dividaId);
  // dívidas e empréstimos cadastrados: parcelas em aberto + saldo das que não têm parcelas
  const semParc=lado=>state.dividas.filter(v=>v.lado===lado&&!(Number(v.parcelas)>0)).reduce((s,v)=>s+Number(v.valorTotal||0),0);
  const emprestimos=S(abertas,x=>x.dividaId&&!x.cartaoId)+semParc('devo');
  const dividaItens=abertas.filter(x=>(x.cartaoId&&(monthOrder(x.mes)<=ho||!x.recorrenciaId))||(!x.cartaoId&&(x.parcelamentoId||x.dividaId)));
  const quita=dividaItens.reduce((m,x)=>!m||monthOrder(x.mes)>monthOrder(m)?x.mes:m,null);
  // a receber nos próximos meses
  const rec=(a,b)=>S(state.receitas,r=>!receitaRecebida(r)&&monthOrder(r.mes)>=ho+a&&monthOrder(r.mes)<=ho+b);
  // saldo projetado no fim de cada mês (12 meses)
  // (inclui as contas de reserva e desconta o dia a dia estimado de cada mês)
  let acc=saldoTotal+netPrev(m=>monthOrder(m)<ho); const proj=[];
  for(let i=0;i<12;i++){ const m=addMonths(hoje,i); acc+=netPrev(x=>x===m)-diaADiaRestante(m,md).total; proj.push({m,saldo:acc}); }
  const menor=proj.reduce((a,b)=>b.saldo<a.saldo?b:a,proj[0]), negativo=proj.find(x=>x.saldo<0);
  return {hoje,saldo,saldoTotal,saldoReserva,aReceberMes,aPagarMes,podeGastar,cfg,md,diaMes,guardar:{meta,guardadoMes,falta:faltaGuardar,separar},dias,ult,porDia:Math.max(0,podeGastar)/dias,
    divida:{total:cartaoAtual+cartaoFut+parcSemCartao+emprestimos,cartaoAtual,cartaoFut,parcSemCartao,emprestimos,semPrazo:semParc('devo'),quita},
    receber:{mes:aReceberMes,prox3:rec(1,3),prox12:rec(1,12),pessoas:semParc('receber')},menor,negativo};
}
function planoTilesHtml(p){
  const L=(a,b,c)=>`<div class="pl-l"><span>${a}</span><b class="mono"${c?` style="color:${c}"`:''}>${b}</b></div>`;
  const D=p.divida;
  return `<div class="plano-grid">
    <div class="pl-t" style="--c:var(--violet)"><small>Dívidas</small><strong class="mono">${fmt(D.total)}</strong>
      ${L('Cartões, fatura atual',fmt(D.cartaoAtual))}${L('Cartões, próximas faturas',fmt(D.cartaoFut))}${D.parcSemCartao?L('Parcelados fora do cartão',fmt(D.parcSemCartao)):''}${D.emprestimos?L('Empréstimos e outras dívidas',fmt(D.emprestimos)):''}
      <p>${D.total?(D.quita?`Parcelas terminam em ${monthLabel(D.quita)}`:'')+(D.semPrazo?`${D.quita?' • ':''}${fmt(D.semPrazo)} sem prazo definido`:''):'Nenhuma dívida lançada'}${D.emprestimos?'':' Empréstimos e financiamentos: cadastre em Contas.'}</p></div>
    <div class="pl-t" style="--c:var(--emerald)"><small>A receber</small><strong class="mono">${fmt(p.receber.mes+p.receber.prox12+p.receber.pessoas)}</strong>
      ${L('Até o fim deste mês',fmt(p.receber.mes))}${L('Próximos 3 meses',fmt(p.receber.prox3))}${L('Próximos 12 meses',fmt(p.receber.prox12))}${p.receber.pessoas?L('Te devem, sem data',fmt(p.receber.pessoas)):''}<p>Receitas previstas e ainda não recebidas</p></div>
    <div class="pl-t" style="--c:${p.menor.saldo<0?'var(--rose)':'var(--blue)'}"><small>Menor saldo previsto</small><strong class="mono">${fmt(p.menor.saldo)}</strong>
      <p>${p.negativo?`⚠️ O saldo fica negativo no fim de ${monthLabel(p.negativo.m)}. Reveja gastos ou antecipe receitas.`:`No fim de ${monthLabel(p.menor.m)}, contando os próximos 12 meses`}</p></div>
    ${guardarTileHtml(p,L)}
    ${diaADiaTileHtml(p,L)}
    <div class="pl-t" style="--c:var(--amber)"><small>Como chegamos no "pode gastar"</small>
      ${L(p.saldoReserva?'Saldo nas contas (sem reservas)':'Saldo nas contas agora',fmt(p.saldo))}${L('+ A receber até o fim do mês',fmt(p.aReceberMes),'var(--emerald)')}${L('− A pagar até o fim do mês',fmt(p.aPagarMes),'var(--rose)')}${p.diaMes.total?L('− Dia a dia previsto (média)',fmt(p.diaMes.total),'var(--rose)'):''}${p.guardar.separar?L('− Guardar este mês',fmt(p.guardar.separar),'var(--cyan,#22d3ee)'):''}${L('= Pode gastar',fmt(p.podeGastar),p.podeGastar<0?'var(--rose)':'var(--text-primary)')}
      <p>Contas e faturas atrasadas entram no "a pagar".${p.cfg.estimarVariaveis?'':' A estimativa do dia a dia está desligada em Config → Planejamento.'}</p></div>
  </div>`;
}
function guardarTileHtml(p,L){
  const g=p.guardar, cfg=p.cfg;
  if(!g.meta) return `<div class="pl-t" style="--c:var(--cyan)"><small>Guardar</small><strong class="mono">${fmt(Math.max(0,p.podeGastar))}</strong><p>É o que sobra se você não gastar mais nada além do previsto. Para separar um valor fixo todo mês, defina em Config → Planejamento.</p></div>`;
  const ok=g.falta<=0.005;
  return `<div class="pl-t" style="--c:var(--cyan)"><small>Guardar este mês</small><strong class="mono">${fmt(g.meta)}</strong>
    ${L('Já guardado (reservas)',fmt(Math.max(0,g.guardadoMes)))}${L(ok?'Meta do mês':'Falta guardar',ok?'✓ cumprida':fmt(g.falta))}
    <p>${cfg.guardarModo==='antes'?'Separado antes: o que falta guardar já foi tirado do "pode gastar".':'Guardar o que sobrar: o "pode gastar" não desconta a meta. Sobra prevista: '+fmt(Math.max(0,p.podeGastar))+'.'}${(cfg.contasReserva||[]).length?'':' Marque suas contas de reserva em Config → Planejamento para contar o que já foi guardado.'}</p></div>`;
}
function diaADiaTileHtml(p,L){
  if(!p.cfg.estimarVariaveis) return '';
  const md=p.md, d=p.diaMes, nomeCat=id=>{ const c=byId(state.categorias,id); return c?esc((c.icone?c.icone+' ':'')+c.nome):'Sem categoria'; };
  if(!md.base) return `<div class="pl-t" style="--c:var(--rose)"><small>Dia a dia previsto</small><strong class="mono">—</strong><p>Ainda não há meses anteriores com lançamentos para calcular a média.</p></div>`;
  return `<div class="pl-t" style="--c:var(--rose)"><small>Dia a dia: ainda deve sair</small><strong class="mono">${fmt(d.total)}</strong>
    ${d.itens.slice(0,4).map(x=>L(`${nomeCat(x.cat)} <em class="pl-sub">${fmt(x.lancado)} de ${fmt(x.media)}</em>`,fmt(x.resta))).join('')}
    <p>Gasto deste mês de ${fmt(d.itens.reduce((s,x)=>s+x.media,0))} em média (últimos ${md.base} ${md.base>1?'meses':'mês'}), sem contar contas fixas e parcelas.</p></div>`;
}
function renderConfigPlano(){
  const el=document.getElementById('cfgPlanoBody'); if(!el) return;
  const c=cfgPlano(), res=new Set(c.contasReserva||[]);
  el.innerHTML=`<div class="form-grid">
    <div class="field"><label>Quanto quero guardar por mês (R$)</label><input id="plGuardar" type="number" step="0.01" min="0" value="${Number(c.guardarMensal)||''}" placeholder="0,00"></div>
    <div class="field"><label>Como tratar esse valor</label><select id="plModo">
      <option value="antes" ${c.guardarModo!=='sobra'?'selected':''}>Separar antes (reduz o "pode gastar")</option>
      <option value="sobra" ${c.guardarModo==='sobra'?'selected':''}>Guardar o que sobrar no fim do mês</option></select></div>
    <div class="field"><label>Estimar gastos do dia a dia</label><select id="plEstimar">
      <option value="1" ${c.estimarVariaveis?'selected':''}>Sim, pela média dos meses anteriores</option>
      <option value="0" ${c.estimarVariaveis?'':'selected'}>Não, usar só o que foi lançado</option></select></div>
    <div class="field"><label>Meses usados na média</label><select id="plMeses">${[2,3,6,12].map(n=>`<option ${Number(c.mesesMedia)===n?'selected':''}>${n}</option>`).join('')}</select></div>
    <div class="field full"><label>Contas de reserva (o saldo delas não entra no "pode gastar"; transferências para elas contam como guardado)</label>
      <div class="pl-contas">${state.contas.map(x=>`<label class="pl-chk"><input type="checkbox" value="${x.id}" ${res.has(x.id)?'checked':''}> ${esc((x.icone||'')+' '+x.nome)}</label>`).join('')||'<span class="empty-msg">Cadastre contas primeiro.</span>'}</div></div>
  </div>
  <div style="margin-top:14px"><button class="btn btn-primary" id="plSalvar">Salvar planejamento</button></div>`;
  document.getElementById('plSalvar').addEventListener('click',async()=>{
    const plano={guardarMensal:Math.max(0,Number(document.getElementById('plGuardar').value)||0), guardarModo:document.getElementById('plModo').value,
      estimarVariaveis:document.getElementById('plEstimar').value==='1', mesesMedia:Number(document.getElementById('plMeses').value)||3,
      contasReserva:[...el.querySelectorAll('.pl-contas input:checked')].map(i=>i.value)};
    try{ await setDoc(dref('meta','geral'),{plano},{merge:true}); toast('Planejamento salvo.'); }
    catch(e){ console.error(e); toast('Não foi possível salvar: '+(e.code||e.message)); }
  });
}
function renderPlano(){
  const p=calcPlano();
  const dash=document.getElementById('dashPlanoBody');
  if(dash) dash.innerHTML=`<div class="plano-top"><div><small>Pode gastar este mês</small><strong class="mono" style="color:${p.podeGastar<0?'var(--rose)':'var(--emerald)'}">${fmt(p.podeGastar)}</strong></div><div><small>Por dia, até dia ${p.ult}</small><strong class="mono">${fmt(p.porDia)}</strong></div></div>`+planoTilesHtml(p);
  const ini=document.getElementById('planoInicio');
  if(ini) ini.innerHTML=planoTilesHtml(p);
  return p;
}

/* ---------- Aparência: escuro, claro ou igual ao celular (preferência do aparelho) ---------- */
function aplicarTema(){
  const p=localStorage.getItem('cofre_tema')||'auto', t=p==='auto'?(matchMedia('(prefers-color-scheme: light)').matches?'claro':'escuro'):p;
  document.documentElement.dataset.tema=t;
  const m=document.querySelector('meta[name="theme-color"]'); if(m) m.content=t==='claro'?'#f5f7fa':'#0e1117';
  document.querySelectorAll('[data-tema-op]').forEach(b=>b.classList.toggle('on',b.dataset.temaOp===p));
}
document.querySelectorAll('[data-tema-op]').forEach(b=>b.addEventListener('click',()=>{ localStorage.setItem('cofre_tema',b.dataset.temaOp); aplicarTema(); if(typeof renderDashboards==='function') renderDashboards(); }));
matchMedia('(prefers-color-scheme: light)').addEventListener('change',aplicarTema);
aplicarTema();

/* ---------- Logo do app (mesma do ícone) ---------- */
function logoSVG(id,ticks){
  const t=ticks?Array.from({length:24},(_,i)=>`<line x1="100" y1="30" x2="100" y2="36" transform="rotate(${i*15} 100 100)"/>`).join(''):'', w=ticks?12:17;
  return `<svg viewBox="0 0 200 200" aria-hidden="true"><defs><linearGradient id="${id}a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#34e3b0"/><stop offset=".55" stop-color="#6aa8ff"/><stop offset="1" stop-color="#c09bff"/></linearGradient><linearGradient id="${id}b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffb36b"/><stop offset="1" stop-color="#ff5f86"/></linearGradient><linearGradient id="${id}c" gradientUnits="userSpaceOnUse" x1="0" y1="54" x2="0" y2="146"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#9bf2d6"/></linearGradient></defs>
  <g transform="rotate(-90 100 100)" fill="none" stroke-linecap="round" stroke-width="${w}"><circle cx="100" cy="100" r="82" stroke="url(#${id}a)" stroke-dasharray="300 215"/><circle cx="100" cy="100" r="82" stroke="url(#${id}b)" stroke-dasharray="140 375" stroke-dashoffset="-336"/></g>
  <g stroke="#9ba0c2" stroke-opacity=".6" stroke-width="3" stroke-linecap="round">${t}</g>
  <circle cx="100" cy="100" r="48" fill="#12162a" stroke="#fff" stroke-opacity=".12" stroke-width="2"/>
  <g fill="none" stroke="url(#${id}c)" stroke-width="${ticks?8:10}" stroke-linecap="round" stroke-linejoin="round"><path d="M123 79 C123 68 113 63 100 63 C86 63 77 70 77 81 C77 92 86 96 100 100 C114 104 123 108 123 119 C123 130 114 137 100 137 C86 137 76 131 76 121"/><path d="M100 54 V146"/></g></svg>`;
}
document.querySelectorAll('.brand-mark').forEach(el=>{ const g=!!el.closest('#loginGate'); el.innerHTML=logoSVG(g?'lgn':'hdr',g); });

initInicio(); renderInicio();
irPara('inicio');


/* ---------- Abertura: fecha quando o app e os dados estiverem prontos ---------- */
const splashSt={min:false,auth:false,dados:false};
function setSpTag(t){ const e=document.getElementById('spTag'); if(e) e.textContent=t; }
function fecharSplash(){
  const el=document.getElementById('splash'); if(!el||el.classList.contains('sai')) return;
  const h=new Date().getHours(); setSpTag((h<12?'Bom dia':h<18?'Boa tarde':'Boa noite')+'!');
  const vis=getComputedStyle(el).display!=='none';
  setTimeout(()=>{ el.classList.add('sai'); if(vis&&navigator.vibrate) navigator.vibrate(20); setTimeout(()=>el.remove(),1100); },vis?450:0);
}
function splashPronto(k){ splashSt[k]=true; if(splashSt.min&&splashSt.auth&&splashSt.dados) fecharSplash(); }
setTimeout(()=>splashPronto('min'),2300); setTimeout(fecharSplash,7000);


/* ---------- Instalação como aplicativo + atalhos ---------- */
const emApp=()=>!!ANDROID||matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
let promptInstall=null;
addEventListener('beforeinstallprompt',e=>{ e.preventDefault(); promptInstall=e; renderInstalar(); });
addEventListener('appinstalled',()=>{ promptInstall=null; renderInstalar(); toast('Aplicativo instalado!'); });
function abrirAjudaInstalar(){
  const ios=/iphone|ipad|ipod/i.test(navigator.userAgent);
  openModal(`<div class="modal-head"><h3>📲 Instalar o Cofre</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="pagar-com-note" style="display:block;line-height:1.6;">${ios
      ?'<b>iPhone/iPad (use o Safari):</b><br>1. Toque em Compartilhar (quadrado com seta).<br>2. Escolha <b>Adicionar à Tela de Início</b>.<br>3. Abra o Cofre pelo novo ícone.'
      :'<b>Android (use o Chrome):</b><br>1. Toque no menu ⋮ do navegador.<br>2. Escolha <b>Instalar app</b> (não "Adicionar à tela inicial", que cria só um atalho).<br>3. Abra o Cofre pelo novo ícone.'}
    <br><br>Se já tinha um ícone antigo na tela inicial, <b>apague-o antes</b> de instalar de novo.</div>`);
  document.getElementById('mClose').addEventListener('click',closeModal);
}
function instalar(){ if(promptInstall){ promptInstall.prompt(); promptInstall.userChoice.then(()=>{ promptInstall=null; renderInstalar(); }); } else abrirAjudaInstalar(); }
function renderInstalar(){
  const app=emApp(), st=document.getElementById('instStatus'), b=document.getElementById('btnInstalar'), ban=document.getElementById('instBanner');
  if(st) st.innerHTML=app?'✅ Você está usando o Cofre como aplicativo instalado.':'ℹ️ Você está no navegador. Instale para abrir em tela cheia, sem barra de endereço.';
  if(b) b.style.display=app?'none':'';
  if(ban){
    const mostra=!app&&matchMedia('(max-width:720px)').matches&&!sessionStorage.getItem('cofre_inst_x');
    ban.innerHTML=mostra?'<div class="inst"><span>📲 Instale o Cofre e abra em tela cheia</span><button id="instGo">Instalar</button><button id="instX" aria-label="Fechar">×</button></div>':'';
    if(mostra){ document.getElementById('instGo').addEventListener('click',instalar); document.getElementById('instX').addEventListener('click',()=>{ sessionStorage.setItem('cofre_inst_x','1'); renderInstalar(); }); }
  }
}
document.getElementById('btnInstalar').addEventListener('click',instalar);
renderInstalar();
function acaoURL(){
  const a=new URLSearchParams(location.search).get('acao'); if(!a) return;
  history.replaceState(null,'',location.pathname);
  if(a==='despesa') openDespesaModal(null,todayKey()); else if(a==='receita') openReceitaModal(null); else if(a==='voz') openIAModal(); else if(a==='conferir') openEntradaModal(); else if(a==='compartilhado') receberCompartilhado().catch(e=>{ console.error(e); toast('Não consegui abrir o que foi compartilhado.'); });
}

/* ---------- App Android (pasta android/): login pelo navegador, leitor de notificações, botão voltar ---------- */
/* O app Android abre este mesmo site e oferece a ponte window.CofreAndroid (ANDROID). As notificações lidas por ele
   chegam em users/{uid}/notificacoes; aqui elas viram itens de "A conferir" com as mesmas regras por banco.
   Isso roda em qualquer aparelho aberto e logado (celular ou computador). No navegador, nada muda. */
const PACOTE_ANDROID='io.github.genesisgns91.cofre';
const APK_URL='https://github.com/genesisgns91/financ-pessoais/releases/latest';
const cfgAndroid=()=>({apps:[],...(state.config?.leitorAndroid||{})});
function sincronizarAndroid(comApps){ // comApps: só depois que a config (meta/geral) chegou
  const u=auth.currentUser; if(!ANDROID||!u) return;
  const dados={uid:u.uid, refreshToken:u.refreshToken, apiKey:firebaseConfig.apiKey, projectId:firebaseConfig.projectId, site:location.origin+location.pathname};
  if(comApps) dados.apps=cfgAndroid().apps.map(a=>a.pacote);
  try{ ANDROID.configurar(JSON.stringify(dados)); }catch(e){ console.warn('ponte Android',e); }
}
let processandoNotif=false;
async function processarNotificacoesAndroid(){
  if(processandoNotif||!uid||!state.notificacoes.length) return;
  processandoNotif=true;
  try{
    const chaves=new Set([...state.entrada,...state.despesas,...state.receitas].map(x=>x.chave||x.importChave).filter(Boolean));
    const b=writeBatch(db); let novos=0;
    for(const it of state.notificacoes.slice(0,200)){
      b.delete(dref('notificacoes',it.id));
      const chave='a:'+it.id; if(chaves.has(chave)) continue;
      const texto=[it.app,it.title,it.text].filter(Boolean).join(' — ');
      const e=interpretarEntrada(texto,'notificação'+(it.app?' '+it.app:''));
      if(!(e.valor>0)) continue; // sem valor = aviso/propaganda do banco
      const dia=String(it.recebidoEm||'').slice(0,10);
      if(/^\d{4}-\d{2}-\d{2}$/.test(dia)&&!/\d{2}\/\d{2}/.test((it.title||'')+' '+(it.text||''))) e.data=dia;
      b.set(doc(col('entrada')),{...e,chave}); novos++;
    }
    await b.commit();
    if(novos) toast(`📥 ${novos} lançamento${novos>1?'s':''} novo${novos>1?'s':''} para conferir.`);
  }catch(err){ console.warn('notificações do Android',err); }
  finally{ processandoNotif=false; }
}
function renderConfigAndroid(){
  const el=document.getElementById('cfgAndroidBody'); if(!el) return;
  if(!ANDROID){
    el.innerHTML=`<div class="dash-hint">No celular Android, o <b>app do Cofre</b> lê sozinho as notificações dos bancos que você escolher e manda para "A conferir", sem nenhum outro app. Baixe o arquivo <b>Cofre.apk</b> em <a href="${APK_URL}" target="_blank" rel="noopener">Releases do projeto no GitHub</a>, instale e entre com a mesma conta. O passo a passo está em <b>android/README.md</b>.</div>`;
    return;
  }
  let st={}; try{ st=JSON.parse(ANDROID.status()); }catch(_){}
  const apps=cfgAndroid().apps, quando=t=>t?new Date(t).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'nunca';
  el.innerHTML=`<div class="cfg-item">
      <div class="name">${st.permissao?'✅ Acesso às notificações liberado':'⚠️ Falta liberar o acesso às notificações'}</div>
      ${st.permissao?'':`<div class="dash-hint" style="margin-top:6px">Toque em <b>Liberar acesso</b>, ative o <b>Cofre</b> e confirme. Se o Android avisar que é uma <b>configuração restrita</b>: toque em <b>Informações do app</b>, depois no menu <b>⋮</b> (canto de cima) → <b>Permitir configurações restritas</b>, e volte em Liberar acesso.</div>
      <div class="row-between" style="margin-top:8px;justify-content:flex-start;gap:8px;flex-wrap:wrap"><button class="btn btn-primary btn-sm" id="anPerm">Liberar acesso</button><button class="btn btn-ghost btn-sm" id="anInfo">Informações do app</button></div>`}
    </div>
    <div class="field full" style="margin-top:12px"><label>Apps que o Cofre acompanha</label>
      <div class="an-chips">${apps.length?apps.map((a,i)=>`<span class="an-chip">${esc(a.nome||a.pacote)}<button data-an-del="${i}" aria-label="Tirar ${esc(a.nome||'')}">×</button></span>`).join(''):'<div class="empty-msg">Nenhum app escolhido ainda.</div>'}</div></div>
    <div class="row-between" style="margin-top:10px;justify-content:flex-start;gap:8px;flex-wrap:wrap">
      <button class="btn btn-primary btn-sm" id="anEscolher">Escolher apps</button><button class="btn btn-ghost btn-sm" id="anTeste">Enviar teste</button></div>
    <div class="dash-hint" style="margin-top:10px">Última notificação lida: ${quando(st.ultimaLeitura)} • último envio: ${quando(st.ultimoEnvio)}${st.pendentes?` • ${st.pendentes} esperando internet`:''}${st.ultimoErro?`<br>⚠️ ${esc(st.ultimoErro)}`:''}<br>Só saem do aparelho as notificações com valor em R$ dos apps escolhidos. App Android versão ${esc(st.versao||'')}.</div>`;
  const $=i=>document.getElementById(i);
  if($('anPerm')) $('anPerm').addEventListener('click',()=>ANDROID.abrirPermissaoNotificacoes());
  if($('anInfo')) $('anInfo').addEventListener('click',()=>ANDROID.abrirInfoApp());
  $('anEscolher').addEventListener('click',abrirEscolhaApps);
  $('anTeste').addEventListener('click',()=>{ ANDROID.enviarTeste(); toast('Teste enviado. Em alguns segundos aparece em A conferir (pode descartar).'); setTimeout(renderConfigAndroid,4000); });
  el.querySelectorAll('[data-an-del]').forEach(b=>b.addEventListener('click',async()=>{ const n=apps.slice(); n.splice(+b.dataset.anDel,1); await setDoc(dref('meta','geral'),{leitorAndroid:{...cfgAndroid(),apps:n}},{merge:true}); }));
}
function abrirEscolhaApps(){
  let lista=[]; try{ lista=JSON.parse(ANDROID.listarApps()); }catch(_){}
  const sel=new Set(cfgAndroid().apps.map(a=>a.pacote));
  lista.sort((a,b)=>(sel.has(b.pacote)-sel.has(a.pacote))||a.nome.localeCompare(b.nome,'pt-BR'));
  openModal(`<div class="modal-head"><h3>Apps de banco</h3><button class="btn btn-icon" id="mClose">${svgIcon('x')}</button></div>
    <div class="dash-hint">Marque os apps de banco, cartão e carteira digital. O Cofre ignora as notificações de todos os outros.</div>
    <input id="anBusca" placeholder="Buscar app…" style="width:100%;margin:10px 0">
    <div class="an-lista">${lista.map(a=>`<label class="an-op"><input type="checkbox" value="${esc(a.pacote)}" data-nome="${esc(a.nome)}" ${sel.has(a.pacote)?'checked':''}><span>${esc(a.nome)}</span></label>`).join('')||'<div class="empty-msg">Não consegui listar os apps.</div>'}</div>
    <div class="modal-actions"><button class="btn btn-ghost" id="mCancel">Cancelar</button><button class="btn btn-primary" id="anSalvar">Salvar</button></div>`);
  const $=i=>document.getElementById(i);
  $('mClose').addEventListener('click',closeModal); $('mCancel').addEventListener('click',closeModal);
  $('anBusca').addEventListener('input',e=>{ const q=normalizar(e.target.value); modalBox.querySelectorAll('.an-op').forEach(l=>{ l.style.display=normalizar(l.textContent).includes(q)?'':'none'; }); });
  $('anSalvar').addEventListener('click',async()=>{
    const apps=[...modalBox.querySelectorAll('.an-op input:checked')].map(c=>({pacote:c.value,nome:c.dataset.nome}));
    await setDoc(dref('meta','geral'),{leitorAndroid:{...cfgAndroid(),apps}},{merge:true}); closeModal();
    toast(apps.length?`Pronto: ${apps.length} app${apps.length>1?'s':''} acompanhado${apps.length>1?'s':''}.`:'Nenhum app será lido.');
  });
}
/* Página aberta no navegador pelo app (?app-login=1): o Google não permite login dentro de apps com WebView,
   então a pessoa entra aqui e volta para o app levando só o token do Google (com um código de conferência). */
function paginaLoginApp(estado){
  const ov=document.createElement('div'); ov.className='app-login';
  ov.innerHTML=`<div class="app-login-box"><img src="icon-192.png" alt="" width="72" height="72"><h2>Entrar no app Cofre</h2>
    <p id="alMsg">Escolha sua conta Google. Depois você volta para o app.</p>
    <button class="btn btn-primary" id="alEntrar">Entrar com Google</button>
    <button class="btn btn-primary" id="alVoltar" style="display:none">Voltar para o app Cofre</button></div>`;
  document.body.appendChild(ov);
  const msg=t=>{ document.getElementById('alMsg').textContent=t; };
  const concluir=res=>{
    const c=res&&GoogleAuthProvider.credentialFromResult(res);
    if(!c||!c.idToken){ msg('Não recebi a confirmação do Google. Toque em Entrar de novo.'); return; }
    const url=`intent://login#Intent;scheme=cofre;package=${PACOTE_ANDROID};S.idToken=${encodeURIComponent(c.idToken)};S.estado=${encodeURIComponent(estado)};end`;
    const a=document.getElementById('alVoltar'); a.onclick=()=>{ location.href=url; }; a.style.display=''; document.getElementById('alEntrar').style.display='none';
    msg('Pronto! Se o app não abrir sozinho, toque no botão abaixo.'); location.href=url;
  };
  getRedirectResult(auth).then(r=>{ if(r) concluir(r); }).catch(e=>msg('Falha no login: '+(e.code||e.message)));
  document.getElementById('alEntrar').addEventListener('click',async()=>{
    const p=new GoogleAuthProvider(); p.setCustomParameters({prompt:'select_account'});
    try{ concluir(await signInWithPopup(auth,p)); }
    catch(e){ if(['auth/popup-blocked','auth/operation-not-supported-in-this-environment'].includes(e.code)) signInWithRedirect(auth,p);
      else if(e.code!=='auth/popup-closed-by-user') msg('Falha no login: '+(e.code||e.message)); }
  });
}
if(PARAMS_INICIO.has('app-login')&&!ANDROID) paginaLoginApp(PARAMS_INICIO.get('estado')||'');
if(ANDROID){
  window.cofreAndroidLogin=async()=>{
    const t=ANDROID.loginPendente(); if(!t) return;
    try{ await signInWithCredential(auth,GoogleAuthProvider.credential(t)); toast('Pronto, você entrou.'); }
    catch(e){ toast('Falha no login: '+(e.code||e.message)); }
  };
  window.cofreAndroidLogin();
  window.cofreAndroidVoltou=()=>renderConfigAndroid();
  window.cofreVoltar=()=>{ if(overlay.classList.contains('active')){ closeModal(); return true; } return false; };
  window.cofreAndroidTexto=t=>{ let n=0; const tentar=()=>{ if(uid) receberTexto(t).catch(e=>{ console.error(e); toast('Não consegui abrir o texto compartilhado.'); }); else if(n++<40) setTimeout(tentar,500); }; tentar(); };
}

openMonths.add(todayKey());
initDashboards();
renderDashboards();
