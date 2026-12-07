// Divide o index.html "tudo em um" em css/*.css e js/app.js, sem alterar o conteúdo.
// Uso (uma vez, na raiz do repositório): node tools/dividir.mjs
// Pode ser rodado de novo sobre um index.html que voltou a ter <style> e <script type="module"> embutidos.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const ABRE_CSS = '<style>\n', FECHA_CSS = '</style>\n';
const ABRE_JS = '<script type="module">\n', FECHA_JS = '</script>\n';
// Pontos de corte do CSS (comentários que já existem no arquivo). A ordem dos arquivos preserva a cascata.
const PARTES_CSS = [
  { arquivo: 'css/base.css', inicio: null },
  { arquivo: 'css/redesign.css', inicio: '  /* ===== Redesign: paleta, layout fluido, sidebar, dashboards ===== */\n' },
  { arquivo: 'css/acabamento.css', inicio: '  /* ===== Ajuste: visual mais sóbrio (sem inclinações, brilhos e partículas) ===== */\n' },
];
const TAGS_CSS = PARTES_CSS.map(p => `<link rel="stylesheet" href="${p.arquivo}">\n`).join('');
const TAG_JS = '<script type="module" src="js/app.js"></script>\n';

function recortar(texto, abre, fecha, nome) {
  const i = texto.indexOf(abre);
  if (i < 0 || texto.indexOf(abre, i + 1) >= 0) throw new Error(`esperava exatamente um ${nome} embutido`);
  const f = texto.indexOf(fecha, i + abre.length);
  if (f < 0) throw new Error(`${nome} sem fechamento`);
  return { antes: texto.slice(0, i), conteudo: texto.slice(i + abre.length, f), depois: texto.slice(f + fecha.length) };
}

let html = readFileSync('index.html', 'utf8');

const css = recortar(html, ABRE_CSS, FECHA_CSS, '<style>');
const cortes = PARTES_CSS.map(p => p.inicio === null ? 0 : css.conteudo.indexOf(p.inicio));
if (cortes.some(c => c < 0)) throw new Error('marcador de seção do CSS não encontrado');
mkdirSync('css', { recursive: true });
PARTES_CSS.forEach((p, k) => writeFileSync(p.arquivo, css.conteudo.slice(cortes[k], cortes[k + 1] ?? css.conteudo.length)));
html = css.antes + TAGS_CSS + css.depois;

const js = recortar(html, ABRE_JS, FECHA_JS, '<script type="module">');
mkdirSync('js', { recursive: true });
writeFileSync('js/app.js', js.conteudo);
html = js.antes + TAG_JS + js.depois;

writeFileSync('index.html', html);
console.log('ok: index.html dividido em', PARTES_CSS.map(p => p.arquivo).join(', '), 'e js/app.js');
