import { createServer } from 'node:http';
import { createSocketServer } from './socket-server.js';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';
const origin = process.env.CLIENT_ORIGIN?.split(',').map(value => value.trim());
const httpServer = createServer();
createSocketServer(httpServer, { origin });
httpServer.listen(port, host, () => {
  console.log(`Сервер «Морского боя» слушает ${host}:${httpServer.address().port}`);
});