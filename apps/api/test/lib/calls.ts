import { tmpdir } from 'node:os';
import { join } from 'node:path';
/** Every request the tests made, one JSON line each (see helpers.ts); one file per test database, so parallel runs on other databases don't mix. */
export const CALLS_FILE = join(tmpdir(), `adlouni-api-calls-${process.env.TEST_DB_PORT ?? '33062'}.jsonl`);
