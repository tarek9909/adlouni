import { keepPreviousData, useInfiniteQuery, type QueryKey } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api } from './api.ts';

export interface Page<T> {
  items: T[];
  nextCursor?: string | null;
}

/**
 * Cursor list with "Load more" (keyset paging on the API). Keeps the previous page on
 * screen while new filters load, so the table does not flash empty.
 */
export function useCursorList<T>(key: QueryKey, path: string, query: Record<string, string | number | undefined>, opts: { staleTime?: number; enabled?: boolean; refetchInterval?: number | false } = {}) {
  const q = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam, signal }) => api.get<Page<T>>(path, { query: { ...query, cursor: pageParam ?? undefined }, signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    staleTime: opts.staleTime ?? 30_000,
    enabled: opts.enabled,
    refetchInterval: opts.refetchInterval,
  });
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.items), [q.data]);
  return {
    rows,
    loading: q.isLoading,
    fetching: q.isFetching && !q.isFetchingNextPage,
    error: q.error,
    refetch: q.refetch,
    hasMore: !!q.hasNextPage,
    loadMore: () => q.fetchNextPage(),
    loadingMore: q.isFetchingNextPage,
    placeholder: q.isPlaceholderData,
  };
}
