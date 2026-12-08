import { readWorkerConfig, runForever } from './worker-runner';

// Entrypoint: `node dist/src/worker/main.js` (see package.json "start:worker").
const config = readWorkerConfig();
const controller = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => controller.abort());
console.log(`[worker] ${config.workerId} polling ${config.gatewayUrl} for ${config.types.join(', ')}`);
runForever(config, controller.signal).then(() => process.exit(0));
