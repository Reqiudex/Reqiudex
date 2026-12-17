// Prueba de punta a punta SIN red y SIN tocar Postiz ni tu estado real:
//   GitHub simulado → plan → tarjetas/captura/video → textos → publicar en seco → 2.ª ejecución sin repetidos.
// Uso: cd linkedin && npm run prueba    (resultados en linkedin/pruebas/salida/)
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, '..');
const SALIDA = join(AQUI, 'salida');
rmSync(SALIDA, { recursive: true, force: true });
mkdirSync(SALIDA, { recursive: true });

const config = JSON.parse(readFileSync(join(RAIZ, 'config.json'), 'utf8'));
config.demos = { inventario: pathToFileURL(join(AQUI, 'demo.html')).href };
config.max_posts_por_ejecucion = 6;
const rutaConfig = join(SALIDA, 'config.prueba.json');
const rutaEstado = join(SALIDA, 'estado.prueba.json');
writeFileSync(rutaConfig, JSON.stringify(config, null, 2));
writeFileSync(rutaEstado, JSON.stringify({ publicados: {}, resumidos: {}, ultima_ejecucion: null }, null, 2));

const env = {
  ...process.env,
  LINKEDIN_CONFIG: rutaConfig,
  LINKEDIN_ESTADO: rutaEstado,
  LINKEDIN_OUT: join(SALIDA, 'out'),
  GH_PAT: 'token-falso',
  AHORA: '2026-12-07T14:00:00Z', // lunes → toca resumen semanal
  DRY_RUN: '1',
  DRY_RUN_MARCAR: '1',
  ANTHROPIC_API_KEY: '', // fuerza la plantilla
};
const correr = (cmd, args) => execFileSync(cmd, args, { cwd: RAIZ, env, stdio: 'inherit' });
const mock = ['--import', pathToFileURL(join(AQUI, 'mock_github.mjs')).href];

let fallos = 0;
const ok = (cond, msg) => { console.log(`${cond ? '✔' : '✘'} ${msg}`); if (!cond) fallos++; };

console.log('\n=== 1.ª ejecución ===');
correr('node', [...mock, 'recolectar.mjs']);
correr('node', ['medios.mjs']);
correr('node', ['texto.mjs']);
correr('bash', ['publicar.sh']);

const plan = JSON.parse(readFileSync(join(SALIDA, 'out', 'plan.json'), 'utf8'));
const ids = plan.posts.map((p) => p.id);
const tipos = Object.fromEntries(plan.posts.map((p) => [p.tipo, p]));
console.log('\n=== Comprobaciones ===');
ok(ids.includes('pr:otrapersona/libreria-x#45'), 'Aporte open source detectado');
ok(ids.includes('pr:Reqiudex/inventario#12'), 'PR con etiqueta linkedin detectado');
ok(ids.includes('release:Reqiudex/inventario@9001'), 'Release detectado');
ok(!ids.some((i) => i.includes('9002')), 'Prerelease omitido');
ok(!ids.some((i) => i.includes('pagina-amorcito')), 'Repo ignorado (pagina-amorcito) omitido');
ok(!ids.some((i) => i.includes('otrapersona/privado')), 'Repo privado ajeno omitido');
ok(!ids.some((i) => i.includes('#5')), 'PR fuera de la ventana de 7 días omitido');
ok(tipos.resumen?.total === 3 && tipos.resumen?.proyectos === 3, 'Resumen semanal con 3 cambios en 3 proyectos');
ok(tipos.resumen?.items.find((i) => i.privado)?.titulo === null, 'Título del repo privado oculto en el resumen');
ok(!JSON.stringify(plan).includes('github.com/Reqiudex/secreto-cliente'), 'Sin enlaces a repos privados');
ok(existsSync(tipos.destacado?.medios?.video || ''), 'Video MP4 generado para el repo con demo');
ok(tipos.destacado?.adjuntos?.length === 1, 'Con video: un solo adjunto');
ok(tipos.aporte?.adjuntos?.length === 1 && tipos.aporte.adjuntos[0].endsWith('tarjeta.png'), 'Sin demo: adjunta la tarjeta');
for (const p of plan.posts) {
  const largo = [...p.texto].length;
  const emojis = (p.texto.match(/\p{Extended_Pictographic}/gu) || []).length;
  const tags = (p.texto.match(/(^|\s)#[\p{L}\p{N}_]+/gu) || []).length;
  ok(largo >= 600 && largo <= 1000 && emojis <= 3 && tags >= 3 && tags <= 5,
    `Texto ${p.tipo}: ${largo} caracteres, ${emojis} emojis, ${tags} hashtags`);
}
if (existsSync('/usr/bin/ffprobe') || existsSync('/usr/local/bin/ffprobe')) {
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height:format=duration', '-of', 'json', tipos.destacado.medios.video]).toString());
  const v = info.streams.find((s) => s.codec_name === 'h264');
  ok(!!v && Math.abs(Number(info.format.duration) - 13) < 1, `Video H.264 ${v?.width}×${v?.height}, ${Number(info.format.duration).toFixed(1)} s`);
}

console.log('\n=== 2.ª ejecución (no debe repetir nada) ===');
correr('node', [...mock, 'recolectar.mjs']);
const plan2 = JSON.parse(readFileSync(join(SALIDA, 'out', 'plan.json'), 'utf8'));
ok(plan2.posts.length === 0, `Segunda ejecución: ${plan2.posts.length} posts nuevos`);

// ---------- 3. publicar.sh con el CLI real de Postiz contra un Postiz simulado ----------
let tienePostiz = true;
try { execFileSync('bash', ['-c', 'command -v postiz'], { stdio: 'ignore' }); } catch { tienePostiz = false; }
if (!tienePostiz) {
  console.log('\n(Se omite la prueba con el CLI de Postiz: instálalo con `npm i -g postiz` para incluirla.)');
} else {
  console.log('\n=== Publicar con el CLI real de Postiz contra un Postiz simulado ===');
  const { iniciarMockPostiz } = await import('./mock_postiz.mjs');
  const { servidor, registro, puerto } = await iniciarMockPostiz();
  // Rehace el plan de la 1.ª ejecución con un estado vacío
  writeFileSync(rutaEstado, JSON.stringify({ publicados: {}, resumidos: {}, ultima_ejecucion: null }, null, 2));
  correr('node', [...mock, 'recolectar.mjs']);
  correr('node', ['medios.mjs']);
  correr('node', ['texto.mjs']);
  const envReal = { ...env, DRY_RUN: '0', DRY_RUN_MARCAR: '0',
    POSTIZ_API_KEY: 'clave-de-prueba', POSTIZ_API_URL: `http://127.0.0.1:${puerto}`, POSTIZ_LINKEDIN_ID: 'li-123' };
  // publicar.sh se ejecuta en segundo plano para que este proceso pueda atender al servidor simulado
  const { spawn } = await import('node:child_process');
  await new Promise((resolve, reject) => {
    const hijo = spawn('bash', ['publicar.sh'], { cwd: RAIZ, env: envReal, stdio: 'inherit' });
    hijo.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`publicar.sh salió con ${c}`))));
  });
  servidor.close();
  const planR = JSON.parse(readFileSync(join(SALIDA, 'out', 'plan.json'), 'utf8'));
  ok(registro.posts.length === planR.posts.length, `Postiz recibió ${registro.posts.length} post(s)`);
  ok(registro.posts.every((p) => p.type === 'draft'), 'Todos como borrador (-t draft)');
  ok(registro.posts.every((p) => p.posts[0].settings.__type === 'linkedin'), 'settings.__type = linkedin');
  const rutas = registro.posts.flatMap((p) => p.posts[0].value[0].image.map((i) => i.path));
  ok(rutas.length > 0 && rutas.every((r) => r.startsWith('https://postiz.ejemplo/uploads/')), 'Adjuntos con el .path devuelto por Postiz (no rutas locales)');
  const conVideo = registro.posts.find((p) => p.posts[0].value[0].image.some((i) => i.path.endsWith('.mp4')));
  ok(conVideo && conVideo.posts[0].value[0].image.length === 1, 'Post con video lleva un solo adjunto');
  ok(registro.posts.every((p) => p.posts[0].value[0].content.startsWith('<p>')), 'Contenido en párrafos HTML de Postiz');
  ok([...registro.auth].includes('clave-de-prueba'), 'El CLI envió la API key');
  const est = JSON.parse(readFileSync(rutaEstado, 'utf8'));
  ok(Object.values(est.publicados).every((v) => v.postiz.startsWith('post-')), 'Estado guarda el ID de Postiz');
}

console.log(fallos ? `\n${fallos} comprobación(es) fallaron.` : '\nTodo OK. Revisa las imágenes y videos en pruebas/salida/out/');
process.exit(fallos ? 1 : 0);
