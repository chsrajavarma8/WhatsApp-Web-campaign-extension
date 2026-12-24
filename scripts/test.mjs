// Runs tests with the built-in node:test runner.
//   node scripts/test.mjs        -> unit tests (tests/*.test.mjs)
//   node scripts/test.mjs e2e    -> browser tests (e2e/*.e2e.mjs, needs a build + Playwright Chromium)
// Lists the files explicitly because `node --test <dir>` and glob handling
// differ between Node 20, 22 and later, and between Windows and Linux shells.
import { readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const e2e = process.argv[2] === 'e2e';
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', e2e ? 'e2e' : 'tests');
const suffix = e2e ? '.e2e.mjs' : '.test.mjs';
const files = readdirSync(dir).filter((f) => f.endsWith(suffix)).sort().map((f) => join(dir, f));
const flags = e2e ? ['--test-concurrency=1', '--test-timeout=300000'] : [];
const { status } = spawnSync(process.execPath, ['--test', ...flags, ...files], { stdio: 'inherit' });
process.exit(status ?? 1);
