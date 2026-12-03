// Creates the Cloudflare resources the Worker binds to (queues, R2 bucket) if they
// do not exist yet, so the first deploy from Cloudflare Workers Builds succeeds
// without manual setup. Safe to run on every deploy: "already exists" is success.
// The D1 database is not created here: its id must be in apps/worker/wrangler.toml.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const workerDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'worker');
const steps = [
  ['queues', 'create', 'equity-radar-jobs'],
  ['queues', 'create', 'equity-radar-dlq'],
  ['r2', 'bucket', 'create', 'equity-radar-data'],
];

for (const args of steps) {
  const r = spawnSync('npx', ['wrangler', ...args], { cwd: workerDir, encoding: 'utf8' });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const label = args.join(' ');
  if (r.status === 0) console.log(`✓ ${label}: created`);
  else if (/already (exists|taken|in use)|already own/i.test(out)) console.log(`✓ ${label}: already exists`);
  else {
    // Do not stop the deploy: if the resource is really missing, `wrangler deploy` reports it.
    console.warn(`! ${label}: could not create (exit ${r.status}). Output:\n${out.trim().split('\n').slice(-8).join('\n')}`);
  }
}
