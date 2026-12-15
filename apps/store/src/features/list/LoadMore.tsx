import { Button } from '../../ui/kit.tsx';

/** "Showing N of T" with its progress bar and the Load more button; a failed load says so and offers a retry. */
export function LoadMore({ shown, total, loading, error, onMore }: { shown: number; total?: number; loading: boolean; error: boolean; onMore: () => void }) {
  const of = total && total >= shown ? total : undefined;
  return (
    <div className="lmore">
      <p className="muted num">{of ? `Showing ${shown} of ${of}` : `Showing ${shown}`}</p>
      {of && (
        <div className="lmore-bar" aria-hidden>
          <i style={{ width: `${Math.min(100, (shown / of) * 100)}%` }} />
        </div>
      )}
      {error && !loading && (
        <p className="lmore-err" role="alert">
          Couldn&rsquo;t load more pieces. Check your connection and try again.
        </p>
      )}
      <Button variant="outline" loading={loading} onClick={onMore}>
        {error && !loading ? 'Try again' : 'Load more'}
      </Button>
    </div>
  );
}

/** The count by the toolbar: all matching pieces when the server says, else what is loaded so far. */
export function countText(loaded: number, total: number | undefined, more: boolean) {
  const n = total ?? loaded;
  const open = total === undefined && more;
  return `${n}${open ? '+' : ''} ${n === 1 && !open ? 'piece' : 'pieces'}`;
}
