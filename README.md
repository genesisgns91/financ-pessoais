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
css/acabamento.css  Ajustes finais: visual sóbrio, tela de abertura, logo
js/app.js           Todo o código do app (módulo ES): Firebase, telas, gráficos, IA
sw.js               Service worker: cache para abrir offline
manifest.json       Dados de instalação (nome, ícones, atalhos)
*.png               Ícones
tools/verificar.mjs Verificação básica (ver abaixo)
tools/dividir.mjs   Script usado uma vez para separar o index.html antigo em arquivos
```

Os três CSS são carregados nessa ordem, que é a mesma ordem em que estavam no arquivo original.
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
  no aparelho. A configuração fica no topo do `js/app.js`. Os dados ficam em coleções na raiz
  (`despesas`, `receitas`, `contas`, `cartoes`, `metas`, `meta/...`).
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
