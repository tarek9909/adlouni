import { useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { can, useStaff } from '../../auth/session.ts';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useSizeCharts, useSizeSets, type SizeChart, type SizeSet } from '../../domain/catalog.ts';
import { SortableList } from '../../domain/Sortable.tsx';
import { Button, IconButton } from '../../ui/button.tsx';
import { Field, TextArea, TextField, TextInput } from '../../ui/fields.tsx';
import { Card, EmptyState, ErrorState, InlineAlert, PageHeader, Skeleton } from '../../ui/layout.tsx';
import { Dialog } from '../../ui/overlay.tsx';

const setKeys = () => [qk.sizeSets, qk.products.all];

const createSet = defineAction({
  id: 'catalog.createSizeSet',
  area: 'catalog',
  level: 'edit',
  describe: (i: { name: string; sizes: string[] }) => `Create size set ${i.name} (${i.sizes.join(', ')})`,
  run: (i: { name: string; sizes: string[] }) => api.post<SizeSet>('/size-sets', i),
  invalidates: () => setKeys(),
  success: (o) => `${o.name} created`,
});
const renameSet = defineAction({
  id: 'catalog.renameSizeSet',
  area: 'catalog',
  level: 'edit',
  describe: (i: { id: number; name: string }) => `Rename size set to ${i.name}`,
  run: (i: { id: number; name: string }) => api.patch<SizeSet>(`/size-sets/${i.id}`, { name: i.name }),
  invalidates: () => setKeys(),
  success: () => 'Renamed',
});
const addSize = defineAction({
  id: 'catalog.addSize',
  area: 'catalog',
  level: 'edit',
  describe: (i: { id: number; label: string }) => `Add size ${i.label}`,
  run: (i: { id: number; label: string }) => api.post<SizeSet>(`/size-sets/${i.id}/sizes`, { label: i.label }),
  invalidates: () => setKeys(),
  success: (_o, i) => `${i.label} added`,
});
const renameSize = defineAction({
  id: 'catalog.renameSize',
  area: 'catalog',
  level: 'edit',
  describe: (i: { id: number; sizeId: number; label: string }) => `Rename size to ${i.label}`,
  run: (i: { id: number; sizeId: number; label: string }) => api.patch<SizeSet>(`/size-sets/${i.id}/sizes/${i.sizeId}`, { label: i.label }),
  invalidates: () => setKeys(),
  success: () => 'Size renamed',
});
const reorderSizes = defineAction({
  id: 'catalog.reorderSizes',
  area: 'catalog',
  level: 'edit',
  describe: () => 'Reorder sizes',
  run: (i: { id: number; ids: number[] }) => api.put<SizeSet>(`/size-sets/${i.id}/order`, { ids: i.ids }),
  invalidates: () => setKeys(),
  success: false,
});
const saveChart = defineAction({
  id: 'catalog.saveChart',
  area: 'catalog',
  level: 'edit',
  describe: (i: { id?: number; body: { name: string } }) => `${i.id ? 'Update' : 'Create'} size chart ${i.body.name}`,
  run: (i: { id?: number; body: { name: string; table: SizeChart['table_json']; notes: string | null } }) => (i.id ? api.patch<SizeChart>(`/size-charts/${i.id}`, i.body) : api.post<SizeChart>('/size-charts', i.body)),
  invalidates: () => [qk.sizeCharts],
  success: () => 'Size chart saved',
});

export default function SizesPage() {
  const me = useStaff();
  const canEdit = can(me, 'catalog', 'edit');
  const sets = useSizeSets();
  const charts = useSizeCharts();
  const loc = useLocation();
  const [newSet, setNewSet] = useState(false);
  const [chart, setChart] = useState<SizeChart | 'new' | null>(null);
  useEffect(() => {
    if (loc.hash === '#charts') document.getElementById('charts')?.scrollIntoView();
  }, [loc.hash, charts.data]);

  return (
    <>
      <PageHeader
        title="Sizes & charts"
        description="Size sets are the lists you pick sizes from on a product. Size charts are the optional measurement tables shoppers see."
        actions={
          canEdit && (
            <Button icon={<Plus className="size-4" />} onClick={() => setNewSet(true)}>
              New size set
            </Button>
          )
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        {sets.error ? (
          <ErrorState error={sets.error} onRetry={() => sets.refetch()} />
        ) : !sets.data ? (
          <Skeleton className="h-60" />
        ) : (
          sets.data.map((s) => <SizeSetCard key={s.id} set={s} canEdit={canEdit} />)
        )}
      </div>

      <div id="charts" className="mt-8 mb-3 flex scroll-mt-20 items-center justify-between">
        <h2 className="font-serif text-xl font-semibold">Size charts</h2>
        {canEdit && (
          <Button variant="outline" size="sm" icon={<Plus className="size-4" />} onClick={() => setChart('new')}>
            New chart
          </Button>
        )}
      </div>
      <Card padded={false}>
        {!charts.data ? (
          <Skeleton className="m-5 h-20" />
        ) : charts.data.length ? (
          <ul className="divide-y divide-line">
            {charts.data.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{c.name}</p>
                  <p className="text-[12px] text-ink-3">
                    {c.table_json.rows.length} sizes · {c.table_json.columns.join(', ')}
                  </p>
                </div>
                <Button size="sm" variant="ghost" icon={<Pencil className="size-4" />} onClick={() => setChart(c)}>
                  {canEdit ? 'Edit' : 'View'}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No size charts" description="Charts are optional. Turn on the size guide on a product to show one." />
        )}
      </Card>
      {newSet && <NewSetDialog onClose={() => setNewSet(false)} />}
      {chart && <ChartDialog chart={chart === 'new' ? null : chart} canEdit={canEdit} onClose={() => setChart(null)} />}
    </>
  );
}

function SizeSetCard({ set, canEdit }: { set: SizeSet; canEdit: boolean }) {
  const qc = useQueryClient();
  const add = useAction(addSize);
  const rename = useAction(renameSize);
  const renameS = useAction(renameSet);
  const reorder = useAction(reorderSizes);
  const [label, setLabel] = useState('');
  const [edit, setEdit] = useState<{ id: number; label: string } | null>(null);
  const [setName, setSetName] = useState<string | null>(null);
  return (
    <Card
      title={set.name}
      actions={
        canEdit && (
          <IconButton size="sm" label={`Rename ${set.name}`} onClick={() => setSetName(set.name)}>
            <Pencil className="size-4" />
          </IconButton>
        )
      }
      padded={false}
    >
      <SortableList
        items={set.sizes}
        disabled={!canEdit}
        className="divide-y divide-line"
        onReorder={(next) => {
          qc.setQueryData<SizeSet[]>(qk.sizeSets, (old) => old?.map((s) => (s.id === set.id ? { ...s, sizes: next } : s)));
          reorder.run({ id: set.id, ids: next.map((s) => s.id) });
        }}
        render={(s, handle) => (
          <div className="flex items-center gap-2 px-3 py-1.5">
            {handle}
            <span className="flex-1 font-medium">{s.label}</span>
            {canEdit && (
              <IconButton size="sm" label={`Rename ${s.label}`} onClick={() => setEdit({ id: s.id, label: s.label })}>
                <Pencil className="size-3.5" />
              </IconButton>
            )}
          </div>
        )}
      />
      {canEdit && (
        <form
          className="flex gap-2 border-t border-line p-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!label.trim()) return;
            if (await add.run({ id: set.id, label: label.trim() })) setLabel('');
          }}
        >
          <TextInput placeholder="Add a size, e.g. 4XL" value={label} maxLength={20} onChange={(e) => setLabel(e.target.value)} />
          <Button type="submit" variant="outline" loading={add.pending} disabled={!label.trim()}>
            Add
          </Button>
        </form>
      )}
      <Dialog
        open={!!edit}
        onOpenChange={(o) => !o && setEdit(null)}
        title="Rename size"
        description="Products and past orders keep working; the new label shows everywhere."
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setEdit(null)}>
              Cancel
            </Button>
            <Button loading={rename.pending} disabled={!edit?.label.trim()} onClick={async () => edit && (await rename.run({ id: set.id, sizeId: edit.id, label: edit.label.trim() })) && setEdit(null)}>
              Save
            </Button>
          </>
        }
      >
        {edit && <TextInput aria-label="Size label" value={edit.label} maxLength={20} onChange={(e) => setEdit({ ...edit, label: e.target.value })} autoFocus />}
      </Dialog>
      <Dialog
        open={setName !== null}
        onOpenChange={(o) => !o && setSetName(null)}
        title="Rename size set"
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setSetName(null)}>
              Cancel
            </Button>
            <Button loading={renameS.pending} disabled={!setName?.trim()} onClick={async () => setName && (await renameS.run({ id: set.id, name: setName.trim() })) && setSetName(null)}>
              Save
            </Button>
          </>
        }
      >
        <TextInput aria-label="Size set name" value={setName ?? ''} maxLength={80} onChange={(e) => setSetName(e.target.value)} autoFocus />
      </Dialog>
    </Card>
  );
}

function NewSetDialog({ onClose }: { onClose: () => void }) {
  const create = useAction(createSet);
  const [name, setName] = useState('');
  const [sizes, setSizes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const list = sizes
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="New size set"
      description="For example shoes: 38, 39, 40, 41, 42, 43, 44."
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={create.pending}
            onClick={async () => {
              setError(null);
              if (!name.trim()) return setError('Enter a name.');
              if (!list.length) return setError('Enter at least one size.');
              if (new Set(list.map((s) => s.toLowerCase())).size !== list.length) return setError('Each size can appear only once.');
              if (await create.run({ name: name.trim(), sizes: list })) onClose();
            }}
          >
            Create
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <TextField label="Name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Shoes (EU)" autoFocus />
        <Field label="Sizes in order" hint={list.length ? `${list.length} sizes: ${list.join(' · ')}` : 'Separate with commas'}>
          <TextArea rows={2} value={sizes} onChange={(e) => setSizes(e.target.value)} placeholder="38, 39, 40, 41, 42" />
        </Field>
      </div>
    </Dialog>
  );
}

function ChartDialog({ chart, canEdit, onClose }: { chart: SizeChart | null; canEdit: boolean; onClose: () => void }) {
  const save = useAction(saveChart);
  const [name, setName] = useState(chart?.name ?? '');
  const [columns, setColumns] = useState<string[]>(chart?.table_json.columns ?? ['Chest (cm)', 'Length (cm)']);
  const [rows, setRows] = useState<{ size: string; values: string[] }[]>(chart?.table_json.rows ?? ['S', 'M', 'L', 'XL'].map((size) => ({ size, values: ['', ''] })));
  const [notes, setNotes] = useState(chart?.notes ?? '');
  const [error, setError] = useState<string | null>(null);

  const setCell = (r: number, c: number, v: string) => setRows((rs) => rs.map((row, i) => (i === r ? { ...row, values: row.values.map((x, j) => (j === c ? v : x)) } : row)));
  async function submit() {
    setError(null);
    if (!name.trim()) return setError('Enter a name.');
    const cols = columns.map((c) => c.trim());
    if (!cols.length || cols.some((c) => !c)) return setError('Every column needs a heading.');
    const rs = rows.filter((r) => r.size.trim()).map((r) => ({ size: r.size.trim(), values: cols.map((_, j) => (r.values[j] ?? '').trim()) }));
    if (!rs.length) return setError('Add at least one size row.');
    if (await save.run({ id: chart?.id, body: { name: name.trim(), table: { columns: cols, rows: rs }, notes: notes.trim() || null } })) onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={chart ? chart.name : 'New size chart'}
      size="lg"
      footer={
        canEdit ? (
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button loading={save.pending} onClick={submit}>
              Save chart
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Close</Button>
        )
      }
    >
      <fieldset disabled={!canEdit} className="flex flex-col gap-4">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <TextField label="Name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Hoodies" />
        <div className="-mx-1 overflow-x-auto px-1">
          <table className="w-full min-w-max border-collapse text-sm">
            <thead>
              <tr>
                <th className="w-20 p-1 text-left text-[12px] font-semibold text-ink-2">Size</th>
                {columns.map((c, j) => (
                  <th key={j} className="p-1">
                    <div className="flex items-center gap-1">
                      <TextInput aria-label={`Column ${j + 1} heading`} className="h-9 min-w-28 font-semibold" value={c} maxLength={40} onChange={(e) => setColumns((cs) => cs.map((x, k) => (k === j ? e.target.value : x)))} />
                      {canEdit && columns.length > 1 && (
                        <IconButton
                          size="sm"
                          label="Remove column"
                          onClick={() => {
                            setColumns((cs) => cs.filter((_, k) => k !== j));
                            setRows((rs) => rs.map((r) => ({ ...r, values: r.values.filter((_, k) => k !== j) })));
                          }}
                        >
                          <Trash2 className="size-3.5" />
                        </IconButton>
                      )}
                    </div>
                  </th>
                ))}
                {canEdit && columns.length < 10 && (
                  <th className="p-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Plus className="size-4" />}
                      onClick={() => {
                        setColumns((cs) => [...cs, '']);
                        setRows((rs) => rs.map((r) => ({ ...r, values: [...r.values, ''] })));
                      }}
                    >
                      Column
                    </Button>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="p-1">
                    <TextInput aria-label={`Row ${i + 1} size`} className="h-9 w-20 font-medium" value={r.size} maxLength={20} onChange={(e) => setRows((rs) => rs.map((x, k) => (k === i ? { ...x, size: e.target.value } : x)))} />
                  </td>
                  {columns.map((_, j) => (
                    <td key={j} className="p-1">
                      <TextInput aria-label={`${r.size} ${columns[j]}`} className="h-9 text-center tabular" value={r.values[j] ?? ''} maxLength={20} onChange={(e) => setCell(i, j, e.target.value)} />
                    </td>
                  ))}
                  {canEdit && (
                    <td className="p-1">
                      <IconButton size="sm" label="Remove row" onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))}>
                        <Trash2 className="size-3.5" />
                      </IconButton>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canEdit && rows.length < 40 && (
          <Button size="sm" variant="outline" className="self-start" icon={<Plus className="size-4" />} onClick={() => setRows((rs) => [...rs, { size: '', values: columns.map(() => '') }])}>
            Add size row
          </Button>
        )}
        <Field label="Notes" optional>
          <TextArea rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Measurements are of the garment laid flat." />
        </Field>
      </fieldset>
    </Dialog>
  );
}
