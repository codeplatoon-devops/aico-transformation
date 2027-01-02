import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Session } from "./cohortModel";

export interface CellValues {
  instructor: string;
  notes: string;
}

export interface EditRequest {
  session: Session;
  initialInstructor?: string;
  confirmImmediately?: boolean;
}

interface Props {
  request: EditRequest;
  instructors: string[];
  onClose: () => void;
  onSave: (date: string, next: CellValues, expected: CellValues) => Promise<SaveResult>;
}

export type SaveResult =
  | { kind: "saved" }
  | { kind: "conflict"; message: string; current: CellValues }
  | { kind: "error"; message: string };

export function valuesOf(s: Session): CellValues {
  return { instructor: s.instructorValue ?? "", notes: s.notes ?? "" };
}

function shown(v: string): string {
  return v === "" ? "(empty)" : v === "-" ? "- (unassigned)" : v;
}

export function sessionDay(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export default function CohortEditDialog({ request, instructors, onClose, onSave }: Props) {
  const [original, setOriginal] = useState<CellValues>(() => valuesOf(request.session));
  const [draft, setDraft] = useState<CellValues>(() => ({
    ...valuesOf(request.session),
    ...(request.initialInstructor !== undefined ? { instructor: request.initialInstructor } : {}),
  }));
  const [confirming, setConfirming] = useState(Boolean(request.confirmImmediately));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState<CellValues | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const savingRef = useRef(false);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => {
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  useEffect(() => {
    const first = dialogRef.current?.querySelector<HTMLElement>("[data-autofocus]");
    first?.focus();
  }, [confirming]);

  const changed = draft.instructor !== original.instructor || draft.notes !== original.notes;
  const hidesSession =
    draft.notes !== original.notes && /\bno class\b/i.test(draft.notes);

  const options = instructors.includes(original.instructor) ? instructors : [original.instructor, ...instructors];

  const close = () => {
    if (!savingRef.current) onClose();
  };

  const save = async () => {
    if (!changed || savingRef.current || conflict) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      const result = await onSave(request.session.date, draft, original);
      if (result.kind === "saved") {
        onClose();
      } else if (result.kind === "conflict") {
        setConflict(result.current);
        setError(result.message);
      } else {
        setError(result.message);
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return createPortal(
    <div className="ce-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div
        className="ce-dialog"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ce-title"
        aria-describedby="ce-date"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            close();
          }
          if (e.key === "Tab") {
            const items = Array.from(
              dialogRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled), select:not(:disabled), textarea:not(:disabled)") ?? [],
            );
            if (!items.length) {
              e.preventDefault();
              return;
            }
            const first = items[0];
            const last = items[items.length - 1];
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first.focus();
            }
          }
        }}
      >
        <h2 id="ce-title">{confirming ? "Confirm schedule change" : "Edit class session"}</h2>
        <p id="ce-date" className="ce-date">Foxtrot · {sessionDay(request.session.date)}</p>

        {error ? <div className="ce-error" role="alert">{error}</div> : null}
        {conflict ? (
          <div className="ce-current">
            <p><strong>Current values in the sheet</strong></p>
            <p>Instructor: {shown(conflict.instructor)}</p>
            <p>Notes: {shown(conflict.notes)}</p>
          </div>
        ) : null}

        {!confirming ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (changed) {
                setError("");
                setConfirming(true);
              }
            }}
          >
            <label className="ce-field">
              <span>Instructor</span>
              <select
                data-autofocus
                value={draft.instructor}
                onChange={(e) => setDraft({ ...draft, instructor: e.target.value })}
              >
                {options.map((o) => <option key={o} value={o}>{shown(o)}</option>)}
              </select>
            </label>
            <label className="ce-field">
              <span>Notes</span>
              <textarea
                rows={4}
                maxLength={1000}
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </label>
            <p className="ce-hint">The date stays the same. Change dates or add rows in the instructor sheet.</p>
            <div className="ce-actions">
              <button type="button" className="cs-btn" onClick={close}>Cancel</button>
              <button type="submit" className="cs-btn ce-primary" disabled={!changed}>Review changes</button>
            </div>
          </form>
        ) : (
          <>
            <table className="ce-changes">
              <thead>
                <tr><th scope="col">Field</th><th scope="col">Current</th><th scope="col">New</th></tr>
              </thead>
              <tbody>
                {draft.instructor !== original.instructor ? (
                  <tr>
                    <th scope="row">Instructor</th>
                    <td>{shown(original.instructor)}</td>
                    <td><span aria-hidden="true">→ </span>{shown(draft.instructor)}</td>
                  </tr>
                ) : null}
                {draft.notes !== original.notes ? (
                  <tr>
                    <th scope="row">Notes</th>
                    <td>{shown(original.notes)}</td>
                    <td><span aria-hidden="true">→ </span>{shown(draft.notes)}</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            <p className="ce-hint">Saving writes this change to the Fox-Instructor Schedule sheet.</p>
            {hidesSession ? <p className="ce-hint">A note containing "No class" hides this session from the calendar. You can edit it again in the sheet.</p> : null}
            <div className="ce-actions">
              {conflict ? (
                <>
                  <button type="button" className="cs-btn" onClick={close}>Cancel</button>
                  <button
                    type="button"
                    className="cs-btn ce-primary"
                    onClick={() => {
                      setOriginal(conflict);
                      setDraft(conflict);
                      setConflict(null);
                      setError("");
                      setConfirming(false);
                    }}
                  >
                    Load current values
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="cs-btn" disabled={saving} onClick={() => setConfirming(false)}>Back</button>
                  <button type="button" className="cs-btn" data-autofocus disabled={saving} onClick={close}>Cancel</button>
                  <button type="button" className="cs-btn ce-primary" disabled={saving || !changed} onClick={() => void save()}>
                    {saving ? "Saving…" : "Confirm and save"}
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
