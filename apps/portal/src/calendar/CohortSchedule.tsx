import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ScheduleComponent,
  ViewsDirective,
  ViewDirective,
  ResourcesDirective,
  ResourceDirective,
  Inject,
  Day,
  Week,
  WorkWeek,
  Month,
  Agenda,
  MonthAgenda,
  TimelineViews,
  TimelineMonth,
  DragAndDrop,
  Print,
  ExcelExport,
} from "@syncfusion/ej2-react-schedule";
import type {
  ActionEventArgs,
  CellClickEventArgs,
  DragEventArgs,
  PopupOpenEventArgs,
} from "@syncfusion/ej2-react-schedule";
import { ContextMenuComponent } from "@syncfusion/ej2-react-navigations";
import type { BeforeOpenCloseMenuEventArgs, MenuEventArgs, MenuItemModel } from "@syncfusion/ej2-navigations";
import { codebuddyApiBaseUrl } from "../config/staffEnv";
import {
  DENVER,
  NO_INSTRUCTOR,
  instructorResources,
  isSession,
  recurringSessions,
  sessionsToEvents,
  type CohortEvent,
  type Session,
} from "./cohortModel";
import { denverDateKey } from "./calendarModel";
import {
  CLASS_WORK_DAYS,
  CLASS_WORK_HOURS,
  SCHEDULE_END_HOUR,
  SCHEDULE_START_HOUR,
  addSchedulerToolbarActions,
} from "./schedulerConfig";
import { denverWallDate, downloadICalendar } from "./calendarExport";
import CohortEditDialog, { sessionDay, valuesOf, type CellValues, type EditRequest, type SaveResult } from "./CohortEditDialog";
import "./CohortSchedule.css";

export interface CohortScheduleProps {
  getAuthHeaders: () => Promise<Record<string, string>>;
}

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; sessions: Session[]; instructors: string[]; recurring: boolean }
  | { kind: "error"; message: string };

const CELL_READONLY_MESSAGE = "Sessions come from the sheet; add class days there.";

interface CourseQuickInfoData {
  elementType?: "cell" | "event";
  DateKey?: string;
  Subject?: string;
  StartTime?: Date;
  EndTime?: Date;
  Instructor?: string;
  Notes?: string;
  TimeLabel?: string;
}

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
  const menuRef = useRef<ContextMenuComponent>(null);
  const requestRef = useRef(0);
  const editingRef = useRef(false);
  editingRef.current = edit !== null;
  const contextSessionRef = useRef<Session | null>(null);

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
      if (document.visibilityState === "visible" && !editingRef.current) {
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
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const instructorsRef = useRef(instructors);
  instructorsRef.current = instructors;
  const editableRef = useRef(editable);
  editableRef.current = editable;

  const closeQuickInfo = () => {
    scheduleRef.current?.closeQuickInfoPopup();
  };

  const openEdit = useCallback((date: string | undefined, opts?: { clearInstructor?: boolean }) => {
    if (!editableRef.current || !date) return;
    const session = sessionsRef.current.find((s) => s.date === date);
    if (!session || session.instructorValue === undefined) return;
    closeQuickInfo();
    if (opts?.clearInstructor) {
      setEdit({ session, initialInstructor: "-", confirmImmediately: true });
    } else {
      setEdit({ session });
    }
  }, []);

  const save = async (date: string, next: CellValues, expected: CellValues): Promise<SaveResult> => {
    try {
      const headers = await getAuthHeaders();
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
    if (args.type === "Editor") {
      args.cancel = true;
      closeQuickInfo();
      const data = args.data as CourseQuickInfoData | undefined;
      if (data?.DateKey) {
        openEdit(data.DateKey);
      } else {
        setStatus(CELL_READONLY_MESSAGE);
      }
      return;
    }
    if (args.type === "DeleteAlert") {
      args.cancel = true;
      closeQuickInfo();
      setStatus("Sessions cannot be deleted here. Edit or mark 'No class' in the Fox-Instructor Schedule sheet.");
    }
  };

  const onCellDoubleClick = (args: CellClickEventArgs) => {
    args.cancel = true;
    setStatus(CELL_READONLY_MESSAGE);
  };

  const onDragStop = (args: DragEventArgs) => {
    args.cancel = true;
    const schedule = scheduleRef.current;
    if (!schedule || !editableRef.current) return;
    const data = args.data as { DateKey?: string; StartTime?: Date } | undefined;
    const session = sessionsRef.current.find((s) => s.date === data?.DateKey);
    if (!session) return;

    const landedDate = data?.StartTime ? denverDateKey(new Date(data.StartTime)) : session.date;
    if (landedDate !== session.date) {
      setStatus("Sessions cannot be moved to another date. Dates come from the Fox-Instructor Schedule sheet; drag between instructors on the same date to reassign.");
      return;
    }

    if (!schedule.currentView.startsWith("Timeline")) {
      setStatus("Switch to a Timeline (By instructor) view to drag a session to another instructor.");
      return;
    }

    let group = args.groupIndex;
    if (group === undefined || group === null) {
      const target = args.target ?? (args.event ? document.elementFromPoint(args.event.clientX, args.event.clientY) : null);
      const cell = target instanceof Element ? target.closest("[data-group-index]") : null;
      const attr = cell?.getAttribute("data-group-index");
      if (attr !== null && attr !== undefined) group = Number(attr);
    }
    if (group === undefined || group === null || group < 0) return;

    const id = schedule.getResourcesByIndex(group)?.resourceData?.id;
    if (typeof id !== "string") return;
    const targetInstructor =
      id === NO_INSTRUCTOR ? "-" : instructorsRef.current.find((v) => v !== "-" && displayName(v) === id);
    if (targetInstructor === undefined) {
      setStatus("That instructor could not be selected. Open the session to choose an instructor.");
      return;
    }
    const current = valuesOf(session);
    if (targetInstructor === current.instructor || displayName(targetInstructor) === session.instructor) return;
    setStatus("");
    setEdit({ session, initialInstructor: targetInstructor, confirmImmediately: true });
  };

  const onActionBegin = (args: ActionEventArgs) => {
    if (args.requestType === "toolbarItemRendering") {
      addSchedulerToolbarActions(args, {
        onRefresh: () => {
          void load(true);
        },
        onPrint: () => {
          scheduleRef.current?.print();
        },
        onExportIcs: () => {
          // Export ONLY Fox-Instructor Schedule fields.
          downloadICalendar("foxtrot-cohort-schedule", eventsRef.current.map((ev) => ({
            Id: ev.DateKey,
            Subject: ev.Subject,
            StartTime: ev.StartTime,
            EndTime: ev.EndTime,
            IsAllDay: ev.IsAllDay,
            Description: ev.Notes,
            DateKey: ev.DateKey,
          })));
          setStatus("Exported cohort schedule to ICS.");
        },
        onExportExcel: () => {
          // Export ONLY Fox-Instructor Schedule fields.
          const safeExcel = eventsRef.current.map((ev) => ({
            DateKey: ev.DateKey,
            Subject: ev.Subject,
            Instructor: ev.Instructor,
            StartTime: denverWallDate(ev.StartTime),
            EndTime: denverWallDate(ev.EndTime),
            IsAllDay: ev.IsAllDay,
            Notes: ev.Notes,
          }));
          scheduleRef.current?.exportToExcel({
            fileName: "foxtrot-cohort-schedule",
            fields: ["DateKey", "Subject", "Instructor", "StartTime", "EndTime", "IsAllDay", "Notes"],
            customData: safeExcel,
          });
          setStatus("Exported cohort schedule to Excel.");
        },
      });
      return;
    }
    if (args.requestType === "eventCreate" || args.requestType === "eventChange" || args.requestType === "eventRemove") {
      args.cancel = true;
    }
  };

  const contextMenuItems: MenuItemModel[] = useMemo(
    () => [
      { id: "edit-session", text: "Edit session", iconCss: "e-icons e-edit" },
      { id: "clear-instructor", text: "Clear instructor (-)", iconCss: "e-icons e-close" },
      { id: "about-add", text: "About adding sessions", iconCss: "e-icons e-circle-info" },
      { separator: true },
      { id: "go-today", text: "Today", iconCss: "e-icons e-timeline-today" },
      { id: "refresh", text: "Refresh", iconCss: "e-icons e-refresh" },
    ],
    [],
  );

  const onContextMenuBeforeOpen = (args: BeforeOpenCloseMenuEventArgs) => {
    const schedule = scheduleRef.current;
    const menu = menuRef.current;
    if (!schedule || !menu) return;
    const target = args.event?.target as HTMLElement | null;
    if (!target) {
      args.cancel = true;
      return;
    }
    const eventEl = target.closest<HTMLElement>(".e-appointment, .e-agenda-item");
    if (eventEl) {
      const details = schedule.getEventDetails(eventEl) as { DateKey?: string } | undefined;
      const session = sessionsRef.current.find((s) => s.date === details?.DateKey);
      if (session) {
        contextSessionRef.current = session;
        if (editableRef.current && session.instructorValue !== undefined) {
          menu.showItems(["edit-session", "clear-instructor"], true);
        } else {
          menu.hideItems(["edit-session", "clear-instructor"], true);
        }
        menu.hideItems(["about-add"], true);
        return;
      }
    }
    const cellEl = target.closest<HTMLElement>(".e-work-cells, .e-all-day-cells, .e-month-cells");
    if (cellEl) {
      contextSessionRef.current = null;
      menu.hideItems(["edit-session", "clear-instructor"], true);
      menu.showItems(["about-add"], true);
      return;
    }
    args.cancel = true;
  };

  const onContextMenuSelect = (args: MenuEventArgs) => {
    const id = args.item.id;
    const session = contextSessionRef.current;
    if (id === "edit-session" && session) {
      openEdit(session.date);
    } else if (id === "clear-instructor" && session) {
      openEdit(session.date, { clearInstructor: true });
    } else if (id === "about-add") {
      setStatus(CELL_READONLY_MESSAGE);
    } else if (id === "go-today") {
      if (scheduleRef.current) scheduleRef.current.selectedDate = new Date();
    } else if (id === "refresh") {
      void load(true);
    }
  };

  const eventTemplate = (props: CohortEvent) => (
    <div className="cs-event" data-course-date={props.DateKey}>
      <span className="cs-event-text">{props.Subject}</span>
    </div>
  );

  const tooltipTemplate = (props: CohortEvent) => (
    <div className="aico-tooltip">
      <div className="aico-tooltip-title">{props.Subject}</div>
      <div className="aico-tooltip-meta">
        <span>{props.DateKey ? sessionDay(props.DateKey) : ""}</span>
        <span>·</span>
        <span>{props.TimeLabel || "Class session"}</span>
      </div>
      {props.Notes ? <div className="aico-tooltip-tags">{props.Notes}</div> : null}
    </div>
  );

  const quickInfoHeader = (props: CourseQuickInfoData) => {
    const isCell = props.elementType === "cell";
    const cellDate = props.StartTime ? sessionDay(denverDateKey(new Date(props.StartTime))) : "";
    return (
      <div className="aico-qi-head cs-qi-head">
        <div className="aico-qi-title">
          {isCell ? "No session · " + cellDate : props.Subject || "Cohort session"}
        </div>
        <button
          type="button"
          className="aico-qi-close"
          aria-label="Close popup"
          onClick={closeQuickInfo}
        >
          ×
        </button>
      </div>
    );
  };

  const quickInfoContent = (props: CourseQuickInfoData) => {
    if (props.elementType === "cell") {
      return (
        <div className="aico-qi-body">
          <p className="aico-qi-readonly">{CELL_READONLY_MESSAGE}</p>
        </div>
      );
    }
    const session = sessionsRef.current.find((s) => s.date === props.DateKey);
    const notes = session?.notes?.trim() || props.Notes || "";
    const time = props.TimeLabel || (session?.allDay || !session?.start || !session?.end ? "All day" : session.start + "–" + session.end + " MT");
    return (
      <div className="aico-qi-body">
        <dl className="aico-qi-details">
          <div><dt>Date</dt><dd>{props.DateKey ? sessionDay(props.DateKey) : ""}</dd></div>
          <div><dt>Time</dt><dd>{time}</dd></div>
          <div><dt>Instructor</dt><dd>{session?.instructor || props.Instructor || "Instructor not listed"}</dd></div>
          {notes ? <div><dt>Notes</dt><dd>{notes}</dd></div> : null}
        </dl>
      </div>
    );
  };

  const quickInfoFooter = (props: CourseQuickInfoData) => {
    if (props.elementType === "cell") {
      return (
        <div className="aico-qi-foot">
          <button type="button" className="cs-btn" onClick={closeQuickInfo}>
            Close
          </button>
        </div>
      );
    }
    const session = sessionsRef.current.find((s) => s.date === props.DateKey);
    const canEdit = Boolean(editable && session && session.instructorValue !== undefined);
    return (
      <div className="aico-qi-foot">
        {canEdit ? (
          <>
            <button
              type="button"
              className="cs-btn"
              onClick={() => openEdit(props.DateKey, { clearInstructor: true })}
            >
              Clear instructor
            </button>
            <button
              type="button"
              className="cs-btn ce-primary"
              onClick={() => openEdit(props.DateKey)}
            >
              Edit
            </button>
          </>
        ) : (
          <button type="button" className="cs-btn" onClick={closeQuickInfo}>
            Close
          </button>
        )}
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
        {editable ? <p className="cs-sub">Click a session for details and Edit, double-click to edit, or drag between instructors in a Timeline view.</p> : null}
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
        <div className="cs-schedule" id="aico-cohort-schedule-wrap">
          <ScheduleComponent
            id="aico-cohort-schedule"
            ref={scheduleRef}
            height="720px"
            timezone={DENVER}
            currentView="Month"
            selectedDate={selectedDate}
            workDays={CLASS_WORK_DAYS}
            workHours={CLASS_WORK_HOURS}
            startHour={SCHEDULE_START_HOUR}
            endHour={SCHEDULE_END_HOUR}
            showTimeIndicator
            allowKeyboardInteraction
            showQuickInfo
            allowDragAndDrop={editable}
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
              enableTooltip: true,
              tooltipTemplate: tooltipTemplate as unknown as string,
            }}
            quickInfoTemplates={{
              header: quickInfoHeader as unknown as string,
              content: quickInfoContent as unknown as string,
              footer: quickInfoFooter as unknown as string,
            }}
            popupOpen={onPopupOpen}
            cellDoubleClick={onCellDoubleClick}
            dragStop={onDragStop}
            actionBegin={onActionBegin}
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
              <ViewDirective option="Day" />
              <ViewDirective option="Week" />
              <ViewDirective option="WorkWeek" />
              <ViewDirective option="Month" />
              <ViewDirective option="Agenda" />
              <ViewDirective option="MonthAgenda" />
              <ViewDirective option="TimelineDay" displayName="By instructor (Day)" group={{ resources: ["Instructors"] }} allowVirtualScrolling />
              <ViewDirective option="TimelineWeek" displayName="By instructor (Week)" group={{ resources: ["Instructors"] }} allowVirtualScrolling />
              <ViewDirective option="TimelineWorkWeek" displayName="By instructor (Work Week)" group={{ resources: ["Instructors"] }} allowVirtualScrolling />
              <ViewDirective option="TimelineMonth" displayName="By instructor" group={{ resources: ["Instructors"] }} allowVirtualScrolling />
            </ViewsDirective>
            <Inject
              services={[
                Day,
                Week,
                WorkWeek,
                Month,
                Agenda,
                MonthAgenda,
                TimelineViews,
                TimelineMonth,
                DragAndDrop,
                Print,
                ExcelExport,
              ]}
            />
          </ScheduleComponent>
          <ContextMenuComponent
            id="aico-cohort-context-menu"
            ref={menuRef}
            target="#aico-cohort-schedule-wrap"
            items={contextMenuItems}
            beforeOpen={onContextMenuBeforeOpen}
            select={onContextMenuSelect}
          />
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
