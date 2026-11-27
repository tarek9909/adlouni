/** One command for a fresh environment: migrations, then roles and users, then the seed. */
import { adminConnection, applyRoles, migrate } from './migrate.ts';
import { seed } from './seed.ts';

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required`);
  return v;
};

async function main() {
  const admin = need('DATABASE_ADMIN_URL');
  // a fresh server (for example a local MySQL) may not have the database yet
  const server = new URL(admin);
  const name = decodeURIComponent(server.pathname.slice(1)) || 'adlouni';
  server.pathname = '/';
  const conn = await adminConnection(server.toString());
  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${name.replace(/`/g, '')}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  await conn.end();
  const ran = await migrate(admin);
  console.log(ran.length ? `applied ${ran.length} migration(s)` : 'schema up to date');
  await applyRoles(admin, {
    api: need('DB_API_PASSWORD'),
    ro: need('DB_RO_PASSWORD'),
    migrator: need('DB_MIGRATOR_PASSWORD'),
    backup: need('DB_BACKUP_PASSWORD'),
  });
  console.log('roles and users ready');
  await seed({ ownerEmail: need('OWNER_EMAIL'), ownerPassword: need('OWNER_PASSWORD'), sampleData: process.env.NODE_ENV !== 'production' });
  console.log('seed done');
  const { closeDb } = await import('./index.ts');
  await closeDb();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
