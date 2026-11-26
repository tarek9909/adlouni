// kysely-codegen does not know MySQL generated columns; mark them read-only so
// the type checker refuses any attempt to write them.
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../src/db/schema.ts', import.meta.url);
let src = readFileSync(file, 'utf8');
const generated = [['Stock', 'available', 'number']];
for (const [table, column, type] of generated) {
  const re = new RegExp(`(export interface ${table} \\{[^}]*?\\n  ${column}: )${type};`);
  if (!re.test(src)) throw new Error(`could not find ${table}.${column}`);
  src = src.replace(re, `$1ColumnType<${type}, never, never>;`);
}
writeFileSync(file, src);
console.log('marked generated columns read-only');
