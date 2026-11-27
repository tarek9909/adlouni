import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { AREAS, useStaff, type Area, type Level } from '../../auth/session.ts';
import { defineAction, useAction } from '../../data/actions.ts';
import { api, type WithEtag } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useUrlState } from '../../lib/hooks.ts';
import { relative, cx } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Segmented, TextField } from '../../ui/fields.tsx';
import { Badge, Card, ErrorState, InlineAlert, PageHeader, Skeleton } from '../../ui/layout.tsx';
import { ConfirmDialog, Dialog } from '../../ui/overlay.tsx';
import { DataTable, type Column } from '../../ui/table.tsx';

interface StaffRow {
  id: number;
  name: string;
  email: string;
  role: 'owner' | 'staff';
  is_active: boolean;
  last_login_at: string | null;
}
interface StaffDetail extends StaffRow {
  updated_at: string;
  permissions: Partial<Record<Area, Level>>;
}
type Perms = Partial<Record<Area, Level | null>>;

const AREA_LABEL: Record<Area, string> = {
  orders: 'Orders',
  products: 'Products',
  catalog: 'Categories & sizes',
  content: 'Home page & info pages',
  promotions: 'Promotions',
  codes_loyalty: 'Codes & loyalty',
  customers: 'Customers',
  delivery: 'Delivery',
  reports: 'Overview & reports',
  assistant: 'Assistant',
};

const invite = defineAction({
  id: 'staff.invite',
  area: 'owner',
  level: 'edit',
  describe: (i: { name: string; email: string }) => `Invite ${i.name} (${i.email})`,
  run: (i: { name: string; email: string; role: 'owner' | 'staff'; permissions: Perms }) => api.post<StaffDetail>('/staff', i),
  invalidates: () => [qk.staff.all],
  success: (o) => `Invite sent to ${o.email}`,
});
const updateStaff = defineAction({
  id: 'staff.update',
  area: 'owner',
  level: 'edit',
  describe: (i: { id: number }) => `Update staff #${i.id}`,
  run: (i: { id: number; etag: string | null; patch: { name?: string; role?: 'owner' | 'staff'; isActive?: boolean; permissions?: Perms } }) => api.patch<StaffDetail>(`/staff/${i.id}`, i.patch, { ifMatch: i.etag }),
  invalidates: (i) => [qk.staff.all, qk.staff.detail(i.id)],
  success: () => 'Saved',
});

/** Owner only: staff list, invites, and the area-by-area permission matrix. */
export default function StaffPage() {
  const me = useStaff();
  const [f, setF] = useUrlState({ id: '' });
  const q = useQuery({ queryKey: qk.staff.all, queryFn: ({ signal }) => api.get<{ items: StaffRow[] }>('/staff', { signal }).then((r) => r.items), staleTime: 60_000 });
  const columns: Column<StaffRow>[] = [
    {
      key: 'name',
      header: 'Name',
      cell: (s) => (
        <span className="flex items-center gap-2">
          <span className="font-medium">{s.name}</span>
          {s.id === me.id && <span className="text-[12px] text-ink-3">(you)</span>}
        </span>
      ),
      mobile: 'title',
    },
    { key: 'email', header: 'Email', cell: (s) => s.email, mobile: 'meta' },
    { key: 'role', header: 'Role', cell: (s) => <Badge tone={s.role === 'owner' ? 'dark' : 'neutral'}>{s.role === 'owner' ? 'Owner' : 'Staff'}</Badge>, mobile: 'extra' },
    { key: 'active', header: 'Status', cell: (s) => (s.is_active ? <Badge tone="ok">Active</Badge> : <Badge>Deactivated</Badge>), mobile: 'extra' },
    { key: 'login', header: 'Last sign-in', cell: (s) => (s.last_login_at ? relative(s.last_login_at) : 'Never (invite pending)'), mobile: 'hide' },
  ];
  return (
    <>
      <PageHeader
        title="Staff"
        description="Each person signs in with their own email. Owners can do everything; staff only what you allow."
        actions={
          <Button icon={<Plus className="size-4" />} onClick={() => setF({ id: 'new' })}>
            Invite
          </Button>
        }
      />
      <Card padded={false}>
        <DataTable rows={q.data} columns={columns} rowKey={(s) => s.id} onRowClick={(s) => setF({ id: String(s.id) })} loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} />
      </Card>
      {f.id === 'new' && <InviteDialog onClose={() => setF({ id: '' })} />}
      {f.id && f.id !== 'new' && <EditDialog id={Number(f.id)} onClose={() => setF({ id: '' })} />}
    </>
  );
}

function Matrix({ perms, onChange, disabled }: { perms: Perms; onChange: (p: Perms) => void; disabled?: boolean }) {
  const me = useStaff();
  // the assistant row stays hidden until the assistant ships (plan section 13)
  const areas = AREAS.filter((a) => a !== 'assistant' || me.flags.assistant);
  return (
    <div className="divide-y divide-line rounded-sm border border-line">
      {areas.map((a) => (
        <div key={a} className={cx('flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between', disabled && 'opacity-60')}>
          <span className="text-sm font-medium">{AREA_LABEL[a]}</span>
          <Segmented
            ariaLabel={`${AREA_LABEL[a]} access`}
            value={perms[a] ?? 'none'}
            onChange={(v) => !disabled && onChange({ ...perms, [a]: v === 'none' ? null : v })}
            options={[
              { value: 'none', label: 'None' },
              { value: 'view', label: 'View' },
              { value: 'edit', label: 'Edit' },
            ]}
          />
        </div>
      ))}
    </div>
  );
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  const run = useAction(invite);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'owner' | 'staff'>('staff');
  const [perms, setPerms] = useState<Perms>({ orders: 'edit' });
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      size="lg"
      open
      onOpenChange={(o) => !o && onClose()}
      title="Invite a staff member"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={run.pending}
            onClick={async () => {
              setError(null);
              if (!name.trim()) return setError('Enter their name.');
              if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Enter a valid email.');
              if (await run.run({ name: name.trim(), email: email.trim(), role, permissions: role === 'owner' ? {} : perms }, { onFieldErrors: (i) => setError(i.map((x) => x.message).join(' ')) })) onClose();
            }}
          >
            Send invite
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <TextField label="Name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus />
        <TextField label="Email" type="email" value={email} maxLength={190} onChange={(e) => setEmail(e.target.value)} hint="They get a link to set their password (valid 7 days)." />
        <Segmented
          ariaLabel="Role"
          value={role}
          onChange={setRole}
          options={[
            { value: 'staff', label: 'Staff' },
            { value: 'owner', label: 'Owner' },
          ]}
        />
        {role === 'owner' ? <InlineAlert tone="warn">Owners can do everything, including settings and staff.</InlineAlert> : <Matrix perms={perms} onChange={setPerms} />}
      </div>
    </Dialog>
  );
}

function EditDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const me = useStaff();
  const q = useQuery({ queryKey: qk.staff.detail(id), queryFn: ({ signal }) => api.getWithEtag<StaffDetail>(`/staff/${id}`, { signal }) });
  return (
    <Dialog size="lg" open onOpenChange={(o) => !o && onClose()} title={q.data?.data.name ?? 'Staff member'}>
      {q.isLoading ? <Skeleton className="h-64" /> : q.error || !q.data ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <EditForm key={q.data.data.updated_at} data={q.data} self={me.id === id} onClose={onClose} />}
    </Dialog>
  );
}

function EditForm({ data, self, onClose }: { data: WithEtag<StaffDetail>; self: boolean; onClose: () => void }) {
  const s = data.data;
  const run = useAction(updateStaff);
  const [name, setName] = useState(s.name);
  const [role, setRole] = useState(s.role);
  const [perms, setPerms] = useState<Perms>(s.permissions);
  const [deactivate, setDeactivate] = useState(false);
  // send nulls for removed areas so the server's merge removes them
  const permPatch = (): Perms => {
    const out: Perms = { ...perms };
    for (const a of Object.keys(s.permissions) as Area[]) if (!perms[a]) out[a] = null;
    return out;
  };
  const dirty = name !== s.name || role !== s.role || JSON.stringify(perms) !== JSON.stringify(s.permissions);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px] text-ink-2">{s.email}</p>
      {!s.is_active && <InlineAlert tone="warn">Deactivated: they cannot sign in.</InlineAlert>}
      <TextField label="Name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium">Role</span>
        <Segmented
          ariaLabel="Role"
          value={role}
          onChange={setRole}
          options={[
            { value: 'staff', label: 'Staff' },
            { value: 'owner', label: 'Owner' },
          ]}
        />
        {self && role === 'staff' && s.role === 'owner' && <p className="text-[12px] text-warn">You are removing your own owner access. The store must keep at least one active owner.</p>}
      </div>
      {role === 'staff' && <Matrix perms={perms} onChange={setPerms} />}
      <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row">
        {!self && (
          <Button variant={s.is_active ? 'ghost' : 'outline'} className={s.is_active ? 'text-danger' : ''} onClick={() => (s.is_active ? setDeactivate(true) : run.run({ id: s.id, etag: data.etag, patch: { isActive: true } }))}>
            {s.is_active ? 'Deactivate' : 'Reactivate'}
          </Button>
        )}
        <div className="flex gap-2 sm:ml-auto">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button loading={run.pending} disabled={!dirty || !name.trim()} onClick={async () => (await run.run({ id: s.id, etag: data.etag, patch: { name: name.trim(), role, permissions: role === 'staff' ? permPatch() : undefined } })) && onClose()}>
            Save
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={deactivate}
        onOpenChange={setDeactivate}
        title={`Deactivate ${s.name}?`}
        description="They are signed out everywhere and cannot sign in. Their past work stays in the activity log."
        confirmLabel="Deactivate"
        danger
        onConfirm={() => run.run({ id: s.id, etag: data.etag, patch: { isActive: false } }).then(Boolean)}
      />
    </div>
  );
}
