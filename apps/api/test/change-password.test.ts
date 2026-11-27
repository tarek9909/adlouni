import { beforeEach, describe, expect, it } from 'vitest';
import { login, OWNER, resetDb, rootQuery } from './helpers.ts';

beforeEach(resetDb);

/** An approved assistant app (as claude.ai makes through the OAuth sign-in) with one live access token. */
async function connectApp(staffId: number) {
  await rootQuery(`INSERT INTO oauth_clients (client_id, info_json) VALUES ('test-client', '{}')`);
  await rootQuery(`INSERT INTO oauth_connections (client_id, staff_id, client_name) VALUES ('test-client', ?, 'Claude')`, [staffId]);
  const [c] = await rootQuery('SELECT id FROM oauth_connections ORDER BY id DESC LIMIT 1');
  await rootQuery(`INSERT INTO oauth_tokens (token_hash, connection_id, kind, expires_at) VALUES (UNHEX(SHA2('t', 256)), ?, 'access', DATE_ADD(NOW(3), INTERVAL 1 HOUR))`, [c!.id]);
  return Number(c!.id);
}

describe('change password (account menu)', () => {
  it('needs the current password and a valid new one', async () => {
    const a = await login();
    const wrong = await a.post('/auth/password', { currentPassword: 'not-my-password', newPassword: 'Brand-New-Pass-1' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('wrong_password');
    const short = await a.post('/auth/password', { currentPassword: OWNER.password, newPassword: 'short' });
    expect(short.status).toBe(400);
    const same = await a.post('/auth/password', { currentPassword: OWNER.password, newPassword: OWNER.password });
    expect(same.body.error.code).toBe('same_password');
    // nothing changed: the old password still signs in
    await login();
  });

  it('changes it, keeps this session, signs out the others and ends assistant connections', async () => {
    const here = await login();
    const elsewhere = await login();
    const me = (await here.get('/auth/me')).body as { id: number };
    const conn = await connectApp(me.id);

    const r = await here.post('/auth/password', { currentPassword: OWNER.password, newPassword: 'Brand-New-Pass-1' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, assistantConnectionsEnded: 1 });

    expect((await here.get('/auth/me')).status).toBe(200);
    expect((await elsewhere.get('/auth/me')).status).toBe(401);
    await expect(login()).rejects.toThrow(/login failed 401/);
    await login(OWNER.email, 'Brand-New-Pass-1');

    const [k] = await rootQuery('SELECT revoked_at FROM oauth_connections WHERE id = ?', [conn]);
    expect(k!.revoked_at).not.toBeNull();
    expect(await rootQuery('SELECT 1 FROM oauth_tokens WHERE connection_id = ?', [conn])).toHaveLength(0);
    const log = await rootQuery(`SELECT action FROM activity_log WHERE entity IN ('staff', 'assistant_connection') AND action IN ('password_change', 'revoke')`);
    expect(log.map((l) => l.action).sort()).toEqual(['password_change', 'revoke']);
  });

  it('needs a signed-in session', async () => {
    const { default: request } = await import('supertest');
    const { app } = await import('./helpers.ts');
    const r = await request(app).post('/api/v1/admin/auth/password').set('X-Requested-With', 'adlouni-admin').send({ currentPassword: 'x', newPassword: 'Brand-New-Pass-1' });
    expect(r.status).toBe(401);
  });
});
