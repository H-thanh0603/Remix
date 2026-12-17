import { createMultiplayerServer } from './server.js';

const port = Number(process.env.MULTIPLAYER_PORT ?? 4002);
const host = process.env.MULTIPLAYER_HOST ?? '0.0.0.0';

const { server } = createMultiplayerServer();
server.listen(port, host, () => {
  console.log(`[verseloom-multiplayer-server] listening on ws://${host}:${port}`);
});
