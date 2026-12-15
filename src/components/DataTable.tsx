import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Plus, X } from 'lucide-react';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, DateInput, LinkInput, MultiSelect, NumberInput, Select, TextArea, TextInput, type Opt } from './cells';
import { useDialogs } from './Dialog';
import { EmptyState } from './Mascot';
import { NavCtx, keepScroll, useVisitState } from '../lib/nav';
import { track } from '../lib/telemetry';
import './DataTable.css';

const tableCollator = new Intl.Collator(undefined, { numeric: true });

/**
 * Spreadsheet-style editable table.
 *
 * Column kinds:
 *  - text/longtext/email/phone/link/number/date/check/select/multi: editable; value read with
 *    `get` (default row[key]) and written as `set(value)` → patch (default {[key]: value}).
 *  - computed: read-only, rendered with `render`.
 */
export type ColumnKind =
  | 'text'
  | 'longtext'
  | 'email'
  | 'phone'
  | 'link'
  | 'number'
  | 'date'
  | 'check'
  | 'select'
  | 'multi'
  | 'computed';

export interface Column<T> {
  key: string;
  header: ReactNode;
  kind: ColumnKind;
  width?: number;
  /** Header band label spanning consecutive columns with the same group. */
  group?: string;
  get?: (row: T) => unknown;
  set?: (value: never, row: T) => Partial<T>;
  /** select options (value/label) */
  options?: Opt[] | ((row: T) => Opt[]);
  /** multi options */
  multiOptions?: readonly string[];
  render?: (row: T) => ReactNode;
  /** Extra class for the <td> (conditional formatting). */
  cellClass?: (row: T) => string | undefined;
  /** Value used for sorting; defaults to get(row). */
  sortValue?: (row: T) => string | number | boolean | null | undefined;
  /** Text searched by the table filter; defaults to the stringified value. */
  searchText?: (row: T) => string;
  /** Keep visible while scrolling horizontally. */
  sticky?: boolean;
  /** With `fitNarrow`: the width while the table is compact (its box narrower than COMPACT_TABLE_BELOW). */
  narrowWidth?: number;
  /** With `fitNarrow`: left off screen while the table's box is narrower than this (px). Still searched, sorted and printed. */
  hideBelow?: number;
}

/** A `fitNarrow` table narrower than this (px) turns compact: text wraps, cells pad less, narrowWidth applies. */
export const COMPACT_TABLE_BELOW = 1000;

/** How a `fitNarrow` table fits a box `boxWidth` px wide: compact or not, and the columns it leaves off screen. */
export function tableFit<T>(boxWidth: number, columns: Column<T>[]): { compact: boolean; hidden: string[] } {
  if (!(boxWidth > 0)) return { compact: false, hidden: [] };
  return {
    compact: boxWidth < COMPACT_TABLE_BELOW,
    hidden: columns.filter((c) => c.hideBelow !== undefined && boxWidth < c.hideBelow).map((c) => c.key),
  };
}

/** Search owned by the page, for pages whose own actions work on exactly the rows the table lists. */
export interface TableSearch<T> {
  query: string;
  onQueryChange: (query: string) => void;
  /** `searchRows(rows, columns, query)`: every match on every page. The table lists these as given. */
  matches: T[];
}

interface Props<T extends { id: string }> {
  rows: T[];
  columns: Column<T>[];
  onPatch: (id: string, patch: Partial<T>) => void;
  onAdd?: () => void;
  onDelete?: (row: T) => void;
  addLabel?: string;
  /** Plain instead of primary add button, for pages whose header already has the primary action. */
  addPlain?: boolean;
  rowClass?: (row: T) => string | undefined;
  /** Initial sort; omitted = rows in given order. */
  defaultSort?: { key: string; dir: 1 | -1 };
  searchable?: boolean;
  /** Omitted = the table keeps its own search text. */
  search?: TableSearch<T>;
  emptyText?: string;
  /** Extra controls rendered left of the search box. */
  toolbar?: ReactNode;
  /** Names a row for screen-reader labels and the delete confirm (e.g. the student's name). */
  rowLabel?: (row: T) => string;
  /** What one row is, for the delete confirm: "Delete Ana's re-eval?". */
  rowNoun?: string;
  deleteMessage?: string;
  /** Opt-in client-side pagination size (rows per page). Omitted = render all rows. */
  pageSize?: number;
  /** Optional choices for the rows-per-page selector when `pageSize` is set. */
  pageSizeOptions?: readonly number[];
  /** Changing this key (e.g. an external filter) resets pagination to page 1. */
  resetPageKey?: string | number;
  /** Keeps the search, sort, page and scroll position under this name when the user leaves the page and returns to the same visit. */
  viewKey?: string;
  /** Told the row ids in the order shown, on every page, while a search or sort applies; null otherwise. Keep it stable. */
  onOrder?: (ids: string[] | null) => void;
  /**
   * Fit a narrow window instead of scrolling sideways: below COMPACT_TABLE_BELOW the table wraps text to its box,
   * pads cells less and uses each column's narrowWidth; columns with hideBelow drop off screen under that width.
   */
  fitNarrow?: boolean;
}

export interface PaginationState {
  enabled: boolean;
  pageSize: number;
  totalRows: number;
  pageCount: number;
  /** 0-based clamped page index. */
  pageIndex: number;
  /** 0-based inclusive slice start. */
  startIndex: number;
  /** 0-based exclusive slice end. */
  endIndex: number;
  /** 1-based first visible row number (0 when empty). */
  from: number;
  /** 1-based last visible row number (0 when empty). */
  to: number;
}

export function computePagination(totalRows: number, pageIndex: number, pageSize?: number): PaginationState {
  const safeTotal = Math.max(0, Math.floor(totalRows));
  if (!pageSize || !Number.isFinite(pageSize) || pageSize <= 0) {
    return {
      enabled: false,
      pageSize: safeTotal,
      totalRows: safeTotal,
      pageCount: 1,
      pageIndex: 0,
      startIndex: 0,
      endIndex: safeTotal,
      from: safeTotal === 0 ? 0 : 1,
      to: safeTotal,
    };
  }
  const size = Math.max(1, Math.floor(pageSize));
  const pageCount = Math.max(1, Math.ceil(safeTotal / size));
  const clampedIndex = Math.max(0, Math.min(Math.floor(pageIndex), pageCount - 1));
  const startIndex = clampedIndex * size;
  const endIndex = Math.min(safeTotal, startIndex + size);
  return {
    enabled: true,
    pageSize: size,
    totalRows: safeTotal,
    pageCount,
    pageIndex: clampedIndex,
    startIndex,
    endIndex,
    from: safeTotal === 0 ? 0 : startIndex + 1,
    to: endIndex,
  };
}

export function resolvePageSizeOptions(pageSize?: number, pageSizeOptions?: readonly number[]): number[] {
  if (!pageSize || !Number.isFinite(pageSize) || pageSize <= 0) return [];
  const normalized = new Set<number>([Math.max(1, Math.floor(pageSize))]);
  if (pageSizeOptions) {
    for (const opt of pageSizeOptions) {
      if (Number.isFinite(opt) && opt > 0) normalized.add(Math.floor(opt));
    }
  }
  return [...normalized].sort((a, b) => a - b);
}

/** Plain-text column name for labels ('' when the header isn't text). */
const headerText = <T,>(c: Column<T>) => (typeof c.header === 'string' ? c.header.replace(/\s+/g, ' ').trim() : '');

const valueOf = <T,>(c: Column<T>, row: T): unknown =>
  c.get ? c.get(row) : (row as Record<string, unknown>)[c.key];

/** Rows with a column containing the search text (ignoring case and outer spaces); all of them for a blank search. */
export function searchRows<T>(rows: T[], columns: Column<T>[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return rows;
  return rows.filter((r) =>
    columns.some((c) => {
      const t = c.searchText ? c.searchText(r) : valueOf(c, r);
      return t !== null && t !== undefined && String(t).toLowerCase().includes(needle);
    }),
  );
}

export function DataTable<T extends { id: string }>({
  rows,
  columns: givenColumns,
  onPatch,
  onAdd,
  onDelete,
  addLabel = 'Add row',
  addPlain = false,
  rowClass,
  defaultSort,
  searchable = true,
  search: pageSearch,
  emptyText = 'Nothing here yet.',
  toolbar,
  rowLabel,
  rowNoun = 'row',
  deleteMessage,
  pageSize,
  pageSizeOptions,
  resetPageKey,
  viewKey,
  onOrder,
  fitNarrow = false,
}: Props<T>) {
  const { confirm } = useDialogs();
  // fitNarrow: measured against the table's own box (the sidebar and page padding change what's left), before paint.
  // Pages rebuild their columns each render; only the keys and hideBelow widths matter to the fit.
  const wrapRef = useRef<HTMLDivElement>(null);
  const [fitKey, setFitKey] = useState('');
  const hideRules = fitNarrow ? givenColumns.map((c) => `${c.key}:${c.hideBelow ?? ''}`).join('|') : '';
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!fitNarrow || !wrap) {
      setFitKey('');
      return;
    }
    const cols = hideRules.split('|').map((r) => {
      const [key, below] = r.split(':');
      return { key, header: '', kind: 'computed' as const, hideBelow: below ? Number(below) : undefined };
    });
    const measure = () => {
      const fit = tableFit(wrap.clientWidth, cols);
      setFitKey(fit.compact || fit.hidden.length ? `${fit.compact ? 'c' : ''}|${fit.hidden.join('|')}` : '');
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [fitNarrow, hideRules]);
  const compact = fitKey.startsWith('c');
  const hiddenCols = useMemo(() => new Set(fitKey.split('|').slice(1).filter(Boolean)), [fitKey]);
  const columns = useMemo(
    () => (compact ? givenColumns.map((c) => (c.narrowWidth !== undefined ? { ...c, width: c.narrowWidth } : c)) : givenColumns),
    [compact, givenColumns],
  );
  const [sort, setSort] = useVisitState(viewKey && `${viewKey}.sort`, defaultSort ?? null);
  const [ownQuery, setOwnQuery] = useVisitState(viewKey && `${viewKey}.query`, '');
  const q = pageSearch ? pageSearch.query : ownQuery;
  // A page number only means something for the filter it was reached in.
  const [pageIndex, setPageIndex] = useVisitState(viewKey && `${viewKey}.page.${resetPageKey ?? ''}`, 0);
  const [activePageSize, setActivePageSize] = useVisitState<number | undefined>(viewKey && `${viewKey}.pageSize`, pageSize);
  const page = useContext(NavCtx)?.page ?? 'other';
  const searched = useRef(ownQuery !== '');
  const scrollRef = useRef<HTMLDivElement>(null);
  const tbodyRef = useRef<HTMLTableSectionElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const prevBtnRef = useRef<HTMLButtonElement>(null);
  const nextBtnRef = useRef<HTMLButtonElement>(null);
  const pendingNavFocus = useRef<'prev' | 'next' | null>(null);
  const pendingDeleteFocus = useRef<number | null>(null);

  const prevPageSize = useRef(pageSize);
  useEffect(() => {
    if (prevPageSize.current === pageSize) return;
    prevPageSize.current = pageSize;
    setActivePageSize(pageSize);
    setPageIndex(0);
  }, [pageSize]);

  const prevResetKey = useRef(resetPageKey);
  useEffect(() => {
    if (prevResetKey.current !== resetPageKey) {
      prevResetKey.current = resetPageKey;
      setPageIndex(0);
      scrollRef.current?.scrollTo({ top: 0 });
    }
  }, [resetPageKey]);

  const search = (v: string) => {
    if (pageSearch) pageSearch.onQueryChange(v);
    else setOwnQuery(v);
    setPageIndex(0);
    if (v && !searched.current) {
      searched.current = true;
      track('feature', 'table_search', page);
    }
  };
  // The empty state's first sentence is its line; the rest (the next action) goes under it.
  const [emptyTitle, ...emptyRest] = emptyText.split(/(?<=\.)\s+/);

  const pageMatches = pageSearch?.matches;
  const matches = useMemo(() => pageMatches ?? searchRows(rows, columns, q), [pageMatches, rows, columns, q]);
  const shown = useMemo(() => {
    let list = matches;
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col) {
        const sv = (r: T) => {
          const v = col.sortValue ? col.sortValue(r) : valueOf(col, r);
          return Array.isArray(v) ? v.join(', ') : v;
        };
        list = [...list].sort((a, b) => {
          const x = sv(a);
          const y = sv(b);
          // Blanks always sort last.
          const bx = x === '' || x === null || x === undefined;
          const by = y === '' || y === null || y === undefined;
          if (bx || by) return bx === by ? 0 : bx ? 1 : -1;
          if (typeof x === 'number' && typeof y === 'number') return (x - y) * sort.dir;
          return tableCollator.compare(String(x), String(y)) * sort.dir;
        });
      }
    }
    return list;
  }, [matches, columns, sort]);

  const reordered = Boolean(sort || q.trim());
  useEffect(() => onOrder?.(reordered ? shown.map((r) => r.id) : null), [onOrder, reordered, shown]);

  const pagination = useMemo(
    () => computePagination(shown.length, pageIndex, activePageSize),
    [shown.length, pageIndex, activePageSize],
  );
  const visibleRows = useMemo(
    () => (pagination.enabled ? shown.slice(pagination.startIndex, pagination.endIndex) : shown),
    [pagination.enabled, pagination.startIndex, pagination.endIndex, shown],
  );
  const sizeOptions = useMemo(
    () => resolvePageSizeOptions(pageSize, pageSizeOptions),
    [pageSize, pageSizeOptions],
  );
  const minPageSize = sizeOptions.length > 0 ? sizeOptions[0] : (activePageSize ?? 0);
  const showPager =
    pagination.enabled &&
    shown.length > 0 &&
    (rows.length > minPageSize || pagination.pageCount > 1);

  useEffect(() => {
    if (pagination.enabled && pageIndex !== pagination.pageIndex) {
      setPageIndex(pagination.pageIndex);
    }
  }, [pagination.enabled, pagination.pageIndex, pageIndex]);

  useEffect(() => {
    const dir = pendingNavFocus.current;
    if (!dir) return;
    pendingNavFocus.current = null;
    if (dir === 'prev' && pagination.pageIndex === 0) {
      nextBtnRef.current?.focus();
    } else if (dir === 'next' && pagination.pageIndex >= pagination.pageCount - 1) {
      prevBtnRef.current?.focus();
    }
  }, [pagination.pageIndex, pagination.pageCount]);

  useEffect(() => {
    const idx = pendingDeleteFocus.current;
    if (idx === null) return;
    pendingDeleteFocus.current = null;
    const delButtons = tbodyRef.current?.querySelectorAll<HTMLButtonElement>('button.del');
    if (delButtons && delButtons.length > 0) {
      delButtons[Math.min(idx, delButtons.length - 1)]?.focus();
    } else if (searchInputRef.current) {
      searchInputRef.current.focus();
    } else {
      scrollRef.current?.focus();
    }
  }, [rows]);

  const goToPage = (target: number, navDir?: 'prev' | 'next') => {
    const clamped = Math.max(0, Math.min(target, pagination.pageCount - 1));
    if (clamped === pagination.pageIndex) return;
    if (navDir) pendingNavFocus.current = navDir;
    setPageIndex(clamped);
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const changePageSize = (nextSize: number) => {
    if (!Number.isFinite(nextSize) || nextSize <= 0) return;
    const nextPage = Math.floor(pagination.startIndex / nextSize);
    setActivePageSize(nextSize);
    setPageIndex(nextPage);
    scrollRef.current?.scrollTo({ top: 0 });
  };

  // A search that finds nothing (counted once per search; the search text is never sent).
  const noResults = q.trim() !== '' && shown.length === 0;
  const reportedNoResults = useRef(ownQuery !== '' && noResults);
  useEffect(() => {
    if (noResults && !reportedNoResults.current) track('friction', 'search_empty', page);
    reportedNoResults.current = noResults;
  }, [noResults, page]);

  // The table had nothing in it when the page opened (where onboarding or an empty state could help).
  useEffect(() => {
    if (rows.length === 0) track('empty', page);
    // Only at first render.
  }, []);

  // Header bands: grouped columns get a band label above them; ungrouped columns span both header rows,
  // so the header is only as tall as it needs to be.
  const stickyCount = columns.reduce((n, c, i) => (c.sticky ? i + 1 : n), 0);
  const grouped = columns.some((c) => c.group);

  const clickHeader = (key: string) => {
    setPageIndex(0);
    setSort((s) => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }));
  };

  // Columns up to the last `sticky` one freeze together; their left offsets are measured after layout.
  // Measured once when the frozen header cells mount, then only when one of them changes size (window
  // resize, fonts loading, new data or a filter widening a column, the table being shown after being
  // hidden), rather than forcing a layout read on every render.
  const head = useRef<HTMLTableSectionElement>(null);
  const [lefts, setLefts] = useState<number[]>([]);
  // Which frozen header cells exist (their keys, set widths and header row); a change remounts or moves them.
  const stickyCells = stickyCount > 1
    ? `${grouped ? 'g' : ''}|${columns
        .slice(0, stickyCount)
        .map((c) => `${c.key}:${c.width ?? ''}:${c.group ?? ''}`)
        .join('|')}`
    : '';
  useLayoutEffect(() => {
    const thead = head.current;
    if (!thead || stickyCount <= 1) {
      setLefts((prev) => (prev.length ? [] : prev));
      return;
    }
    const cells: (HTMLElement | undefined)[] = [];
    thead.querySelectorAll<HTMLElement>('th[data-col]').forEach((th) => {
      const i = Number(th.dataset.col);
      if (i < stickyCount - 1) cells[i] = th;
    });
    const measure = () => {
      const next = [0];
      for (let i = 0; i < stickyCount - 1; i++) next.push(next[i] + (cells[i]?.offsetWidth ?? 0));
      setLefts((prev) => (prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    // Only the cells left of the last frozen one set an offset. Border box, to match offsetWidth: a padding
    // change resizes the column without changing its content box.
    const observer = new ResizeObserver(measure);
    for (const th of cells) if (th) observer.observe(th, { box: 'border-box' });
    return () => observer.disconnect();
  }, [stickyCount, stickyCells]);

  // Runs after the frozen columns are measured, so the restored scroll position lands where it was.
  const params = useContext(NavCtx)?.params;
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!viewKey || !params || !box) return;
    return keepScroll(params, `${viewKey}.scroll`, box);
  }, [viewKey, params]);

  const stickyStyle = (i: number) => (i < stickyCount ? { left: lefts[i] ?? 0 } : undefined);
  const stickyClass = (i: number) => (i >= stickyCount ? '' : i === stickyCount - 1 ? 'sticky sticky-edge' : 'sticky');

  const headerCell = (c: Column<T>, i: number, rowSpan?: number) => (
    <th
      key={c.key}
      data-col={i}
      rowSpan={rowSpan}
      style={{ minWidth: c.width, width: c.width, ...stickyStyle(i) }}
      className={[stickyClass(i), hiddenCols.has(c.key) ? 'dt-hide' : ''].filter(Boolean).join(' ') || undefined}
      aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : c.header ? 'none' : undefined}
    >
      {c.header ? (
        <button
          type="button"
          className="th-sort"
          onClick={() => {
            clickHeader(c.key);
            track('feature', 'table_sort', page, c.key);
          }}
        >
          {c.header}
          {sort?.key === c.key && (
            <span className="sort-ind" aria-hidden>
              {sort.dir === 1 ? ' ▲' : ' ▼'}
            </span>
          )}
        </button>
      ) : null}
    </th>
  );

  // First header row when grouped: ungrouped columns (rowSpan 2) and one band per run of grouped columns.
  const bandRow = useMemo(() => {
    if (!grouped) return null;
    const out: ({ col: number } | { label: string; start: number; span: number })[] = [];
    columns.forEach((c, i) => {
      const last = out[out.length - 1];
      if (!c.group) out.push({ col: i });
      else if (last && 'label' in last && last.label === c.group && i !== stickyCount) last.span++;
      else out.push({ label: c.group, start: i, span: 1 });
    });
    return out;
  }, [columns, grouped, stickyCount]);

  return (
    <div ref={wrapRef} className={compact ? 'table-wrap is-compact' : 'table-wrap'} data-area="table">
      {(searchable || onAdd || toolbar) && (
        <div className="table-toolbar">
          {onAdd && (
            <button
              type="button"
              className={`btn${addPlain ? '' : ' btn-primary'}`}
              onClick={() => {
                if (pagination.enabled) {
                  setPageIndex(0);
                  scrollRef.current?.scrollTo({ top: 0 });
                }
                onAdd();
              }}
            >
              <Plus size={17} strokeWidth={2.6} aria-hidden /> {addLabel}
            </button>
          )}
          {toolbar}
          <div className="spacer" />
          {searchable && (
            <input
              ref={searchInputRef}
              type="search"
              className="search"
              placeholder="Search…"
              aria-label="Search table"
              value={q}
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && q) {
                  e.preventDefault();
                  e.stopPropagation();
                  search('');
                }
              }}
            />
          )}
        </div>
      )}
      <div className="table-scroll" ref={scrollRef} tabIndex={-1}>
        <table className="grid">
          <thead ref={head}>
            {bandRow ? (
              <>
                <tr className="group-row">
                  {bandRow.map((b) =>
                    'col' in b ? (
                      headerCell(columns[b.col], b.col, 2)
                    ) : (
                      <th
                        key={`band-${b.start}`}
                        colSpan={b.span}
                        style={stickyStyle(b.start)}
                        className={['group-label', b.start < stickyCount ? stickyClass(b.start + b.span - 1) : ''].join(' ')}
                      >
                        {b.label}
                      </th>
                    ),
                  )}
                  {onDelete && <th rowSpan={2} style={{ width: 32 }} />}
                </tr>
                <tr>{columns.map((c, i) => c.group && headerCell(c, i))}</tr>
              </>
            ) : (
              <tr>
                {columns.map((c, i) => headerCell(c, i))}
                {onDelete && <th style={{ width: 32 }} />}
              </tr>
            )}
          </thead>
          <tbody ref={tbodyRef}>
            {visibleRows.map((row, rowIdx) => (
              <tr key={row.id} className={rowClass?.(row)}>
                {columns.map((c, i) => (
                  <td
                    key={c.key}
                    style={stickyStyle(i)}
                    className={[stickyClass(i), `k-${c.kind}`, c.cellClass?.(row) ?? '', hiddenCols.has(c.key) ? 'dt-hide' : ''].join(' ')}
                  >
                    <Cell col={c} row={row} onPatch={onPatch} label={[headerText(c) || c.key, rowLabel?.(row)].filter(Boolean).join(' for ')} />
                  </td>
                ))}
                {onDelete && (
                  <td className="k-del">
                    <button
                      type="button"
                      className="icon-btn del"
                      title={`Delete ${rowNoun}`}
                      aria-label={rowLabel?.(row) ? `Delete ${rowLabel(row)}'s ${rowNoun}` : `Delete ${rowNoun}`}
                      onClick={async () => {
                        const ok = await confirm({
                          title: rowLabel?.(row) ? `Delete ${rowLabel(row)}'s ${rowNoun}?` : `Delete this ${rowNoun}?`,
                          message: deleteMessage,
                          confirmLabel: 'Delete',
                          danger: true,
                        });
                        if (ok) {
                          pendingDeleteFocus.current = rowIdx;
                          onDelete(row);
                        }
                      }}
                    >
                      <X size={16} strokeWidth={2.2} />
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={columns.length + (onDelete ? 1 : 0)} className="empty">
                  <span className="empty-msg">
                    {q ? (
                      'No matches.'
                    ) : (
                      <EmptyState title={emptyTitle} size={64}>
                        {emptyRest.join(' ') || undefined}
                      </EmptyState>
                    )}
                  </span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {showPager && (
        <nav className="table-pager no-print" aria-label="Table pagination">
          <span className="table-pager-summary" role="status" aria-live="polite" aria-atomic="true">
            Showing {pagination.from.toLocaleString()}–{pagination.to.toLocaleString()} of {pagination.totalRows.toLocaleString()}
            {q.trim() !== '' && shown.length < rows.length && (
              <span className="table-pager-filtered"> (filtered from {rows.length.toLocaleString()})</span>
            )}
          </span>
          <div className="table-pager-controls">
            {sizeOptions.length > 1 && (
              <label className="table-pager-size">
                <span>Rows per page</span>
                <select
                  aria-label="Rows per page"
                  value={pagination.pageSize}
                  onChange={(e) => changePageSize(Number(e.target.value))}
                >
                  {sizeOptions.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="table-pager-nav">
              <button
                type="button"
                className="table-pager-btn"
                aria-label="First page"
                title="First page"
                disabled={pagination.pageIndex === 0}
                onClick={() => goToPage(0, 'prev')}
              >
                <ChevronsLeft size={16} strokeWidth={2.2} aria-hidden />
              </button>
              <button
                ref={prevBtnRef}
                type="button"
                className="table-pager-btn"
                aria-label="Previous page"
                title="Previous page"
                disabled={pagination.pageIndex === 0}
                onClick={() => goToPage(pagination.pageIndex - 1, 'prev')}
              >
                <ChevronLeft size={16} strokeWidth={2.2} aria-hidden />
                <span>Prev</span>
              </button>
              <span className="table-pager-page">
                Page {pagination.pageIndex + 1} of {pagination.pageCount}
              </span>
              <button
                ref={nextBtnRef}
                type="button"
                className="table-pager-btn"
                aria-label="Next page"
                title="Next page"
                disabled={pagination.pageIndex >= pagination.pageCount - 1}
                onClick={() => goToPage(pagination.pageIndex + 1, 'next')}
              >
                <span>Next</span>
                <ChevronRight size={16} strokeWidth={2.2} aria-hidden />
              </button>
              <button
                type="button"
                className="table-pager-btn"
                aria-label="Last page"
                title="Last page"
                disabled={pagination.pageIndex >= pagination.pageCount - 1}
                onClick={() => goToPage(pagination.pageCount - 1, 'next')}
              >
                <ChevronsRight size={16} strokeWidth={2.2} aria-hidden />
              </button>
            </div>
          </div>
        </nav>
      )}
    </div>
  );
}

function Cell<T extends { id: string }>({
  col,
  row,
  onPatch,
  label,
}: {
  col: Column<T>;
  row: T;
  onPatch: (id: string, patch: Partial<T>) => void;
  /** Accessible name: "{header} for {row label}". */
  label: string;
}) {
  const v = valueOf(col, row);
  const commit = (value: unknown) =>
    onPatch(row.id, col.set ? col.set(value as never, row) : ({ [col.key]: value } as Partial<T>));
  switch (col.kind) {
    case 'computed':
      return <>{col.render ? col.render(row) : String(v ?? '')}</>;
    case 'text':
      return <TextInput value={String(v ?? '')} onCommit={commit} ariaLabel={label} />;
    case 'email':
      return <TextInput value={String(v ?? '')} onCommit={commit} type="email" ariaLabel={label} />;
    case 'phone':
      return <TextInput value={String(v ?? '')} onCommit={commit} type="tel" ariaLabel={label} />;
    case 'longtext':
      return <TextArea value={String(v ?? '')} onCommit={commit} ariaLabel={label} />;
    case 'link':
      return <LinkInput value={String(v ?? '')} onCommit={commit} ariaLabel={label} />;
    case 'number':
      return <NumberInput value={(v as number | null) ?? null} onCommit={commit} ariaLabel={label} />;
    case 'date':
      return <><DateInput value={String(v ?? '')} onCommit={commit} ariaLabel={label} />{col.render?.(row)}</>;
    case 'check':
      return <Check value={Boolean(v)} onCommit={commit} ariaLabel={label} />;
    case 'select': {
      const opts = typeof col.options === 'function' ? col.options(row) : (col.options ?? []);
      return <Select value={String(v ?? '')} options={opts} onCommit={commit} ariaLabel={label} fixedWidth={col.width !== undefined} />;
    }
    case 'multi':
      return <MultiSelect value={(v as string[]) ?? []} options={col.multiOptions ?? []} onCommit={commit} ariaLabel={label} />;
  }
}
