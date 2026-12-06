// Paso 2: genera la tarjeta 1200×627 de cada post y, si el repo tiene demo,
// una captura y un video MP4 (H.264, preset veryfast) de ~13 s recorriendo la página.
// Entrada/salida: linkedin/out/plan.json (añade post.medios y post.adjuntos)
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { cargarConfig, leerJSON, escribirJSON, RUTA_PLAN, OUT, DIR, fechaES, log } from './comun.mjs';

const config = cargarConfig();
const ZONA = config.zona_horaria || 'America/La_Paz';
const plan = leerJSON(RUTA_PLAN, null);
if (!plan) { console.error('No existe out/plan.json; ejecuta antes recolectar.mjs'); process.exit(1); }
if (!plan.posts.length) { log('Nada que generar.'); process.exit(0); }

const ETIQUETAS = {
  aporte: 'Aporte open source',
  destacado: 'Nuevo en mi proyecto',
  release: 'Nueva versión',
  resumen: 'Resumen semanal',
};

// ---------- Fuente Inter (empaquetada con @fontsource/inter, no depende del sistema) ----------
const require = createRequire(import.meta.url);
const dirFuentes = join(require.resolve('@fontsource/inter/package.json'), '..', 'files');
function bloqueFuentes() {
  const rangos = {
    latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
    'latin-ext': 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
  };
  const css = [];
  for (const peso of [400, 500, 600, 700, 800]) {
    for (const [sub, rango] of Object.entries(rangos)) {
      const archivo = join(dirFuentes, `inter-${sub}-${peso}-normal.woff2`);
      if (!existsSync(archivo)) continue;
      css.push(`  @font-face { font-family: 'InterKit'; font-weight: ${peso}; font-display: block; src: url('${pathToFileURL(archivo).href}') format('woff2'); unicode-range: ${rango}; }`);
    }
  }
  return css.join('\n');
}
const FUENTES = bloqueFuentes();
const PLANTILLA = readFileSync(join(DIR, 'plantillas', 'tarjeta.html'), 'utf8');

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const miles = (n) => new Intl.NumberFormat('es-BO').format(n || 0);

function datosTarjeta(post) {
  const d = [];
  if (post.tipo === 'release') {
    if (post.tag) d.push(`<span class="dato">${esc(post.tag)}</span>`);
  } else {
    if (post.tipo === 'resumen') {
      d.push(`<span class="dato">${post.total} cambios</span>`);
      d.push(`<span class="dato">${post.proyectos} proyecto${post.proyectos === 1 ? '' : 's'}</span>`);
    }
    if (post.adiciones != null) d.push(`<span class="dato"><span class="mas">+${miles(post.adiciones)}</span> / <span class="menos">−${miles(post.eliminaciones)}</span> líneas</span>`);
    if (post.archivos != null) d.push(`<span class="dato">${miles(post.archivos)} archivo${post.archivos === 1 ? '' : 's'}</span>`);
  }
  if (post.lenguaje) d.push(`<span class="dato">${esc(post.lenguaje)}</span>`);
  return d.join('');
}

function listaTarjeta(post) {
  if (post.tipo !== 'resumen') return '';
  const visibles = post.items.filter((i) => i.titulo).slice(0, 3);
  if (!visibles.length) return '';
  const resto = post.total - visibles.length;
  const filas = visibles.map((i) => `<div>${esc(i.titulo)}${i.repo ? ` · ${esc(i.repo)}` : ''}</div>`);
  if (resto > 0) filas.push(`<div>y ${resto} más</div>`);
  return `<div class="lista">${filas.join('')}</div>`;
}

function htmlTarjeta(post) {
  const repo = post.repo ? (post.tipo === 'aporte' ? post.repo.full_name : post.repo.name) : `Semana ${post.semana?.split('-W')[1] ?? ''}`;
  const titulo = post.titulo;
  const valores = {
    FUENTES,
    ETIQUETA: esc(ETIQUETAS[post.tipo] || post.tipo),
    REPO: esc(repo),
    TITULO: esc(titulo),
    LISTA: listaTarjeta(post),
    DATOS: datosTarjeta(post),
    NOMBRE: esc(config.nombre),
    USUARIO: esc(config.usuario),
    FECHA: esc(fechaES(post.fecha || Date.now(), ZONA)),
  };
  return PLANTILLA.replace(/\{\{(\w+)\}\}/g, (_, k) => valores[k] ?? '');
}

async function generarTarjeta(navegador, post, dirPost) {
  const rutaHtml = join(dirPost, 'tarjeta.html');
  writeFileSync(rutaHtml, htmlTarjeta(post), 'utf8');
  const pagina = await navegador.newPage({ viewport: { width: 1200, height: 627 }, deviceScaleFactor: 1 });
  await pagina.goto(pathToFileURL(rutaHtml).href);
  await pagina.evaluate(() => document.fonts.ready);
  let ajuste = await pagina.evaluate(() => window.ajustarTitulo());
  // Si aun así no entra, recorta con "…" (caso extremo de títulos muy largos)
  while (!ajuste.cabe) {
    ajuste = await pagina.evaluate(() => {
      const t = document.getElementById('titulo');
      const palabras = t.textContent.replace(/…$/, '').split(' ');
      palabras.pop();
      t.textContent = palabras.join(' ') + '…';
      return window.ajustarTitulo();
    });
  }
  const fuentesOk = await pagina.evaluate(() => document.fonts.check("800 58px 'InterKit'"));
  if (!fuentesOk) log('Aviso: la fuente Inter no cargó; se usará la del sistema.');
  const ruta = join(dirPost, 'tarjeta.png');
  await pagina.screenshot({ path: ruta, type: 'png' });
  await pagina.close();
  return ruta;
}

async function generarDemo(navegador, post, dirPost, rutaTarjeta) {
  const v = config.video || {};
  const ancho = v.ancho || 1280, alto = v.alto || 720;
  const total = v.segundos || 13;
  const intro = v.intro_tarjeta_segundos ?? 2.5;
  const dirGrab = join(dirPost, 'grabacion');
  mkdirSync(dirGrab, { recursive: true });

  const t0 = Date.now();
  const contexto = await navegador.newContext({
    viewport: { width: ancho, height: alto },
    recordVideo: v.activo === false ? undefined : { dir: dirGrab, size: { width: ancho, height: alto } },
    locale: 'es-BO',
  });
  const pagina = await contexto.newPage();
  let captura = null, video = null, inicioScroll = 0;
  try {
    await pagina.goto(post.demo, { waitUntil: 'load', timeout: 45000 });
    await pagina.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await pagina.waitForTimeout(1200);
    captura = join(dirPost, 'captura.png');
    await pagina.screenshot({ path: captura, type: 'png' });

    if (v.activo !== false) {
      inicioScroll = (Date.now() - t0) / 1000;
      const durScroll = Math.max(3, total - Math.max(0, intro));
      // Pausa breve arriba, recorrido suave y pausa breve al final
      await pagina.evaluate(async (ms) => {
        const espera = (t) => new Promise((r) => setTimeout(r, t));
        const altoTotal = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
        const destino = Math.max(0, Math.min(altoTotal - innerHeight, innerHeight * 4));
        await espera(700);
        const dur = ms - 1400;
        const inicio = performance.now();
        await new Promise((res) => {
          const paso = (ahora) => {
            const p = Math.min(1, (ahora - inicio) / dur);
            const suave = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
            window.scrollTo(0, destino * suave);
            if (p < 1) requestAnimationFrame(paso); else res();
          };
          requestAnimationFrame(paso);
        });
        await espera(700);
      }, durScroll * 1000);
    }
  } catch (e) {
    log(`Aviso: no se pudo grabar la demo ${post.demo}: ${e.message.split('\n')[0]}`);
  }
  const videoObj = pagina.video();
  await contexto.close();

  if (v.activo !== false && videoObj && inicioScroll > 0) {
    const webm = await videoObj.path();
    const salida = join(dirPost, 'video.mp4');
    const durScroll = Math.max(3, total - Math.max(0, intro));
    try {
      const conIntro = intro > 0;
      const entradas = [
        ...(conIntro ? ['-loop', '1', '-framerate', '30', '-t', String(intro), '-i', rutaTarjeta] : []),
        '-ss', String(Math.max(0, inicioScroll - 0.1)), '-t', String(durScroll), '-i', webm,
        '-f', 'lavfi', '-t', String(conIntro ? total : durScroll), '-i', 'anullsrc=r=44100:cl=stereo',
      ];
      const iv = conIntro ? 1 : 0; // índice de la grabación
      const filtro = (conIntro
        ? `[0:v]scale=${ancho}:-2,pad=${ancho}:${alto}:(ow-iw)/2:(oh-ih)/2:color=0x0a1324,setsar=1,fps=30,format=yuv420p[a];`
        : '') +
        `[${iv}:v]scale=${ancho}:${alto},setsar=1,fps=30,format=yuv420p[b];` +
        (conIntro ? '[a][b]concat=n=2:v=1:a=0[v]' : '[b]null[v]');
      execFileSync('ffmpeg', [
        '-y', '-loglevel', 'error',
        ...entradas,
        '-filter_complex', filtro,
        '-map', '[v]', '-map', `${iv + 1}:a`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '64k', '-shortest',
        '-movflags', '+faststart',
        salida,
      ], { stdio: 'inherit' });
      video = salida;
    } catch (e) {
      log(`Aviso: ffmpeg falló, el post irá sin video: ${e.message.split('\n')[0]}`);
    }
  }
  rmSync(dirGrab, { recursive: true, force: true });
  return { captura, video };
}

const navegador = await chromium.launch();
try {
  for (const post of plan.posts) {
    const dirPost = join(OUT, post.slug);
    mkdirSync(dirPost, { recursive: true });
    const tarjeta = await generarTarjeta(navegador, post, dirPost);
    let captura = null, video = null;
    if (post.demo) ({ captura, video } = await generarDemo(navegador, post, dirPost, tarjeta));
    post.medios = { tarjeta, captura, video };
    // LinkedIn: si hay video, un solo adjunto; si no, tarjeta (+ captura)
    post.adjuntos = video ? [video] : [tarjeta, captura].filter(Boolean);
    log(`Medios de ${post.id}: ${post.adjuntos.map((a) => a.replace(OUT + '/', '')).join(', ')}`);
  }
} finally {
  await navegador.close();
}
escribirJSON(RUTA_PLAN, plan);
