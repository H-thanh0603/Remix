import { buildApiServer } from './server.js';

const port = Number(process.env.API_PORT ?? 4001);
const host = process.env.API_HOST ?? '0.0.0.0';

const { app } = await buildApiServer();
await app.listen({ port, host });
console.log(`[verseloom-api-gateway] listening on http://${host}:${port}`);
