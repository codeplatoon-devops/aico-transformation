import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ScheduleComponent,
  ViewsDirective,
  ViewDirective,
  ResourcesDirective,
  ResourceDirective,
  Inject,
  Week,
  Month,
  Agenda,
  TimelineViews,
  TimelineMonth,
} from "@syncfusion/ej2-react-schedule";
import type { PopupOpenEventArgs, EventClickArgs } from "@syncfusion/ej2-react-schedule";
import { codebuddyApiBaseUrl } from "../config/staffEnv";
import {
  DENVER,
  NO_INSTRUCTOR,
  instructorResources,
  isSession,
  recurringSessions,
  sessionsToEvents,
  type Session,
} from "./cohortModel";
import CohortEditDialog, { sessionDay, valuesOf, type CellValues, type EditRequest, type SaveResult } from "./CohortEditDialog";
import "./CohortSchedule.css";

export interface CohortScheduleProps {
  getAuthHeaders: () => Promise<Record<string, string>>;
}

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; sessions: Session[]; instructors: string[]; recurring: boolean }
  | { kind: "error"; message: string };

const DRAG_TYPE = "text/aico-course-session";

function denverToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: DENVER, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function shiftDays(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function displayName(value: string): string {
  const name = value.trim();
  return name === name.toUpperCase() || name === name.toLowerCase()
    ? name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
    : name;
}

export default function CohortSchedule({ getAuthHeaders }: CohortScheduleProps) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [status, setStatus] = useState("");
  const [edit, setEdit] = useState<EditRequest | null>(null);
  const scheduleRef = useRef<ScheduleComponent>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef(0);
  const editingRef = useRef(false);
  editingRef.current = edit !== null;
  const draggingRef = useRef<string | null>(null);

  const load = useCallback(
    async (refresh: boolean, background = false) => {
      const base = codebuddyApiBaseUrl();
      if (!base) {
        setState({ kind: "error", message: "The schedule service is not configured for this portal." });
        return;
      }
      const seq = ++requestRef.current;
      if (!background) setRefreshing(true);
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(base + "/schedule/instructors" + (refresh ? "?refresh=1" : ""), { headers: { ...headers } });
        const body = (await res.json().catch(() => ({}))) as { sessions?: unknown[]; instructors?: unknown[]; error?: string };
        if (seq !== requestRef.current) return;
        if (!res.ok) {
          const message = body.error || "The cohort schedule could not be loaded (" + res.status + ").";
          if (background) {
            setStatus("Could not update the schedule automatically. " + message);
          } else {
            setState({ kind: "error", message });
          }
          return;
        }
        const sessions = (body.sessions ?? []).filter(isSession);
        const instructors = (body.instructors ?? []).filter((v): v is string => typeof v === "string");
        let next: LoadState;
        if (sessions.length === 0) {
          const today = denverToday();
          next = { kind: "ready", sessions: recurringSessions(shiftDays(today, -28), shiftDays(today, 120)), instructors, recurring: true };
        } else {
          next = { kind: "ready", sessions, instructors, recurring: false };
        }
        setState((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        setStatus((prev) => (prev.startsWith("Could not update the schedule automatically.") ? "" : prev));
        if (!background && refresh) setStatus("Schedule refreshed.");
      } catch {
        if (seq !== requestRef.current) return;
        const message = "The cohort schedule could not be loaded. Check your connection and try again.";
        if (background) setStatus("Could not update the schedule automatically. Check your connection.");
        else setState({ kind: "error", message });
      } finally {
        if (seq === requestRef.current) setRefreshing(false);
      }
    },
    [getAuthHeaders],
  );

  useEffect(() => {
    void load(false);
    const poll = () => {
      if (document.visibilityState === "visible" && !editingRef.current && !draggingRef.current) {
        void load(false, true);
      }
    };
    const timer = window.setInterval(poll, 60000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      requestRef.current += 1;
    };
  }, [load]);

  const sessions = useMemo(() => (state.kind === "ready" ? state.sessions : []), [state]);
  const instructors = useMemo(() => (state.kind === "ready" ? state.instructors : []), [state]);
  const editable = state.kind === "ready" && !state.recurring;
  const events = useMemo(() => sessionsToEvents(sessions), [sessions]);
  const resources = useMemo(() => {
    const list = instructorResources(sessions);
    // Include every known instructor so a session can be dragged to any of them.
    const colors = ["#3b6fd8", "#2e8b6a", "#b5651d", "#8a4fbf", "#c2415d", "#0f7c8c"];
    for (const value of instructors) {
      if (value === "-") continue;
      const name = displayName(value);
      if (!list.some((r) => r.id === name)) {
        const extra = { id: name, text: name, color: colors[list.length % colors.length] };
        const unassigned = list.findIndex((r) => r.id === NO_INSTRUCTOR);
        if (unassigned >= 0) list.splice(unassigned, 0, extra);
        else list.push(extra);
      }
    }
    return list;
  }, [sessions, instructors]);

  const initialDate = useRef<Date | null>(null);
  if (state.kind === "ready" && !initialDate.current) {
    const today = denverToday();
    const next = sessions.find((s) => s.date >= today) ?? sessions[sessions.length - 1];
    initialDate.current = new Date((next?.date ?? today) + "T12:00:00Z");
  }
  const selectedDate = initialDate.current ?? new Date(denverToday() + "T12:00:00Z");

  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const instructorsRef = useRef(instructors);
  instructorsRef.current = instructors;
  const editableRef = useRef(editable);
  editableRef.current = editable;

  const openEdit = useCallback((date: string | undefined) => {
    if (!editableRef.current || !date) return;
    const session = sessionsRef.current.find((s) => s.date === date);
    if (session && session.instructorValue !== undefined) setEdit({ session });
  }, []);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;

    const onDragStart = (e: DragEvent) => {
      const item = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-course-date]") : null;
      if (!item || !editableRef.current || scheduleRef.current?.currentView !== "TimelineMonth") return;
      const date = item.getAttribute("data-course-date");
      if (!date) return;
      draggingRef.current = date;
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData(DRAG_TYPE, date);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (!draggingRef.current) return;
      const cell = e.target instanceof Element ? e.target.closest("[data-group-index]") : null;
      if (cell && wrap.contains(cell)) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      }
    };
    const onDrop = (e: DragEvent) => {
      const date = draggingRef.current;
      draggingRef.current = null;
      if (!date) return;
      e.preventDefault();
      const schedule = scheduleRef.current;
      if (!schedule || schedule.currentView !== "TimelineMonth") return;
      const cell = e.target instanceof Element ? e.target.closest("[data-group-index]") : null;
      if (!cell) return;
      const group = Number(cell.getAttribute("data-group-index"));
      const id = schedule.getResourcesByIndex(group)?.resourceData?.id;
      const session = sessionsRef.current.find((s) => s.date === date);
      if (!session || typeof id !== "string") return;
      const target =
        id === NO_INSTRUCTOR ? "-" : instructorsRef.current.find((v) => v !== "-" && displayName(v) === id);
      if (target === undefined) {
        setStatus("That instructor could not be selected. Open the session to choose an instructor.");
        return;
      }
      const current = valuesOf(session);
      if (target === current.instructor || displayName(target) === session.instructor) return;
      setStatus("");
      setEdit({ session, initialInstructor: target, confirmImmediately: true });
    };
    const onDragEnd = () => {
      draggingRef.current = null;
    };

    wrap.addEventListener("dragstart", onDragStart);
    wrap.addEventListener("dragover", onDragOver);
    wrap.addEventListener("drop", onDrop);
    wrap.addEventListener("dragend", onDragEnd);
    return () => {
      wrap.removeEventListener("dragstart", onDragStart);
      wrap.removeEventListener("dragover", onDragOver);
      wrap.removeEventListener("drop", onDrop);
      wrap.removeEventListener("dragend", onDragEnd);
    };
  }, [state.kind]);

  const save = async (date: string, next: CellValues, expected: CellValues): Promise<SaveResult> => {
    try {
      const headers = await getAuthHeaders();
      // Ignore any read that started before this write.
      requestRef.current += 1;
      setRefreshing(false);
      const res = await fetch(codebuddyApiBaseUrl() + "/schedule/instructors/" + encodeURIComponent(date), {
        method: "PATCH",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ instructor: next.instructor, notes: next.notes, expected }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; current?: CellValues };
      if (res.status === 409 && body.current) {
        void load(true, true);
        return { kind: "conflict", message: body.error || "This session changed in the sheet.", current: body.current };
      }
      if (!res.ok) return { kind: "error", message: body.error || "The change could not be saved (" + res.status + ")." };
      setStatus("Saved the change for " + sessionDay(date) + " to the sheet.");
      void load(true, true);
      return { kind: "saved" };
    } catch {
      return { kind: "error", message: "The change could not be saved. Check your connection and refresh the calendar." };
    }
  };

  const onPopupOpen = (args: PopupOpenEventArgs) => {
    // The built-in editor and popups stay off; editing uses the portal's own dialog.
    args.cancel = true;
  };

  const onEventClick = (args: EventClickArgs) => {
    args.cancel = true;
    const data = (Array.isArray(args.event) ? args.event[0] : args.event) as { DateKey?: string } | undefined;
    openEdit(data?.DateKey);
  };

  const eventTemplate = (props: { Subject: string; DateKey?: string }) => {
    const session = sessionsRef.current.find((s) => s.date === props.DateKey);
    const title = props.Subject + (session?.notes ? "\n" + session.notes : "");
    return (
      <div className="cs-event" title={title} data-course-date={props.DateKey} draggable={editable}>
        <span className="cs-event-text">{props.Subject}</span>
      </div>
    );
  };

  return (
    <section className="cs-layout" aria-labelledby="cs-title">
      <div className="cs-head">
        <div className="cs-title-row">
          <h2 id="cs-title">Cohort schedule</h2>
          <button type="button" className="cs-btn" disabled={refreshing} onClick={() => void load(true)}>
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>
        <p className="cs-sub">Foxtrot sessions: Mon and Tue 4:30–8:30 PM, Sat 7:00 AM–4:00 PM, Mountain Time. Labels show who is teaching.</p>
        {editable ? <p className="cs-sub">Select a session to edit its instructor or notes. In By instructor, drag a session to another instructor.</p> : null}
      </div>
      <p className="cs-note" role="status" aria-live="polite">{status}</p>
      {state.kind === "loading" ? <p role="status">Loading the cohort schedule…</p> : null}
      {state.kind === "error" ? (
        <div className="cs-message" role="alert">
          <p>{state.message}</p>
          <button type="button" className="cs-btn" onClick={() => void load(true)}>Try again</button>
        </div>
      ) : null}
      {state.kind === "ready" && state.recurring ? (
        <p className="cs-note" role="status">The instructor sheet lists no dated sessions, so the regular Foxtrot days are shown without instructors.</p>
      ) : null}
      {state.kind === "ready" ? (
        <div className="cs-schedule" ref={wrapRef}>
          <ScheduleComponent
            id="aico-cohort-schedule"
            ref={scheduleRef}
            height="720px"
            timezone={DENVER}
            currentView="Month"
            selectedDate={selectedDate}
            readonly
            showQuickInfo={false}
            allowDragAndDrop={false}
            allowResizing={false}
            eventSettings={{
              dataSource: events as unknown as Record<string, unknown>[],
              fields: {
                id: "Id",
                subject: { name: "Subject" },
                startTime: { name: "StartTime" },
                endTime: { name: "EndTime" },
                isAllDay: { name: "IsAllDay" },
              },
              template: eventTemplate as unknown as string,
            }}
            popupOpen={onPopupOpen}
            eventClick={onEventClick}
          >
            <ResourcesDirective>
              <ResourceDirective
                field="InstructorKey"
                title="Instructor"
                name="Instructors"
                allowMultiple={false}
                dataSource={resources as unknown as Record<string, unknown>[]}
                textField="text"
                idField="id"
                colorField="color"
              />
            </ResourcesDirective>
            <ViewsDirective>
              <ViewDirective option="Month" />
              <ViewDirective option="Week" />
              <ViewDirective option="Agenda" />
              <ViewDirective option="TimelineMonth" displayName="By instructor" group={{ resources: ["Instructors"] }} />
            </ViewsDirective>
            <Inject services={[Week, Month, Agenda, TimelineViews, TimelineMonth]} />
          </ScheduleComponent>
        </div>
      ) : null}
      {editable ? (
        <label className="cs-pick">
          <span>Edit a session</span>
          <select
            value=""
            onChange={(e) => openEdit(e.target.value)}
          >
            <option value="">Choose a date…</option>
            {sessions.map((s) => (
              <option key={s.date} value={s.date}>
                {s.date} · {s.instructor || "Instructor not listed"}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {edit ? (
        <CohortEditDialog
          request={edit}
          instructors={instructors}
          onClose={() => setEdit(null)}
          onSave={save}
        />
      ) : null}
    </section>
  );
}
