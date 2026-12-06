// Servidor que imita la API pública de un Postiz autoalojado (backend bajo /api).
// Sirve para probar publicar.sh con el CLI real de Postiz sin tocar tu instancia.
import { createServer } from 'node:http';

export function iniciarMockPostiz() {
  const registro = { subidas: [], posts: [], auth: new Set() };
  const servidor = createServer((req, res) => {
    let cuerpo = [];
    req.on('data', (c) => cuerpo.push(c));
    req.on('end', () => {
      cuerpo = Buffer.concat(cuerpo);
      registro.auth.add(req.headers.authorization || '');
      const json = (datos, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(datos)); };
      const u = new URL(req.url, 'http://x');
      // Como Postiz en Docker: el frontend responde HTML fuera de /api
      if (!u.pathname.startsWith('/api/')) { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('<html>404</html>'); }
      const ruta = u.pathname.slice(4);
      if (req.method === 'GET' && ruta === '/public/v1/integrations') {
        return json([{ id: 'li-123', name: 'Jorge Luciano Ortubé Flores', identifier: 'linkedin', disabled: false }]);
      }
      if (req.method === 'POST' && ruta === '/public/v1/upload') {
        const nombre = (cuerpo.toString('latin1').match(/filename="([^"]+)"/) || [])[1] || 'archivo';
        const item = { id: `m${registro.subidas.length + 1}`, name: nombre, path: `https://postiz.ejemplo/uploads/2026/12/${nombre}`, bytes: cuerpo.length };
        registro.subidas.push(item);
        return json(item);
      }
      if (req.method === 'POST' && ruta === '/public/v1/posts') {
        const datos = JSON.parse(cuerpo.toString('utf8'));
        registro.posts.push(datos);
        return json([{ postId: `post-${registro.posts.length}`, integration: datos.posts[0].integration.id }]);
      }
      json({ message: 'no encontrado' }, 404);
    });
  });
  return new Promise((resolve) => servidor.listen(0, '127.0.0.1', () => resolve({ servidor, registro, puerto: servidor.address().port })));
}
