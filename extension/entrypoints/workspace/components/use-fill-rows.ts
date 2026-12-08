import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from 'react';

/**
 * Rows for a textarea that exactly fills its pane's content area (`box`, whose height must not depend on the field).
 * Longer text scrolls inside the field. Re-measured when the box resizes and when `remeasureOn` changes.
 */
export function useFillRows(
  box: RefObject<HTMLElement | null>,
  field: RefObject<HTMLTextAreaElement | null>,
  minRows: number,
  remeasureOn?: unknown,
) {
  const [rows, setRows] = useState(minRows);
  const measure = useCallback(() => {
    const area = box.current;
    const element = field.current;
    const stack = area?.firstElementChild as HTMLElement | null;
    const wrapper = stack?.lastElementChild as HTMLElement | null;
    if (!area || !element || !stack || !wrapper) return;
    const lineHeight = parseFloat(getComputedStyle(element).lineHeight) || 24;
    const spacing = getComputedStyle(stack);
    const available = area.clientHeight - parseFloat(spacing.paddingTop) - parseFloat(spacing.paddingBottom);
    const previous = element.rows;
    element.rows = 1;
    const oneRow = wrapper.getBoundingClientRect().height;
    element.rows = previous;
    const fitted = Math.floor((available - oneRow) / lineHeight) + 1;
    if (Number.isFinite(fitted)) setRows(Math.max(minRows, fitted));
  }, [box, field, minRows]);

  useLayoutEffect(measure, [measure, remeasureOn]);
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    if (box.current) observer.observe(box.current);
    return () => observer.disconnect();
  }, [box, measure]);
  return rows;
}
