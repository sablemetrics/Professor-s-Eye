import { buildServer } from './app';
import { prepareDataFolder } from './dataMigration';

/** `npm start -w server`: Professor's Eye's server on its own (development: the web app on Vite proxies to it). */
const PORT = Number(process.env.PORT ?? 3002);
prepareDataFolder(); // the shared save folder, and the one-time move into it
const app = buildServer({ logger: true, web: true });
await app.listen({ port: PORT, host: '127.0.0.1' });
console.log(`Professor's Eye: http://127.0.0.1:${PORT}/`);
