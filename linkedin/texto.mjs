// Paso 3: redacta el texto de cada post (español, primera persona, 600–1000 caracteres,
// máx. 3 emojis, 3–5 hashtags, sin inventar datos).
// Si existe ANTHROPIC_API_KEY lo escribe Claude; si no, o si Claude falla las reglas, usa una plantilla.
import {
  cargarConfig, leerJSON, escribirJSON, RUTA_PLAN, OUT, fechaES, contarEmojis, contarHashtags, log,
} from './comun.mjs';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const config = cargarConfig();
const ZONA = config.zona_horaria || 'America/La_Paz';
const T = {
  modelo: 'claude-sonnet-5-5', min_caracteres: 600, max_caracteres: 1000, max_emojis: 3,
  hashtags_min: 3, hashtags_max: 5, hashtags_base: [], ...(config.texto || {}),
};
const plan = leerJSON(RUTA_PLAN, null);
if (!plan) { console.error('No existe out/plan.json; ejecuta antes recolectar.mjs'); process.exit(1); }
if (!plan.posts.length) { log('Nada que redactar.'); process.exit(0); }

const miles = (n) => new Intl.NumberFormat('es-BO').format(n || 0);

// ---------- Hashtags (3 a 5, sin repetir) ----------
function hashtagLenguaje(lenguaje) {
  if (!lenguaje) return null;
  const primero = lenguaje.split('·')[0].trim();
  const limpio = primero.replace(/\+\+/g, 'PlusPlus').replace(/#/g, 'Sharp').replace(/[^\p{L}\p{N}]/gu, '');
  return limpio ? `#${limpio}` : null;
}
function hashtags(post) {
  const porTipo = {
    aporte: ['#OpenSource', '#GitHub'],
    destacado: ['#GitHub', '#Programación'],
    release: ['#GitHub', '#Lanzamiento'],
    resumen: ['#GitHub', '#Programación'],
  }[post.tipo] || ['#GitHub'];
  const lista = [...porTipo, hashtagLenguaje(post.lenguaje), ...(T.hashtags_base || [])].filter(Boolean);
  const vistos = new Set();
  const unicos = lista.filter((h) => { const k = h.toLowerCase(); if (vistos.has(k)) return false; vistos.add(k); return true; });
  return unicos.slice(0, T.hashtags_max);
}

// ---------- Datos verificables que se le pasan a Claude / a la plantilla ----------
function hechos(post) {
  const h = {
    tipo_de_post: {
      aporte: 'Aporte open source: PR mío fusionado en un repositorio público de otra persona',
      destacado: 'PR destacado en uno de mis propios repositorios',
      release: 'Nueva versión (release) publicada en uno de mis repositorios',
      resumen: 'Resumen semanal de PRs fusionados en mis proyectos',
    }[post.tipo],
    autor: config.nombre,
    fecha: fechaES(post.fecha, ZONA),
  };
  if (post.repo) {
    h.repositorio = post.tipo === 'aporte' ? post.repo.full_name : post.repo.name;
    if (post.repo.description) h.descripcion_del_repositorio = post.repo.description;
    if (post.repo.private) h.repositorio_privado = true;
  }
  if (post.tipo === 'resumen') {
    h.total_cambios = post.total;
    h.proyectos = post.proyectos;
    h.cambios = post.items.map((i) => (i.titulo ? `${i.titulo}${i.repo ? ` (${i.repo})` : ''}` : 'cambio en un proyecto privado'));
  } else {
    h.titulo = post.titulo;
    if (post.numero) h.numero_pr = post.numero;
    if (post.tag) h.version = post.tag;
    if (post.cuerpo) h.descripcion_escrita_por_mi = post.cuerpo;
  }
  if (post.adiciones != null) {
    h.lineas_agregadas = post.adiciones;
    h.lineas_eliminadas = post.eliminaciones;
    h.archivos_modificados = post.archivos;
  }
  if (post.commits) h.commits = post.commits;
  if (post.lenguaje) h.lenguaje_principal = post.lenguaje;
  if (post.demo) h.demo_en_vivo = post.demo;
  return h;
}

// ---------- Validación ----------
function validar(texto) {
  const errores = [];
  const largo = [...texto].length;
  if (largo < T.min_caracteres) errores.push(`tiene ${largo} caracteres y el mínimo es ${T.min_caracteres}`);
  if (largo > T.max_caracteres) errores.push(`tiene ${largo} caracteres y el máximo es ${T.max_caracteres}`);
  const emojis = contarEmojis(texto);
  if (emojis > T.max_emojis) errores.push(`tiene ${emojis} emojis y el máximo es ${T.max_emojis}`);
  const tags = contarHashtags(texto);
  if (tags < T.hashtags_min || tags > T.hashtags_max) errores.push(`tiene ${tags} hashtags y deben ser entre ${T.hashtags_min} y ${T.hashtags_max}`);
  return errores;
}

/** Une cuerpo + enlace + hashtags en el orden final */
function ensamblar(cuerpo, post, tags) {
  const partes = [cuerpo.trim()];
  if (post.url) partes.push(post.url);
  else if (post.tipo === 'resumen') partes.push(`github.com/${config.usuario}`);
  partes.push(tags.join(' '));
  return partes.join('\n\n');
}

// ---------- Claude ----------
async function conClaude(post, tags) {
  const clave = process.env.ANTHROPIC_API_KEY;
  if (!clave) return null;
  const extra = ensamblar('', post, tags).length + 2;
  const minCuerpo = T.min_caracteres - extra + 40;
  const maxCuerpo = T.max_caracteres - extra - 40;
  const sistema = [
    'Escribes publicaciones de LinkedIn en español para un desarrollador full stack de Santa Cruz, Bolivia.',
    'Reglas estrictas:',
    '- Primera persona, tono profesional y cercano. Español neutro (sin voseo).',
    `- Escribe SOLO el cuerpo del post: entre ${minCuerpo} y ${maxCuerpo} caracteres.`,
    '- Sin enlaces y sin hashtags (se agregan después automáticamente).',
    `- Como máximo ${Math.max(0, T.max_emojis - 1)} emojis.`,
    '- No inventes nada: usa solo los datos que te doy. No inventes métricas, usuarios, clientes, impacto ni tecnologías que no aparezcan.',
    '- Si un dato no está, no lo menciones. No uses Markdown (nada de **, # ni listas con guiones); usa párrafos cortos.',
    '- Responde únicamente con el texto del post, sin comillas ni explicaciones.',
  ].join('\n');
  let mensajes = [{ role: 'user', content: `Datos del post (JSON):\n${JSON.stringify(hechos(post), null, 2)}` }];

  for (let intento = 1; intento <= 3; intento++) {
    try {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': clave, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: T.modelo_claude || T.modelo, max_tokens: 1200, system: sistema, messages: mensajes }),
      });
      if (!r.ok) { log(`Claude respondió ${r.status}: ${(await r.text()).slice(0, 200)}`); return null; }
      const datos = await r.json();
      let cuerpo = (datos.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
      cuerpo = cuerpo.replace(/https?:\/\/\S+/g, '').replace(/(^|\s)#[\p{L}\p{N}_]+/gu, '$1').replace(/\*\*/g, '').trim();
      const texto = ensamblar(cuerpo, post, tags);
      const errores = validar(texto);
      if (!errores.length) return texto;
      log(`Intento ${intento} de Claude no cumple: ${errores.join('; ')}`);
      mensajes = [...mensajes, { role: 'assistant', content: cuerpo },
        { role: 'user', content: `Corrígelo: el post completo ${errores.join('; ')}. Recuerda: el cuerpo debe tener entre ${minCuerpo} y ${maxCuerpo} caracteres. Devuelve solo el cuerpo corregido.` }];
    } catch (e) {
      log(`Error llamando a Claude: ${e.message}`);
      return null;
    }
  }
  return null;
}

// ---------- Plantilla (sin IA) ----------
function extracto(cuerpo, max) {
  if (!cuerpo) return '';
  const parrafos = cuerpo.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  // Lista con viñetas → una línea por elemento
  const comoLista = (p) => {
    const lineas = p.split('\n').map((l) => l.trim()).filter(Boolean);
    return lineas.length > 1 && lineas.every((l) => /^-\s+/.test(l))
      ? lineas.map((l) => l.replace(/^-\s+/, '▸ ')) : null;
  };
  const elegido = parrafos.find((p) => p.replace(/\s+/g, ' ').length > 30) || '';
  const lista = comoLista(elegido);
  if (lista) {
    const salida = [];
    for (const l of lista) { if ((salida.join('\n') + '\n' + l).length > max) break; salida.push(l); }
    return salida.join('\n');
  }
  const parrafo = elegido.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
  if (parrafo.length <= max) return parrafo;
  const corte = parrafo.slice(0, max);
  const punto = corte.lastIndexOf('. ');
  return punto > max * 0.5 ? corte.slice(0, punto + 1) : corte.replace(/\s+\S*$/, '') + '…';
}

const RELLENO = {
  aporte: [
    'Contribuir a proyectos de otras personas me obliga a leer código ajeno con calma, respetar sus convenciones y explicar bien cada decisión durante la revisión.',
    'Es una de las formas más honestas que conozco de seguir aprendiendo y de devolver algo a las herramientas que uso a diario.',
    'Gracias a quienes mantienen el proyecto por su tiempo y por la revisión.',
  ],
  destacado: [
    'Me gusta trabajar con cambios pequeños, revisados y bien descritos, para que el proyecto siga siendo fácil de mantener.',
    'Si te interesa el proyecto o tienes ideas para mejorarlo, te leo en los comentarios.',
  ],
  release: [
    'Publicar versiones con su historial de cambios me ayuda a ordenar el trabajo y a que cualquiera pueda seguir la evolución del proyecto.',
    'Cerrar una versión también me obliga a revisar lo pendiente, probar con calma y dejar claro qué cambió y por qué.',
    'Si lo usas o lo pruebas, cualquier comentario es bienvenido.',
  ],
  resumen: [
    'Prefiero avanzar con cambios pequeños y constantes: cada uno pasa por un pull request, se revisa y queda documentado.',
    'Así es más fácil volver atrás, entender por qué se hizo algo y mantener los proyectos sanos con el tiempo.',
    'Comparto este resumen para llevar un registro honesto del trabajo de cada semana.',
  ],
};
// Frases generales de cierre (sin datos) por si aún falta largo
const RELLENO_GENERAL = [
  'Sigo construyendo y compartiendo avances por aquí. Si trabajas en algo parecido, me encantará leer tu experiencia.',
  'Cada semana intento dejar mis proyectos un poco mejor que antes.',
];

function plantilla(post, tags) {
  const f = fechaES(post.fecha, ZONA);
  const stats = post.adiciones != null
    ? `En números: +${miles(post.adiciones)} / −${miles(post.eliminaciones)} líneas en ${miles(post.archivos)} archivo${post.archivos === 1 ? '' : 's'}${post.lenguaje ? `, con ${post.lenguaje}` : ''}.`
    : '';
  const desc = post.repo?.description ? ` (${post.repo.description.replace(/\.$/, '')})` : '';
  let partes;
  switch (post.tipo) {
    case 'aporte':
      partes = [
        `El ${f} se fusionó mi pull request en ${post.repo.full_name}${desc}, un proyecto open source. 🙌`,
        `El cambio: «${post.titulo}».`,
        extracto(post.cuerpo, 260),
        stats,
      ];
      break;
    case 'destacado':
      partes = [
        `Acabo de integrar una mejora en ${post.repo.name}${desc}. 🚀`,
        `«${post.titulo}»`,
        extracto(post.cuerpo, 280),
        stats,
        post.demo ? `Pueden verlo funcionando en ${post.demo}` : '',
      ];
      break;
    case 'release':
      partes = [
        `Publiqué una nueva versión de ${post.repo.name}${desc}: ${post.titulo}${post.tag && !post.titulo.includes(post.tag) ? ` (${post.tag})` : ''}. 📦`,
        extracto(post.cuerpo, 320),
        post.lenguaje ? `El proyecto está hecho principalmente con ${post.lenguaje}.` : '',
      ];
      break;
    case 'resumen': {
      const titulos = post.items.filter((i) => i.titulo).slice(0, 6).map((i) => `▸ ${i.titulo}${i.repo ? ` (${i.repo})` : ''}`);
      const ocultos = post.total - titulos.length;
      partes = [
        `Resumen de la semana: ${post.total} cambios fusionados en ${post.proyectos} proyecto${post.proyectos === 1 ? '' : 's'}. 💻`,
        titulos.join('\n') + (ocultos > 0 ? `\n▸ y ${ocultos} cambio${ocultos === 1 ? '' : 's'} más` : ''),
        stats.replace('En números:', 'En total:'),
      ];
      break;
    }
    default:
      partes = [post.titulo];
  }
  const base = partes.filter(Boolean);
  const relleno = [...(RELLENO[post.tipo] || []), ...RELLENO_GENERAL];
  let cuerpo = base.join('\n\n');
  let texto = ensamblar(cuerpo, post, tags);
  // Completa hasta el mínimo con frases generales (no agregan datos)
  while ([...texto].length < T.min_caracteres && relleno.length) {
    cuerpo += '\n\n' + relleno.shift();
    texto = ensamblar(cuerpo, post, tags);
  }
  // Si se pasa del máximo, recorta líneas del resumen o el extracto
  while ([...texto].length > T.max_caracteres) {
    const lineas = cuerpo.split('\n');
    const idx = lineas.findLastIndex((l) => l.startsWith('▸') && !l.startsWith('▸ y '));
    if (idx > 0) { lineas.splice(idx, 1); cuerpo = lineas.join('\n'); }
    else {
      const p = cuerpo.split('\n\n');
      const mayor = p.reduce((m, x, i) => (x.length > p[m].length ? i : m), 0);
      p[mayor] = p[mayor].slice(0, Math.max(40, p[mayor].length - ([...texto].length - T.max_caracteres) - 2)).replace(/\s+\S*$/, '') + '…';
      cuerpo = p.join('\n\n');
    }
    texto = ensamblar(cuerpo, post, tags);
  }
  return texto;
}

// Postiz guarda el contenido como HTML de su editor (un <p> por línea; <p></p> = línea vacía)
// y para LinkedIn lo convierte de vuelta a texto plano. Así se conservan saltos de línea y "&".
function aHtmlPostiz(texto) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return texto.split('\n').map((l) => (l.trim() ? `<p>${esc(l)}</p>` : '<p></p>')).join('');
}

// ---------- Ejecución ----------
for (const post of plan.posts) {
  const tags = hashtags(post);
  let texto = await conClaude(post, tags);
  post.texto_origen = texto ? 'claude' : 'plantilla';
  if (!texto) texto = plantilla(post, tags);
  const errores = validar(texto);
  if (errores.length) log(`Aviso en ${post.id}: ${errores.join('; ')}`);
  post.texto = texto;
  post.contenido_html = aHtmlPostiz(texto);
  if (post.slug) mkdirSync(join(OUT, post.slug), { recursive: true });
  if (post.slug) writeFileSync(join(OUT, post.slug, 'texto.txt'), texto + '\n', 'utf8');
  log(`Texto de ${post.id} (${post.texto_origen}, ${[...texto].length} caracteres, ${contarEmojis(texto)} emojis, ${contarHashtags(texto)} hashtags)`);
}
escribirJSON(RUTA_PLAN, plan);
