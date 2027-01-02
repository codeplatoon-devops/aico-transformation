import { useEffect, useMemo, useState } from "react";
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
import type { PopupOpenEventArgs } from "@syncfusion/ej2-react-schedule";
import { codebuddyApiBaseUrl } from "../config/staffEnv";
import {
  DENVER,
  instructorResources,
  isSession,
  recurringSessions,
  sessionsToEvents,
  type Session,
} from "./cohortModel";
import "./CohortSchedule.css";

export interface CohortScheduleProps {
  getAuthHeaders: () => Promise<Record<string, string>>;
}

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; sessions: Session[]; recurring: boolean }
  | { kind: "error"; message: string };

function denverToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: DENVER, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function shiftDays(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export default function CohortSchedule({ getAuthHeaders }: CohortScheduleProps) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const base = codebuddyApiBaseUrl();
      if (!base) {
        setState({ kind: "error", message: "The schedule service is not configured for this portal." });
        return;
      }
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(base + "/schedule/instructors", { headers: { ...headers } });
        const body = (await res.json().catch(() => ({}))) as { sessions?: unknown[]; error?: string };
        if (cancelled) return;
        if (!res.ok) {
          setState({ kind: "error", message: body.error || "The cohort schedule could not be loaded (" + res.status + ")." });
          return;
        }
        const sessions = (body.sessions ?? []).filter(isSession);
        if (sessions.length === 0) {
          const today = denverToday();
          setState({ kind: "ready", sessions: recurringSessions(shiftDays(today, -28), shiftDays(today, 120)), recurring: true });
          return;
        }
        setState({ kind: "ready", sessions, recurring: false });
      } catch {
        if (!cancelled) setState({ kind: "error", message: "The cohort schedule could not be loaded. Check your connection and try again." });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getAuthHeaders, reload]);

  const sessions = state.kind === "ready" ? state.sessions : [];
  const events = useMemo(() => sessionsToEvents(sessions), [sessions]);
  const resources = useMemo(() => instructorResources(sessions), [sessions]);
  const selectedDate = useMemo(() => {
    const today = denverToday();
    const next = sessions.find((s) => s.date >= today) ?? sessions[sessions.length - 1];
    return new Date((next?.date ?? today) + "T12:00:00Z");
  }, [sessions]);

  const onPopupOpen = (args: PopupOpenEventArgs) => {
    // Read-only: no built-in editor, quick-info, or delete confirmation.
    args.cancel = true;
  };

  const eventTemplate = (props: { Subject: string }) => (
    <div className="cs-event" title={props.Subject}>
      <span className="cs-event-text">{props.Subject}</span>
    </div>
  );

  return (
    <section className="cs-layout" aria-labelledby="cs-title">
      <div className="cs-head">
        <h2 id="cs-title">Cohort schedule</h2>
        <p className="cs-sub">Foxtrot sessions: Mon and Tue 4:30–8:30 PM, Sat 7:00 AM–4:00 PM, Mountain Time. Labels show who is teaching.</p>
      </div>
      {state.kind === "loading" ? <p role="status">Loading the cohort schedule…</p> : null}
      {state.kind === "error" ? (
        <div className="cs-message" role="alert">
          <p>{state.message}</p>
          <button type="button" className="cs-btn" onClick={() => setReload((n) => n + 1)}>Try again</button>
        </div>
      ) : null}
      {state.kind === "ready" && state.recurring ? (
        <p className="cs-note" role="status">The instructor sheet lists no dated sessions, so the regular Foxtrot days are shown without instructors.</p>
      ) : null}
      {state.kind === "ready" ? (
        <div className="cs-schedule">
          <ScheduleComponent
            id="aico-cohort-schedule"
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
    </section>
  );
}
