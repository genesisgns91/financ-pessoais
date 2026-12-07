// Verificação básica do app, sem dependências. Rode na raiz do repositório:
//   node tools/verificar.mjs
// Para provar que a divisão não mudou nada, compare com um index.html antigo (tudo em um arquivo):
//   git show <commit-antigo>:index.html > /tmp/original.html
//   node tools/verificar.mjs --comparar /tmp/original.html
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const erros = [];
const ok = msg => console.log('  ok  ' + msg);
const falha = msg => { erros.push(msg); console.log('  ERRO ' + msg); };
const ler = f => readFileSync(f, 'utf8');
const local = u => !/^(https?:|data:|#|\/\/)/.test(u);

const html = ler('index.html');

// 1. Todo arquivo local citado no index.html existe
const citados = [...html.matchAll(/\b(?:href|src)="([^"$]+)"/g)].map(m => m[1].split(/[?#]/)[0]).filter(local);
for (const f of new Set(citados)) existsSync(f) ? ok(`index.html cita ${f}`) : falha(`index.html cita ${f}, que não existe`);

// 2. Sintaxe dos scripts (o app.js é módulo ES)
const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)].filter(m => local(m[1]));
for (const m of scripts) {
  const modulo = /type="module"/.test(m[0]);
  try {
    execFileSync(process.execPath, ['--check', ...(modulo ? ['--input-type=module'] : []), ...(modulo ? [] : [m[1]])],
      modulo ? { input: ler(m[1]), stdio: ['pipe', 'pipe', 'pipe'] } : { stdio: 'pipe' });
    ok(`sintaxe de ${m[1]}`);
  } catch (e) { falha(`sintaxe de ${m[1]}: ${String(e.stderr || e.message).trim().split('\n').slice(0, 5).join(' | ')}`); }
}
try { execFileSync(process.execPath, ['--check', 'sw.js'], { stdio: 'pipe' }); ok('sintaxe de sw.js'); }
catch (e) { falha('sintaxe de sw.js: ' + String(e.stderr).trim()); }

// 3. CSS com chaves balanceadas (pega cortes no meio de um bloco)
for (const f of citados.filter(f => f.endsWith('.css'))) {
  const t = ler(f).replace(/\/\*[\s\S]*?\*\//g, '');
  let n = 0, min = 0; for (const c of t) { if (c === '{') n++; if (c === '}') n--; min = Math.min(min, n); }
  n === 0 && min === 0 ? ok(`chaves balanceadas em ${f}`) : falha(`chaves desbalanceadas em ${f}`);
}

// 4. manifest.json válido e com ícones existentes
try {
  const man = JSON.parse(ler('manifest.json'));
  for (const i of man.icons || []) existsSync(i.src) ? ok(`manifest cita ${i.src}`) : falha(`manifest cita ${i.src}, que não existe`);
} catch (e) { falha('manifest.json inválido: ' + e.message); }

// 5. Service worker guarda no cache todo CSS/JS local, para o app abrir offline
const sw = ler('sw.js');
const lista = (sw.match(/\[([^\]]*)\]\.map/) || [])[1] || '';
const noCache = [...lista.matchAll(/'([^']+)'/g)].map(m => m[1]);
for (const f of noCache) if (f !== './' && !existsSync(f)) falha(`sw.js guarda ${f}, que não existe`);
for (const f of citados.filter(f => /\.(css|js)$/.test(f))) noCache.includes(f) ? ok(`sw.js guarda ${f}`) : falha(`sw.js não guarda ${f} (app abriria sem ele offline)`);
console.log('  ->  versão do cache: ' + ((sw.match(/const C='([^']+)'/) || [])[1] || '?') + ' (troque a cada atualização)');

// 6. Opcional: remonta o "tudo em um" e compara com um index.html original
const i = process.argv.indexOf('--comparar');
if (i > 0) {
  let junto = html;
  const links = [...html.matchAll(/<link rel="stylesheet" href="(css\/[^"]+)">\n/g)];
  if (links.length) {
    const bloco = links.map(m => m[0]).join('');
    junto = junto.replace(bloco, '<style>\n' + links.map(m => ler(m[1])).join('') + '</style>\n');
  }
  junto = junto.replace('<script type="module" src="js/app.js"></script>\n', () => '<script type="module">\n' + ler('js/app.js') + '</script>\n');
  junto === ler(process.argv[i + 1]) ? ok(`remontado é idêntico a ${process.argv[i + 1]}`) : falha(`remontado difere de ${process.argv[i + 1]}`);
}

console.log(erros.length ? `\n${erros.length} problema(s).` : '\nTudo certo.');
process.exit(erros.length ? 1 : 0);
