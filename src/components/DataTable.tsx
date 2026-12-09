import { Plus, X } from 'lucide-react';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, DateInput, LinkInput, MultiSelect, NumberInput, Select, TextArea, TextInput, type Opt } from './cells';
import { useDialogs } from './Dialog';
import { EmptyState } from './Mascot';
import { NavCtx } from '../lib/nav';
import { track } from '../lib/telemetry';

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
  emptyText?: string;
  /** Extra controls rendered left of the search box. */
  toolbar?: ReactNode;
}

const valueOf = <T,>(c: Column<T>, row: T): unknown =>
  c.get ? c.get(row) : (row as Record<string, unknown>)[c.key];

export function DataTable<T extends { id: string }>({
  rows,
  columns,
  onPatch,
  onAdd,
  onDelete,
  addLabel = 'Add row',
  addPlain = false,
  rowClass,
  defaultSort,
  searchable = true,
  emptyText = 'Nothing here yet.',
  toolbar,
}: Props<T>) {
  const { confirm } = useDialogs();
  const [sort, setSort] = useState(defaultSort ?? null);
  const [q, setQ] = useState('');
  const page = useContext(NavCtx)?.page ?? 'other';
  const searched = useRef(false);
  const search = (v: string) => {
    setQ(v);
    if (v && !searched.current) {
      searched.current = true;
      track('feature', 'table_search', page);
    }
  };
  // The empty state's first sentence is its line; the rest (the next action) goes under it.
  const [emptyTitle, ...emptyRest] = emptyText.split(/(?<=\.)\s+/);

  const shown = useMemo(() => {
    let list = rows;
    const needle = q.trim().toLowerCase();
    if (needle) {
      list = list.filter((r) =>
        columns.some((c) => {
          const t = c.searchText ? c.searchText(r) : valueOf(c, r);
          return t !== null && t !== undefined && String(t).toLowerCase().includes(needle);
        }),
      );
    }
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
          return String(x).localeCompare(String(y), undefined, { numeric: true }) * sort.dir;
        });
      }
    }
    return list;
  }, [rows, columns, q, sort]);

  // A search that finds nothing (counted once per search; the search text is never sent).
  const noResults = q.trim() !== '' && shown.length === 0;
  const reportedNoResults = useRef(false);
  useEffect(() => {
    if (noResults && !reportedNoResults.current) track('friction', 'search_empty', page);
    reportedNoResults.current = noResults;
  }, [noResults, page]);

  // The table had nothing in it when the page opened (where onboarding or an empty state could help).
  useEffect(() => {
    if (rows.length === 0) track('empty', page);
    // Only at first render.
  }, []);

  const groups = useMemo(() => {
    if (!columns.some((c) => c.group)) return null;
    const out: { label: string; span: number }[] = [];
    for (const c of columns) {
      const label = c.group ?? '';
      const last = out[out.length - 1];
      if (last && last.label === label) last.span++;
      else out.push({ label, span: 1 });
    }
    return out;
  }, [columns]);

  const clickHeader = (key: string) =>
    setSort((s) => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }));

  // Columns up to the last `sticky` one freeze together; their left offsets are measured after layout.
  const stickyCount = columns.reduce((n, c, i) => (c.sticky ? i + 1 : n), 0);
  const headRow = useRef<HTMLTableRowElement>(null);
  const [lefts, setLefts] = useState<number[]>([]);
  useLayoutEffect(() => {
    const ths = headRow.current?.children;
    if (!ths || !stickyCount) return setLefts((prev) => (prev.length ? [] : prev));
    const next: number[] = [];
    let x = 0;
    for (let i = 0; i < stickyCount; i++) {
      next.push(x);
      x += (ths[i] as HTMLElement).offsetWidth;
    }
    setLefts((prev) => (prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next));
  });
  const stickyStyle = (i: number) => (i < stickyCount ? { left: lefts[i] ?? 0 } : undefined);

  return (
    <div className="table-wrap" data-area="table">
      {(searchable || onAdd || toolbar) && (
        <div className="table-toolbar">
          {onAdd && (
            <button type="button" className={`btn${addPlain ? '' : ' btn-primary'}`} onClick={onAdd}>
              <Plus size={17} strokeWidth={2.6} aria-hidden /> {addLabel}
            </button>
          )}
          {toolbar}
          <div className="spacer" />
          {searchable && (
            <input className="search" placeholder="Search…" value={q} onChange={(e) => search(e.target.value)} />
          )}
        </div>
      )}
      <div className="table-scroll">
        <table className="grid">
          <thead>
            {groups && (
              <tr className="group-row">
                {groups.map((g, i) => (
                  <th key={i} colSpan={g.span} className={g.label ? 'group-label' : ''}>
                    {g.label}
                  </th>
                ))}
                {onDelete && <th />}
              </tr>
            )}
            <tr ref={headRow}>
              {columns.map((c, i) => (
                <th
                  key={c.key}
                  style={{ minWidth: c.width, width: c.width, ...stickyStyle(i) }}
                  className={i < stickyCount ? 'sticky' : undefined}
                  onClick={() => {
                    clickHeader(c.key);
                    track('feature', 'table_sort', page, c.key);
                  }}
                >
                  {c.header}
                  {sort?.key === c.key && <span className="sort-ind">{sort.dir === 1 ? ' ▲' : ' ▼'}</span>}
                </th>
              ))}
              {onDelete && <th style={{ width: 32 }} />}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.id} className={rowClass?.(row)}>
                {columns.map((c, i) => (
                  <td
                    key={c.key}
                    style={stickyStyle(i)}
                    className={[i < stickyCount ? 'sticky' : '', `k-${c.kind}`, c.cellClass?.(row) ?? ''].join(' ')}
                  >
                    <Cell col={c} row={row} onPatch={onPatch} />
                  </td>
                ))}
                {onDelete && (
                  <td className="k-del">
                    <button
                      type="button"
                      className="icon-btn del"
                      title="Delete row"
                      onClick={async () => (await confirm({ title: 'Delete this row?', confirmLabel: 'Delete', danger: true })) && onDelete(row)}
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
    </div>
  );
}

function Cell<T extends { id: string }>({
  col,
  row,
  onPatch,
}: {
  col: Column<T>;
  row: T;
  onPatch: (id: string, patch: Partial<T>) => void;
}) {
  const v = valueOf(col, row);
  const commit = (value: unknown) =>
    onPatch(row.id, col.set ? col.set(value as never, row) : ({ [col.key]: value } as Partial<T>));
  switch (col.kind) {
    case 'computed':
      return <>{col.render ? col.render(row) : String(v ?? '')}</>;
    case 'text':
      return <TextInput value={String(v ?? '')} onCommit={commit} />;
    case 'email':
      return <TextInput value={String(v ?? '')} onCommit={commit} type="email" />;
    case 'phone':
      return <TextInput value={String(v ?? '')} onCommit={commit} type="tel" />;
    case 'longtext':
      return <TextArea value={String(v ?? '')} onCommit={commit} />;
    case 'link':
      return <LinkInput value={String(v ?? '')} onCommit={commit} />;
    case 'number':
      return <NumberInput value={(v as number | null) ?? null} onCommit={commit} />;
    case 'date':
      return <DateInput value={String(v ?? '')} onCommit={commit} />;
    case 'check':
      return <Check value={Boolean(v)} onCommit={commit} />;
    case 'select': {
      const opts = typeof col.options === 'function' ? col.options(row) : (col.options ?? []);
      return <Select value={String(v ?? '')} options={opts} onCommit={commit} />;
    }
    case 'multi':
      return <MultiSelect value={(v as string[]) ?? []} options={col.multiOptions ?? []} onCommit={commit} />;
  }
}
