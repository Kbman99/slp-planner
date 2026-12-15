import { CalendarRange, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import {
  findTimeOpeningLabel,
  findTimeOpenings,
  findTimeSourceFacts,
  findTimeSourceLabel,
  listFindTimeSources,
  type FindTimeSource,
} from '../lib/calendarFindTime';
import { fmtClock } from '../lib/schedule';
import type { OccurrenceMoveDestination, OccurrenceMoveSource } from '../lib/sessionOccurrenceMove';
import type { ProjectedWeekEvent } from '../lib/sessionWeekProjection';
import type { AppData } from '../lib/types';
import './CalendarFindTime.css';

export interface CalendarFindTimeProps {
  data: AppData;
  events: readonly ProjectedWeekEvent[];
  /** Monday of the displayed week ('YYYY-MM-DD'). */
  monday: string;
  /** Event to start from (any projected event id for the occurrence). Defaults to the first movable session. */
  initialEventId?: string;
  /** Hover or focus on an opening: bring that time into view (e.g. move the Lens). */
  onPreview: (date: string, startMin: number) => void;
  /** Activate an opening: hand off to the existing move confirmation. Nothing is changed here. */
  onChoose: (source: OccurrenceMoveSource, destination: OccurrenceMoveDestination, trigger: HTMLButtonElement) => void;
  onClearPreview?: () => void;
  onClose: () => void;
}

/** Find the source for an event id, also when the id names another projected event for the same occurrence. */
export function resolveFindTimeSource(
  sources: readonly FindTimeSource[],
  events: readonly ProjectedWeekEvent[],
  eventId: string | undefined,
): FindTimeSource | undefined {
  if (!eventId) return undefined;
  const direct = sources.find((s) => s.eventId === eventId);
  if (direct) return direct;
  const ev = events.find((e) => e.id === eventId);
  if (!ev?.planId || !ev.planDate) return undefined;
  return sources.find((s) => s.source.sourcePlanId === ev.planId && s.source.sourceDate === ev.planDate);
}

export function CalendarFindTime({ data, events, monday, initialEventId, onPreview, onChoose, onClearPreview, onClose }: CalendarFindTimeProps) {
  const headingId = useId();
  const pickId = useId();
  const statusId = useId();
  const pickRef = useRef<HTMLSelectElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [pickedId, setPickedId] = useState<string | undefined>(initialEventId);

  useEffect(() => setPickedId(initialEventId), [initialEventId]);

  const sources = useMemo(() => listFindTimeSources(data, events, monday), [data, events, monday]);
  const selected =
    resolveFindTimeSource(sources, events, pickedId) ?? sources.find((s) => s.movable) ?? sources[0];
  // Keyed on the occurrence, not the object, so an unrelated parent render does not re-run every candidate check.
  const selectedId = selected?.eventId;
  const result = useMemo(
    () => {
      const src = sources.find((s) => s.eventId === selectedId);
      return src ? findTimeOpenings(data, src, monday) : null;
    },
    [data, sources, selectedId, monday],
  );

  useEffect(() => {
    (pickRef.current ?? closeRef.current)?.focus({ preventScroll: true });
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    onClose();
  };

  const choose = (e: MouseEvent<HTMLButtonElement>, destination: OccurrenceMoveDestination) => {
    if (selected) onChoose(selected.source, destination, e.currentTarget);
  };

  return (
    <section className="cft" aria-labelledby={headingId} aria-describedby={statusId} onKeyDown={onKeyDown}>
      <div className="cft-head">
        <h2 className="cft-title" id={headingId}>
          <CalendarRange size={16} aria-hidden="true" />
          Find a time
        </h2>
        {sources.length > 0 && selected ? (
          <>
            <label className="cft-sr" htmlFor={pickId}>
              Session to move
            </label>
            <select
              id={pickId}
              ref={pickRef}
              className="cft-pick"
              value={selected.eventId}
              onChange={(e) => { onClearPreview?.(); setPickedId(e.target.value); }}
            >
              {sources.map((s) => (
                <option key={s.eventId} value={s.eventId}>
                  {findTimeSourceLabel(s)}
                  {s.movable ? '' : ' · can’t move'}
                </option>
              ))}
            </select>
            <span className="cft-facts" title={selected.fullNames.join(', ')}>
              {findTimeSourceFacts(selected)}
              {selected.isRepeating ? ' · this date only' : ''}
            </span>
          </>
        ) : null}
        <button ref={closeRef} type="button" className="icon-btn cft-close" aria-label="Close Find a time" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <p className={`cft-status${result?.kind === 'blocked' ? ' is-blocked' : ''}`} id={statusId} role="status">
        {!selected || !result ? (
          <>
            <strong>No scheduled sessions to move this week.</strong> <span>Plan a session first, or go to another week.</span>
          </>
        ) : (
          <>
            <strong>{result.message}</strong>
            {result.detail ? <span> {result.detail}</span> : null}
          </>
        )}
      </p>

      {selected && result && result.kind !== 'blocked' ? (
        <ul className="cft-days" aria-label="Openings by day">
          {result.days.map((day) => {
            const dayId = `${headingId}-${day.date}`;
            return (
              <li key={day.date} className={`cft-day${day.isSourceDay ? ' is-source' : ''}`}>
                <span className="cft-day-label" id={dayId}>
                  {day.label}
                  {day.isSourceDay ? (
                    <small>
                      <span className="cft-sr">, now at </span>
                      <span aria-hidden="true">Now </span>
                      {fmtClock(selected.start)}
                    </small>
                  ) : null}
                </span>
                {day.openings.length ? (
                  <div className="cft-times" role="group" aria-labelledby={dayId}>
                    {day.openings.map((o) => (
                      <button
                        key={o.start}
                        type="button"
                        className={`cft-time${o.warnings.length ? ' is-tentative' : ''}`}
                        aria-label={findTimeOpeningLabel(o)}
                        title={o.warnings.length ? o.warnings.join('\n') : undefined}
                        onMouseEnter={() => onPreview(o.date, o.start)}
                        onFocus={() => onPreview(o.date, o.start)}
                        onClick={(e) => choose(e, o.destination)}
                      >
                        {fmtClock(o.start)}
                        {o.warnings.length ? <small aria-hidden="true">Tentative</small> : null}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="cft-day-note">{day.note}</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
