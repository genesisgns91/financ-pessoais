# Cofre — controle financeiro pessoal

Aplicativo (PWA) para celular e navegador para lançar despesas e receitas, acompanhar contas,
cartões, parcelamentos, metas e orçamento, com dashboards e lançamento por IA (texto, voz, foto,
PDF ou planilha). Pode ser instalado na tela inicial como aplicativo.

É HTML, CSS e JavaScript puros: **não há etapa de build** nem dependências para instalar.

## Estrutura

```
index.html          Estrutura da página (HTML) e carregamento dos arquivos abaixo
css/base.css        Estilos originais (componentes, formulários, modais, modo celular)
css/redesign.css    Redesign: paleta, layout, sidebar, dashboards, Início no celular
css/acabamento.css  Ajustes finais: visual sóbrio, tela de abertura, logo, telas novas
css/tema.css        Paleta (escuro e claro), botões e fontes: carregado por último
js/app.js           Todo o código do app (módulo ES): Firebase, telas, gráficos, IA
sw.js               Service worker: cache para abrir offline
manifest.json       Dados de instalação (nome, ícones, atalhos)
*.png               Ícones
tools/verificar.mjs Verificação básica (ver abaixo)
tools/dividir.mjs   Script usado uma vez para separar o index.html antigo em arquivos
android/            App Android (APK) que abre o site e lê notificações dos bancos (android/README.md)
worker/             Worker opcional da Cloudflare, caminho avançado para notificações (ver abaixo)
```

Os CSS são carregados nessa ordem; os três primeiros mantêm a ordem do arquivo original e o tema.css vem por último.
Ao adicionar estilos, coloque-os no fim de `css/acabamento.css` (ou crie um novo arquivo e
inclua-o no `index.html` **e** no `sw.js`).

### Mapa do `js/app.js`

O arquivo é dividido em seções marcadas com comentários `/* ---------- Nome ---------- */`:
estado em memória, helpers, seed inicial, listeners do Firestore, saldo, despesas, dashboards,
receitas, contas, cartões, configurações, modais, antecipação de parcelas, navegação,
login/backup, lançamento inteligente (IA), filtros, vencimentos, orçamento, gráficos,
transferências e metas, zona de perigo, voz/arquivos/chat, Início (mobile), abertura e instalação.
Procure pelo nome da seção para achar o trecho.

## Serviços externos

- **Firebase** (projeto `financ-pessoais`): login com Google e banco Firestore, com cache offline
  no aparelho. A configuração fica no topo do `js/app.js`. Os dados de cada pessoa ficam em
  `users/{uid}/...` (`despesas`, `receitas`, `contas`, `cartoes`, `metas`, `dividas`, `entrada`,
  `meta/geral`, `meta/ia`...).
- **IA**: o lançamento inteligente chama, em sequência, uma lista de Cloudflare Workers
  (`*.workers.dev`) definida no `js/app.js`; se um falhar, tenta o próximo.
- **Bibliotecas por CDN**: Chart.js (gráficos); Tesseract.js, pdf.js e SheetJS (leitura de foto,
  PDF e planilha, carregadas só quando usadas). O processamento de arquivos acontece no aparelho.

## Rodar localmente

O app precisa ser servido por HTTP (abrir o arquivo direto com `file://` não funciona por causa
dos módulos e do service worker). Na pasta do projeto:

```
npx serve .
# ou
python3 -m http.server 8000
```

Depois abra o endereço mostrado (ex.: http://localhost:8000). Para o login Google funcionar,
o domínio precisa estar autorizado no Firebase (Authentication → Settings → Authorized domains;
`localhost` já vem autorizado).

## Publicar uma atualização

1. Altere os arquivos.
2. Rode `node tools/verificar.mjs` (precisa só do Node 18+).
3. **Troque a versão do cache em `sw.js`** (`const C='cofre-v6'` → `cofre-v7` …). Sem isso, quem
   já instalou o app pode continuar vendo a versão antiga.
4. Envie os arquivos para o repositório/hospedagem.

## Verificação

`node tools/verificar.mjs` confere, sem instalar nada:

- se todo arquivo citado no `index.html` e no `manifest.json` existe;
- a sintaxe do `js/app.js` e do `sw.js`;
- se as chaves `{ }` de cada CSS estão balanceadas;
- se o `sw.js` guarda no cache todos os CSS/JS (para o app abrir offline).

A mesma verificação roda no GitHub a cada envio (aba **Actions**).

Para provar que a separação em arquivos não alterou nada, dá para remontar o "tudo em um" e
comparar com um `index.html` antigo:

```
git show <commit-antigo>:index.html > /tmp/original.html
node tools/verificar.mjs --comparar /tmp/original.html
```

## Compartilhar com o Cofre (Android)

Com o Cofre **instalado** pelo Chrome, ele aparece no menu **Compartilhar** do Android:

- **Texto** (notificação copiada, comprovante de Pix em texto): vai para **A conferir**. Sem valor
  em R$, abre o lançamento inteligente com o texto.
- **Print, foto ou PDF** (comprovante, fatura, planilha): abre o lançamento inteligente e lê o arquivo,
  como o botão 📎.
- **OFX ou CSV** (extrato ou fatura exportados pelo app do banco): abre a importação de extrato; é só
  escolher a conta ou o cartão.

Funciona pelo `share_target` do `manifest.json` e pelo `sw.js`, que guarda o que chegou e abre
`?acao=compartilhado`. Depois de atualizar, pode ser preciso reinstalar o app para o Android
registrar a opção de compartilhar. No iPhone, apps de navegador não aparecem no menu Compartilhar.

## Notificações do banco (Android)

O jeito recomendado é o **app Android do Cofre** (pasta `android/`): ele abre o mesmo site e lê sozinho
as notificações dos apps de banco que você escolher, mandando o texto para **A conferir**. Não precisa
de nenhum outro app nem de Cloudflare. Instalação e permissões: **[android/README.md](android/README.md)**.

### Avançado (opcional): Worker na Cloudflare + app de automação

Para quem prefere um app de automação (ex.: MacroDroid) ou usa iPhone. O app de automação lê a
notificação → manda só o texto para o seu **Worker** na Cloudflare → o Cofre, quando aberto e logado,
busca essa fila e coloca tudo em **A conferir**. O Worker não acessa o banco nem o Firebase; ele só
guarda os textos por até 30 dias. Cada pessoa tem o próprio código secreto. No app, fica em
Config → Entrada automática → "Avançado".

#### 1. Publicar o Worker (uma vez, pelo painel da Cloudflare)

1. Em **Storage & Databases → KV**, crie um namespace chamado `cofre-entrada`.
2. Em **Workers & Pages**, crie um Worker chamado `cofre-entrada` e publique o modelo "Hello World".
3. Clique em **Edit code**, apague tudo, cole o conteúdo de `worker/cofre-entrada.js` e publique.
4. No Worker, em **Settings → Bindings**, adicione um **KV namespace** com o nome de variável
   `ENTRADA` apontando para o namespace `cofre-entrada`. Publique de novo.
5. Anote o endereço do Worker (algo como `https://cofre-entrada.SEU-USUARIO.workers.dev`).

(Quem preferir o terminal: `cd worker`, coloque o id do KV no `wrangler.toml` e rode `npx wrangler deploy`.)

#### 2. Ligar no Cofre

Em **Config → Entrada automática → Avançado**: cole o endereço do Worker, toque em
**Salvar** e depois em **Gerar código secreto**. Toque em **Enviar teste**: em alguns segundos deve
aparecer "Compra de R$ 1,23 em TESTE DO COFRE" em **A conferir** (pode descartar). Copie o
**endereço para o MacroDroid**. Ele contém o código secreto; não compartilhe.

#### 3. Configurar o MacroDroid

1. Instale o **MacroDroid** pela Play Store e permita o **acesso às notificações** quando ele pedir.
   Nas configurações do Android, deixe o MacroDroid **sem restrição de bateria**.
2. **Adicionar macro → Gatilho: Notificação → Notificação recebida**. Selecione os apps de banco
   que quer acompanhar (ex.: Itaú, Caixa, PicPay, Mercado Pago, 99, Ticket, Bradesco). Conteúdo: qualquer.
3. **Ação: Requisição HTTP** (em Conectividade/Web):
   - Método: **POST**
   - URL: o endereço copiado do Cofre (termina em `/in?t=...`)
   - Corpo: texto. Use o botão de **texto mágico** (`...`) para inserir, nesta ordem, o **nome do
     app**, o **título** e o **texto** da notificação, separados por espaço.
4. Salve a macro. A partir daí, cada compra, Pix ou pagamento que gerar notificação vai aparecer
   em **A conferir** na próxima vez que você abrir o Cofre (ele também verifica a cada 2 minutos
   enquanto está aberto).

Dicas: crie **regras** em Config → Entrada automática para cada banco (ex.: texto contém "Ticket" →
cartão Ticket), assim o lançamento já chega com a conta ou o cartão certo. Notificações sem valor
em R$ (propaganda, avisos) são descartadas automaticamente.

### iPhone

O iOS não deixa nenhum app ler notificações de outros apps. Alternativas: automação **Transação**
do app Atalhos (compras com Apple Pay) ou **Mensagem** (SMS do banco), com a ação "Obter conteúdo
de URL" fazendo POST para o mesmo endereço; ou importar o extrato OFX/CSV em **A conferir**.
