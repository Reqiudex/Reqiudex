// Utilidades compartidas por recolectar.mjs, medios.mjs y texto.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIR = dirname(fileURLToPath(import.meta.url));
export const OUT = process.env.LINKEDIN_OUT || join(DIR, 'out');
export const RUTA_CONFIG = process.env.LINKEDIN_CONFIG || join(DIR, 'config.json');
export const RUTA_ESTADO = process.env.LINKEDIN_ESTADO || join(DIR, 'state', 'estado.json');
export const RUTA_PLAN = join(OUT, 'plan.json');

export function leerJSON(ruta, porDefecto) {
  if (!existsSync(ruta)) return porDefecto;
  return JSON.parse(readFileSync(ruta, 'utf8'));
}

export function escribirJSON(ruta, datos) {
  mkdirSync(dirname(ruta), { recursive: true });
  writeFileSync(ruta, JSON.stringify(datos, null, 2) + '\n', 'utf8');
}

export function cargarConfig() {
  const c = leerJSON(RUTA_CONFIG, null);
  if (!c) throw new Error(`No se encontró ${RUTA_CONFIG}`);
  return c;
}

export function cargarEstado() {
  const e = leerJSON(RUTA_ESTADO, {});
  return {
    publicados: e.publicados || {},
    resumidos: e.resumidos || {},
    ultima_ejecucion: e.ultima_ejecucion || null,
  };
}

export function slug(texto) {
  return String(texto)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'post';
}

/** Fecha en español, p. ej. "6 de diciembre de 2026" */
export function fechaES(fecha, zona = 'America/La_Paz') {
  return new Intl.DateTimeFormat('es-BO', {
    timeZone: zona, day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date(fecha));
}

/** Día de la semana en la zona dada (0 = domingo, 1 = lunes...) */
export function diaSemana(fecha, zona = 'America/La_Paz') {
  const nombre = new Intl.DateTimeFormat('en-US', { timeZone: zona, weekday: 'short' }).format(new Date(fecha));
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(nombre);
}

/** Semana ISO como "2026-W49" (en la zona dada) */
export function semanaISO(fecha, zona = 'America/La_Paz') {
  const partes = new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(fecha)).split('-').map(Number);
  const d = new Date(Date.UTC(partes[0], partes[1] - 1, partes[2]));
  const dia = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dia);
  const inicioAnio = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const semana = Math.ceil(((d - inicioAnio) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(semana).padStart(2, '0')}`;
}

export function contarEmojis(texto) {
  return (String(texto).match(/\p{Extended_Pictographic}/gu) || []).length;
}

export function contarHashtags(texto) {
  return (String(texto).match(/(^|\s)#[\p{L}\p{N}_]+/gu) || []).length;
}

/** Limpia Markdown/HTML de la descripción de un PR para usarla como contexto */
export function limpiarCuerpo(cuerpo, max = 1500) {
  if (!cuerpo) return '';
  return String(cuerpo)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/^#{1,6}\s.*$/gm, '')          // títulos de sección: no son contenido
    .replace(/^\s*[-*]\s+\[[ xX]\].*$/gm, '') // checklists de plantilla de PR
    .replace(/^\s*[*+]\s+/gm, '- ')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

export function log(...args) {
  console.log('[linkedin]', ...args);
}

/** Añade texto al resumen visible de la ejecución en GitHub Actions */
export function resumenActions(md) {
  const ruta = process.env.GITHUB_STEP_SUMMARY;
  if (ruta) appendFileSync(ruta, md + '\n');
}
