import { useState } from 'react';
import { useLoad } from './use-load';

export const PAGE_SIZE = 10;

interface Page<T> {
  items: T[];
  total: number;
}

/** A list read one page at a time; the page number falls back to 1 whenever `filterKey` changes. */
export function usePagedList<T>(fetchPage: (page: number, pageSize: number) => Promise<Page<T>>, filterKey: string, pageSize = PAGE_SIZE) {
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const page = pageState.key === filterKey ? pageState.page : 1;
  const setPage = (next: number) => setPageState({ key: filterKey, page: next });
  const list = useLoad(() => fetchPage(page, pageSize), `${filterKey}\u0000${page}`);
  const items = list.data?.items ?? [];
  /** After a removal: the last item of a later page sends the user one page back. */
  const afterRemove = () => (items.length === 1 && page > 1 ? setPage(page - 1) : list.reload());
  return {
    items, total: list.data?.total ?? 0, page, pageSize, setPage, loading: list.loading,
    hasData: list.data !== null, error: list.error, reload: list.reload, afterRemove,
  };
}

export type PagedList<T> = ReturnType<typeof usePagedList<T>>;
