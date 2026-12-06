// Simula la API de GitHub para probar recolectar.mjs sin red ni token.
// Se carga con: node --import ./pruebas/mock_github.mjs recolectar.mjs
const hace = (dias) => new Date(Date.parse(process.env.AHORA || Date.now()) - dias * 86400000).toISOString();

const repos = {
  'Reqiudex/inventario': { private: false, language: 'TypeScript', description: 'Sistema de inventario para pymes' },
  'Reqiudex/api-tienda': { private: false, language: 'JavaScript', description: 'API REST de una tienda en línea' },
  'Reqiudex/cerice-web': { private: false, language: 'Astro', description: 'Sitio web de CERICE 360' },
  'Reqiudex/secreto-cliente': { private: true, language: 'PHP', description: 'Proyecto privado de un cliente' },
  'Reqiudex/pagina-amorcito': { private: false, language: 'HTML', description: '' },
  'otrapersona/libreria-x': { private: false, language: 'TypeScript', description: 'Librería de validación de formularios' },
  'otrapersona/privado': { private: true, language: 'Go', description: '' },
};

function repo(full) {
  const [owner, name] = full.split('/');
  const r = repos[full];
  return {
    full_name: full, name, owner: { login: owner }, private: r.private, archived: false, fork: false,
    html_url: `https://github.com/${full}`, description: r.description, language: r.language,
  };
}

const prs = [
  { repo: 'Reqiudex/inventario', number: 12, title: 'Exportación de reportes de stock a Excel con filtros por almacén y fecha', labels: ['linkedin'], add: 482, del: 37, files: 14, dias: 1,
    body: '## Qué hace\nAgrega la exportación de reportes de stock a Excel.\n\nSe pueden filtrar los datos por almacén y por rango de fechas antes de exportar, y el archivo incluye totales por categoría.\n\n- [x] Pruebas\n- [x] Documentación' },
  { repo: 'otrapersona/libreria-x', number: 45, title: 'Corrige la validación de correos con dominios de un solo carácter', labels: [], add: 23, del: 8, files: 3, dias: 2,
    body: 'La expresión regular rechazaba correos válidos como a@b.co. Ajusté el patrón y agregué casos de prueba.' },
  { repo: 'otrapersona/privado', number: 3, title: 'Cambio en repo privado ajeno', labels: [], add: 5, del: 1, files: 1, dias: 2, body: '' },
  { repo: 'Reqiudex/pagina-amorcito', number: 2, title: 'No debe aparecer', labels: ['linkedin'], add: 1, del: 1, files: 1, dias: 1, body: '' },
  { repo: 'Reqiudex/api-tienda', number: 7, title: 'Paginación en el listado de pedidos', labels: [], add: 120, del: 15, files: 5, dias: 3, body: '' },
  { repo: 'Reqiudex/cerice-web', number: 19, title: 'Nueva sección de servicios en la página de inicio', labels: [], add: 210, del: 40, files: 8, dias: 4, body: '' },
  { repo: 'Reqiudex/secreto-cliente', number: 4, title: 'Integración con la pasarela de pagos del cliente', labels: [], add: 300, del: 20, files: 9, dias: 5, body: '' },
  { repo: 'Reqiudex/api-tienda', number: 5, title: 'PR viejo fuera de la ventana', labels: [], add: 1, del: 1, files: 1, dias: 12, body: '' },
];

const releases = {
  'Reqiudex/inventario': [{ id: 9001, tag_name: 'v1.2.0', name: 'Inventario v1.2.0', draft: false, prerelease: false, dias: 1,
    body: 'Novedades:\n\n- Exportación de reportes a Excel\n- Mejoras de rendimiento en el listado de productos' }],
  'Reqiudex/api-tienda': [{ id: 9002, tag_name: 'v0.9.0-beta', name: 'Beta', draft: false, prerelease: true, dias: 1, body: '' }],
};

const responder = (datos, status = 200) => new Response(JSON.stringify(datos), { status, headers: { 'content-type': 'application/json' } });
const fetchReal = globalThis.fetch;

globalThis.fetch = async (url, opciones) => {
  const u = new URL(typeof url === 'string' ? url : url.url);
  if (u.hostname !== 'api.github.com') return fetchReal(url, opciones);
  const p = u.pathname;
  if (p === '/search/issues') {
    const items = prs.filter((x) => x.dias <= 7 + 1).map((x) => ({
      number: x.number, repository_url: `https://api.github.com/repos/${x.repo}`, title: x.title,
    }));
    return responder({ total_count: items.length, items });
  }
  if (p === '/user/repos') return responder(Object.keys(repos).filter((k) => k.startsWith('Reqiudex/')).map(repo));
  let m = p.match(/^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/);
  if (m) {
    const x = prs.find((y) => y.repo === m[1] && y.number === Number(m[2]));
    return responder({
      number: x.number, title: x.title, html_url: `https://github.com/${x.repo}/pull/${x.number}`,
      merged_at: hace(x.dias), additions: x.add, deletions: x.del, changed_files: x.files, commits: 3,
      body: x.body, labels: x.labels.map((name) => ({ name })),
    });
  }
  m = p.match(/^\/repos\/([^/]+\/[^/]+)\/releases$/);
  if (m) {
    return responder((releases[m[1]] || []).map((r) => ({ ...r, published_at: hace(r.dias), created_at: hace(r.dias),
      html_url: `https://github.com/${m[1]}/releases/tag/${r.tag_name}` })));
  }
  m = p.match(/^\/repos\/([^/]+\/[^/]+)$/);
  if (m && repos[m[1]]) return responder(repo(m[1]));
  return responder({ message: 'Not Found' }, 404);
};
