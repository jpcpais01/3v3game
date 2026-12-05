/** Vercel Function: WebSocket endpoint at /api/ws (see api/_lib/relay.js). */
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { attachRelay } from './_lib/relay.js';

const server = http.createServer((req, res) => {
  res.writeHead(426, { 'content-type': 'text/plain' });
  res.end('3v3 relay: connect with a WebSocket');
});
const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });
attachRelay(wss);

export default server;
