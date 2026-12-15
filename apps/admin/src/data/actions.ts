/**
 * Actions registry (frontend plan section 13). Every change the dashboard can make is
 * one named action: permission, plain-language description, the API call and the cache
 * keys to refresh. Buttons and the command menu run actions today; the assistant will
 * run the same ones later, so a change from anywhere is checked and refreshed the same way.
 */
import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useRef } from 'react';
import { toast } from 'sonner';
import { can, meKey, type Level, type Me, type Need } from '../auth/session.ts';
import { ApiError, errorMessage } from './api.ts';

export interface ActionContext {
  me: Me;
}

export interface Action<I, O> {
  id: string;
  area: Need;
  level: Level;
  describe: (input: I) => string;
  run: (input: I, ctx: ActionContext) => Promise<O>;
  invalidates: (input: I, output: O | undefined) => QueryKey[];
  /** toast text after success; false = silent */
  success?: ((output: O, input: I) => string) | false;
  confirm?: 'always' | 'destructive' | 'never';
}

const registry = new Map<string, Action<unknown, unknown>>();

export function defineAction<I, O>(a: Action<I, O>): Action<I, O> {
  if (registry.has(a.id) && import.meta.env.DEV) console.warn(`action ${a.id} defined twice`);
  registry.set(a.id, a as Action<unknown, unknown>);
  return a;
}

export const listActions = () => [...registry.values()];

export interface RunOptions<O> {
  /** handle validation errors inline instead of a toast */
  onFieldErrors?: (issues: { path: string; message: string }[]) => void;
  onSuccess?: (o: O) => void;
  silent?: boolean;
  /** shown instead of the generic message (and its Reload button) when the record changed under you; the lists are refreshed */
  staleMessage?: string;
  /** called when the record changed under you (with `staleMessage` set), for example to close the dialog */
  onStale?: () => void;
  /** called with any failure, besides the toast (for example to show the message inside a dialog) */
  onError?: (e: unknown) => void;
}

/**
 * Runs an action: checks permission, calls the API once (a second click while it runs
 * does nothing), refreshes the listed queries and shows a toast.
 */
export function useAction<I, O>(action: Action<I, O>) {
  const qc = useQueryClient();
  const inflight = useRef(false);
  const m = useMutation<O, unknown, I>({
    mutationKey: [action.id],
    mutationFn: (input) => {
      const me = qc.getQueryData<Me | null>(meKey);
      if (!me || !can(me, action.area, action.level)) throw new ApiError(403, 'forbidden_area', "You don't have access to this.");
      return action.run(input, { me });
    },
  });

  async function run(input: I, opts: RunOptions<O> = {}): Promise<O | undefined> {
    if (inflight.current) return undefined;
    inflight.current = true;
    try {
      const out = await m.mutateAsync(input);
      await Promise.all(action.invalidates(input, out).map((queryKey) => qc.invalidateQueries({ queryKey })));
      if (!opts.silent && action.success !== false) toast.success(action.success ? action.success(out, input) : 'Saved');
      opts.onSuccess?.(out);
      return out;
    } catch (e) {
      const keys = action.invalidates(input, undefined);
      opts.onError?.(e);
      if (e instanceof ApiError && e.code === 'validation_failed' && opts.onFieldErrors && e.fieldIssues.length) {
        opts.onFieldErrors(e.fieldIssues);
        toast.error('Some fields need attention.');
      } else if (e instanceof ApiError && e.code === 'stale_record' && opts.staleMessage) {
        toast.error(opts.staleMessage);
        keys.forEach((queryKey) => qc.invalidateQueries({ queryKey }));
        opts.onStale?.();
      } else if (e instanceof ApiError && e.code === 'stale_record') {
        toast.error(errorMessage(e), {
          duration: 10_000,
          action: { label: 'Reload', onClick: () => keys.forEach((queryKey) => qc.invalidateQueries({ queryKey })) },
        });
      } else {
        toast.error(errorMessage(e));
        if (e instanceof ApiError && e.status === 403) qc.invalidateQueries({ queryKey: meKey });
        if (e instanceof ApiError && e.status === 409) keys.forEach((queryKey) => qc.invalidateQueries({ queryKey }));
      }
      return undefined;
    } finally {
      inflight.current = false;
    }
  }

  return { run, pending: m.isPending };
}
