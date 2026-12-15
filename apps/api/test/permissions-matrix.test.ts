/**
 * Every admin endpoint against every kind of staff member: signed out, no areas, view or edit
 * on each area, and the owner. The expected answer comes from one table (EXPECT below); the
 * endpoint list comes from the source, so a new endpoint is checked without anyone adding it here.
 * Dummy ids are used, so an allowed call answers 404/400/422 and a refused one 401/403.
 */
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { AREAS, type Area } from '../src/types.ts';
import { app, createStaff, login, resetDb, type Admin } from './helpers.ts';
import { allRoutes } from './lib/routes.ts';

type Persona = { name: string; owner?: boolean; perms: Partial<Record<Area, 'view' | 'edit'>> };
const has = (p: Persona, a: Area, level: 'view' | 'edit') => p.owner || p.perms[a] === 'edit' || (level === 'view' && p.perms[a] === 'view');

/** Who may call what (admin paths, without /api/v1/admin). Mirrors BRD section 6 and products.ts / catalog.ts. */
function EXPECT(method: string, path: string, p: Persona): boolean {
  const lvl = method === 'GET' ? 'view' : 'edit';
  const top = path.split('/')[1]!;
  switch (top) {
    case 'auth':
      return true; // /auth/me: any signed-in staff member
    case 'assistant-connections':
      return true; // everyone sees and ends their own assistant connections; an owner sees everyone's
    case 'staff':
    case 'activity':
    case 'settings':
      return !!p.owner;
    case 'categories':
    case 'size-sets':
    case 'size-charts':
      // catalogue lists feed the product editor and the promotion and code pickers
      return method === 'GET' ? (['catalog', 'products', 'promotions', 'codes_loyalty'] as const).some((a) => has(p, a, 'view')) : has(p, 'catalog', 'edit');
    case 'products':
      if (method === 'GET' && path === '/products') return has(p, 'products', 'view') || has(p, 'promotions', 'view') || has(p, 'orders', 'view');
      if (method === 'GET' && path === '/products/:id') return has(p, 'products', 'view') || has(p, 'orders', 'edit');
      return has(p, 'products', lvl);
    case 'orders':
      return has(p, 'orders', lvl);
    case 'customers':
      return has(p, 'customers', lvl);
    case 'promotions':
      return has(p, 'promotions', lvl);
    case 'codes':
    case 'loyalty':
      return has(p, 'codes_loyalty', lvl);
    case 'delivery-areas':
      return has(p, 'delivery', lvl);
    case 'reports':
      return has(p, 'reports', 'view');
    case 'home-slides':
    case 'home-sections':
    case 'pages':
      return has(p, 'content', lvl);
    default:
      throw new Error(`no permission rule for ${method} ${path}: add one to EXPECT`);
  }
}

const PERSONAS: Persona[] = [
  { name: 'owner', owner: true, perms: {} },
  { name: 'no areas', perms: {} },
  ...AREAS.filter((a) => a !== 'assistant').flatMap((a) => [
    { name: `${a} view`, perms: { [a]: 'view' } as Persona['perms'] },
    { name: `${a} edit`, perms: { [a]: 'edit' } as Persona['perms'] },
  ]),
];

const ADMIN = '/api/v1/admin';
// auth routes are tested on their own (login, logout and reset change the session itself)
const routes = allRoutes().filter((r) => r.path.startsWith(ADMIN) && (!r.path.startsWith(`${ADMIN}/auth/`) || r.path === `${ADMIN}/auth/me`));
const concrete = (path: string) => path.replace(/:name/, 'sales').replace(/:\w+/g, '999999');
const H = { 'X-Requested-With': 'adlouni-admin', 'X-Test-Matrix': '1' };

const agents = new Map<string, Admin>();
beforeAll(async () => {
  await resetDb();
  for (const p of PERSONAS) {
    if (p.owner) agents.set(p.name, await login());
    else {
      const s = await createStaff(`m-${p.name.replace(/\W+/g, '-')}@x.test`, p.perms);
      agents.set(p.name, await login(s.email, s.password));
    }
  }
}, 120_000);

function call(agent: Admin['agent'] | ReturnType<typeof request>, method: string, url: string) {
  const m = method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
  return (agent as ReturnType<typeof request>)[m](url).set(H).send({});
}

describe('permission matrix', () => {
  it(`covers ${routes.length} admin endpoints`, () => {
    expect(routes.length).toBeGreaterThan(70);
  });

  it('signed out: every admin endpoint answers 401', async () => {
    const wrong: string[] = [];
    for (const r of routes) {
      const res = await call(request(app), r.method, concrete(r.path));
      if (res.status !== 401) wrong.push(`${r.method} ${r.path} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('writes without the CSRF header are refused, even for the owner', async () => {
    const owner = agents.get('owner')!;
    const wrong: string[] = [];
    for (const r of routes.filter((x) => x.method !== 'GET')) {
      const m = r.method.toLowerCase() as 'post';
      const res = await owner.agent[m](concrete(r.path)).set('X-Test-Matrix', '1').send({});
      if (res.status !== 403 || res.body?.error?.code !== 'csrf') wrong.push(`${r.method} ${r.path} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });

  for (const p of PERSONAS) {
    it(`${p.name}: allowed where the table says, refused (403) everywhere else`, async () => {
      const agent = agents.get(p.name)!.agent;
      const wrong: string[] = [];
      for (const r of routes) {
        const path = r.path.slice(ADMIN.length);
        const allowed = EXPECT(r.method, path, p);
        const res = await call(agent, r.method, concrete(r.path));
        if (res.status >= 500) wrong.push(`${r.method} ${path} → ${res.status} (server error)`);
        else if (allowed && (res.status === 401 || res.status === 403)) wrong.push(`${r.method} ${path} → ${res.status}, expected allowed`);
        else if (!allowed && res.status !== 403) wrong.push(`${r.method} ${path} → ${res.status}, expected 403`);
      }
      expect(wrong).toEqual([]);
    });
  }
});
