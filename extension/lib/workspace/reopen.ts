// Where a history or favorite record goes when the user opens it again.

import { isLanguageCode } from './languages';
import { MAX_RECORD_TEXT, type HistoryItem } from './history';

export const TEXT_ROUTE = '/text';

export interface TextRouteState {
  text: string;
  from: string;
  to: string;
}

export function textRoute({ src, from, to }: Pick<HistoryItem, 'src' | 'from' | 'to'>): string {
  return `${TEXT_ROUTE}?${new URLSearchParams({ text: src, from, to }).toString()}`;
}

/** The text a `/text?text&from&to` link carries; null when it carries none. An unknown target comes back empty. */
export function parseTextRoute(params: URLSearchParams): TextRouteState | null {
  const text = params.get('text');
  if (!text?.trim()) return null;
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  return {
    text: text.slice(0, MAX_RECORD_TEXT),
    from: from === 'auto' || isLanguageCode(from) ? from : 'auto',
    to: isLanguageCode(to) ? to : '',
  };
}

export const readerRoute = (docId: string) => `/read/${docId}`;
export const imageRoute = (projectId: string) => `/image/${projectId}`;
export const graphicRoute = (projectId: string) => `/graphic/${projectId}`;

/** Records of kinds without a page of their own have no route. */
export function historyRoute(item: Pick<HistoryItem, 'type' | 'src' | 'from' | 'to' | 'refId'>): string | null {
  if (item.type === 'text') return textRoute(item);
  if (item.type === 'doc' && item.refId) return readerRoute(item.refId);
  if (item.type === 'image' && item.refId) return imageRoute(item.refId);
  if (item.type === 'graphic' && item.refId) return graphicRoute(item.refId);
  return null;
}
