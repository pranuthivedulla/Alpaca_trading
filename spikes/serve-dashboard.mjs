// Local preview of the dashboard. Set DASHBOARD_DATA to a folder to preview other data.
import http from 'node:http';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const { default: handler } = await import('../api/index.js');
const port = Number(process.env.PORT || 4310);
http.createServer(handler).listen(port, '127.0.0.1', () => console.log(`Dashboard on http://localhost:${port}`));
