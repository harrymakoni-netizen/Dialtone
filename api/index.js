// Every /api request arrives here. See vercel.json. The code is in _src and is built into _dist.
import { liveApp } from "./_dist/live.js";

const app = liveApp(process.env);
export default { fetch: (request) => app(request) };
