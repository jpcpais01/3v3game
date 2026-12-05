/** Local dev: Vite + the same WebSocket relay on one port (npm run dev). */
import http from 'node:http';
import { createServer as createVite } from 'vite';
import { WebSocketServer } from 'ws';
import { attachRelay } from '../api/_lib/relay.js';

const port = Number(process.env.PORT || 5173);
const server = http.createServer();
const vite = await createVite({ server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
server.on('request', (req, res) => vite.middlewares(req, res));
const wss = new WebSocketServer({ noServer: true });
attachRelay(wss);
server.on('upgrade', (req, socket, head) => {
  if (req.url && req.url.startsWith('/api/ws')) wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});
server.listen(port, '0.0.0.0', () => console.log(`3v3 dev server on http://localhost:${port}`));
