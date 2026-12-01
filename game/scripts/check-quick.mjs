// Usage: npm run check:quick -- <taskId>   (tests are named after their task ID)
import { spawnSync } from 'node:child_process';
const id = process.argv[2];
if (!id) { console.error('usage: npm run check:quick -- <taskId>'); process.exit(2); }
const run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit' }).status ?? 1;
const a = run('npx', ['vitest', 'run', '-t', id, '--passWithNoTests']);
const b = run('npx', ['playwright', 'test', '--reporter=line', '--trace', 'off', '--no-deps', '-g', id]);
process.exit(a || b);
