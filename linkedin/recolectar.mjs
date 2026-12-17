// Paso 1: busca en GitHub los PRs fusionados y releases recientes y decide qué publicar.
// Salida: linkedin/out/plan.json
//
// Variables de entorno:
//   GH_PAT          token fine-grained de solo lectura (recomendado; ve repos privados)
//   GITHUB_TOKEN    respaldo si no hay GH_PAT (solo verá repos públicos)
//   FORZAR_RESUMEN  "1" para generar el resumen semanal aunque no sea lunes
//   AHORA           fecha ISO para pruebas (simula "ahora")
import {
  cargarConfig, cargarEstado, escribirJSON, RUTA_PLAN, OUT, slug, semanaISO, diaSemana,
  limpiarCuerpo, log, resumenActions,
} from './comun.mjs';
import { mkdirSync } from 'node:fs';

const config = cargarConfig();
const estado = cargarEstado();
const USUARIO = config.usuario;
const ZONA = config.zona_horaria || 'America/La_Paz';
const TOKEN = process.env.GH_PAT || process.env.GITHUB_TOKEN;
const AHORA = process.env.AHORA ? new Date(process.env.AHORA) : new Date();
const DESDE = new Date(AHORA.getTime() - (config.dias_atras ?? 7) * 86400000);
const API = 'https://api.github.com';

if (!TOKEN) {
  console.error('Falta GH_PAT (o GITHUB_TOKEN).');
  process.exit(1);
}
if (!process.env.GH_PAT) log('Aviso: sin GH_PAT; se usará GITHUB_TOKEN y solo se verán repos públicos.');

const ignorar = new Set((config.ignorar || []).map((r) => r.toLowerCase()));
const misCuentas = new Set([USUARIO, ...(config.mis_organizaciones || [])].map((x) => x.toLowerCase()));
const demos = Object.fromEntries(
  Object.entries(config.demos || {}).filter(([k]) => !k.startsWith('_')).map(([k, v]) => [k.toLowerCase(), v]),
);

async function gh(ruta, { opcional = false } = {}) {
  const url = ruta.startsWith('http') ? ruta : API + ruta;
  for (let intento = 1; intento <= 3; intento++) {
    const r = await fetch(url, {
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'reqiudex-linkedin-bot',
      },
    });
    if (r.ok) return { datos: await r.json(), link: r.headers.get('link') || '' };
    const limite = r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0';
    if ((limite || r.status === 429 || r.status >= 500) && intento < 3) {
      const espera = Number(r.headers.get('retry-after') || 0) * 1000 || 4000 * intento;
      log(`GitHub respondió ${r.status} en ${ruta}; reintento en ${espera / 1000}s`);
      await new Promise((res) => setTimeout(res, espera));
      continue;
    }
    if (opcional) return { datos: null, link: '' };
    throw new Error(`GitHub ${r.status} en ${ruta}: ${(await r.text()).slice(0, 300)}`);
  }
}

async function ghPaginado(ruta, max = 5) {
  let url = ruta, todo = [];
  for (let i = 0; i < max && url; i++) {
    const { datos, link } = await gh(url);
    const lista = Array.isArray(datos) ? datos : datos.items || [];
    todo = todo.concat(lista);
    const sig = link.match(/<([^>]+)>;\s*rel="next"/);
    url = sig ? sig[1] : null;
  }
  return todo;
}

const cacheRepos = new Map();
async function repoInfo(nombreCompleto) {
  if (!cacheRepos.has(nombreCompleto)) {
    const { datos } = await gh(`/repos/${nombreCompleto}`);
    cacheRepos.set(nombreCompleto, datos);
  }
  return cacheRepos.get(nombreCompleto);
}

function resumenRepo(r) {
  return {
    full_name: r.full_name,
    name: r.name,
    owner: r.owner.login,
    private: !!r.private,
    url: r.private ? null : r.html_url,
    description: r.description || '',
    language: r.language || '',
    fork: !!r.fork,
  };
}

const estaIgnorado = (r) => ignorar.has(r.name.toLowerCase()) || ignorar.has(r.full_name.toLowerCase());
const esMio = (r) => misCuentas.has(r.owner.login.toLowerCase());

// ---------- 1. PRs fusionados ----------
const fechaBusqueda = DESDE.toISOString().slice(0, 10);
const q = encodeURIComponent(`is:pr is:merged author:${USUARIO} merged:>=${fechaBusqueda}`);
const resultados = await ghPaginado(`/search/issues?q=${q}&per_page=100&sort=updated&order=desc`, 3);
log(`PRs fusionados encontrados desde ${fechaBusqueda}: ${resultados.length}`);

const prs = [];
for (const item of resultados) {
  const nombreRepo = item.repository_url.replace(`${API}/repos/`, '');
  const repo = await repoInfo(nombreRepo);
  if (estaIgnorado(repo)) { log(`Ignorado (lista ignorar): ${nombreRepo}#${item.number}`); continue; }
  const { datos: pr } = await gh(`/repos/${nombreRepo}/pulls/${item.number}`);
  if (!pr.merged_at || new Date(pr.merged_at) < DESDE) continue;
  prs.push({
    id: `pr:${nombreRepo}#${pr.number}`,
    repoRaw: repo,
    repo: resumenRepo(repo),
    numero: pr.number,
    titulo: pr.title,
    url: repo.private ? null : pr.html_url,
    fecha: pr.merged_at,
    adiciones: pr.additions,
    eliminaciones: pr.deletions,
    archivos: pr.changed_files,
    commits: pr.commits,
    lenguaje: repo.language || '',
    cuerpo: limpiarCuerpo(pr.body),
    etiquetas: (pr.labels || []).map((l) => l.name),
  });
}

// ---------- 2. Releases ----------
let repos;
try {
  // Con GH_PAT del usuario incluye sus repos privados
  repos = await ghPaginado(`/user/repos?affiliation=owner&per_page=100&sort=pushed`, 5);
} catch {
  // Con GITHUB_TOKEN este endpoint no está disponible: solo repos públicos
  repos = await ghPaginado(`/users/${USUARIO}/repos?type=owner&per_page=100&sort=pushed`, 5);
}
for (const org of config.mis_organizaciones || []) {
  repos = repos.concat(await ghPaginado(`/orgs/${org}/repos?per_page=100&sort=pushed`, 3));
}
repos = repos.filter((r) => !r.archived && !estaIgnorado(r));
log(`Repos propios revisados para releases: ${repos.length}`);

const releases = [];
for (const repo of repos) {
  cacheRepos.set(repo.full_name, repo);
  const { datos } = await gh(`/repos/${repo.full_name}/releases?per_page=10`, { opcional: true });
  for (const rel of datos || []) {
    if (rel.draft) continue;
    if (rel.prerelease && !config.releases?.incluir_prerelease) continue;
    const fecha = rel.published_at || rel.created_at;
    if (!fecha || new Date(fecha) < DESDE) continue;
    releases.push({
      id: `release:${repo.full_name}@${rel.id}`,
      tipo: 'release',
      repo: resumenRepo(repo),
      titulo: rel.name || rel.tag_name,
      tag: rel.tag_name,
      url: repo.private ? null : rel.html_url,
      fecha,
      lenguaje: repo.language || '',
      cuerpo: limpiarCuerpo(rel.body),
    });
  }
}

// ---------- 3. Clasificación ----------
const yaPublicado = (id) => Boolean(estado.publicados[id]);
const etiqueta = (config.etiqueta || 'linkedin').toLowerCase();
const individuales = [];
const paraResumen = [];

for (const p of prs) {
  const { repoRaw, ...pr } = p;
  if (!esMio(repoRaw)) {
    if (repoRaw.private) { log(`Omitido (repo privado ajeno): ${pr.id}`); continue; }
    individuales.push({ ...pr, tipo: 'aporte' });
  } else if (pr.etiquetas.some((e) => e.toLowerCase() === etiqueta)) {
    individuales.push({ ...pr, tipo: 'destacado', demo: demos[repoRaw.name.toLowerCase()] || null });
  } else {
    paraResumen.push(pr);
  }
}
individuales.push(...releases);

const prioridad = { release: 0, destacado: 1, aporte: 2, resumen: 3 };
let pendientes = individuales
  .filter((p) => !yaPublicado(p.id))
  .sort((a, b) => prioridad[a.tipo] - prioridad[b.tipo] || new Date(a.fecha) - new Date(b.fecha));

// Resumen semanal (lunes, o forzado)
const semana = semanaISO(AHORA, ZONA);
const idResumen = `resumen:${semana}`;
const diaResumen = config.resumen?.dia_semana ?? 1;
const tocaResumen = process.env.FORZAR_RESUMEN === '1' || diaSemana(AHORA, ZONA) === diaResumen;
const candidatosResumen = paraResumen.filter((p) => !estado.resumidos[p.id] && !yaPublicado(p.id));
const minimo = config.resumen?.minimo ?? 2;

if (tocaResumen && !yaPublicado(idResumen) && candidatosResumen.length >= minimo) {
  const proyectos = new Set(candidatosResumen.map((p) => p.repo.full_name));
  const mostrarPrivados = !!config.resumen?.mostrar_titulos_privados;
  pendientes.push({
    id: idResumen,
    tipo: 'resumen',
    titulo: `${candidatosResumen.length} cambios fusionados en ${proyectos.size} proyecto${proyectos.size === 1 ? '' : 's'}`,
    fecha: AHORA.toISOString(),
    semana,
    total: candidatosResumen.length,
    proyectos: proyectos.size,
    adiciones: candidatosResumen.reduce((s, p) => s + (p.adiciones || 0), 0),
    eliminaciones: candidatosResumen.reduce((s, p) => s + (p.eliminaciones || 0), 0),
    archivos: candidatosResumen.reduce((s, p) => s + (p.archivos || 0), 0),
    lenguaje: [...new Set(candidatosResumen.map((p) => p.lenguaje).filter(Boolean))].slice(0, 3).join(' · '),
    items: candidatosResumen.map((p) => ({
      id: p.id,
      repo: p.repo.private ? null : p.repo.name,
      privado: p.repo.private,
      titulo: p.repo.private && !mostrarPrivados ? null : p.titulo,
      url: p.url,
    })),
    repo: null,
  });
} else if (tocaResumen) {
  log(`Resumen semanal: no se genera (candidatos=${candidatosResumen.length}, mínimo=${minimo}, ya publicado=${yaPublicado(idResumen)})`);
}

const max = config.max_posts_por_ejecucion ?? 3;
const aplazados = pendientes.slice(max);
pendientes = pendientes.slice(0, max);
if (aplazados.length) log(`Se aplazan ${aplazados.length} post(s) para la próxima ejecución: ${aplazados.map((p) => p.id).join(', ')}`);

for (const p of pendientes) p.slug = `${p.tipo}-${slug(p.repo?.name || p.semana || '')}-${slug(p.titulo).slice(0, 30)}`;

mkdirSync(OUT, { recursive: true });
escribirJSON(RUTA_PLAN, {
  generado: new Date().toISOString(),
  desde: DESDE.toISOString(),
  usuario: USUARIO,
  posts: pendientes,
  aplazados: aplazados.map((p) => p.id),
});

log(`Plan: ${pendientes.length} post(s) → ${pendientes.map((p) => p.id).join(', ') || '(nada nuevo)'}`);
resumenActions(`### Plan de LinkedIn\n\n${pendientes.length ? pendientes.map((p) => `- **${p.tipo}** · ${p.id} · ${p.titulo}`).join('\n') : '_Nada nuevo para publicar._'}\n`);
