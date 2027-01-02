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
  Month,
  Agenda,
  TimelineViews,
  TimelineMonth,
  DragAndDrop,
  Resize,
} from "@syncfusion/ej2-react-schedule";
import type {
  EventClickArgs,
  PopupOpenEventArgs,
  DragEventArgs,
  ResizeEventArgs,
} from "@syncfusion/ej2-react-schedule";
import type { Ticket } from "../tickets/types";
import {
  DENVER,
  assigneeResources,
  denverDateKey,
  dueDateToDate,
  schedulePatch,
  ticketsToEvents,
  undatedTickets,
  type SchedulePatch,
} from "./calendarModel";
import "./TicketCalendar.css";

export interface TicketCalendarProps {
  tickets: Ticket[];
  assignees: string[];
  onOpenTicket: (ticket: Ticket) => void;
  onSchedule: (ticket: Ticket, patch: SchedulePatch) => Promise<boolean>;
}

const PRIORITY_CLASS: Record<Ticket["Priority"], string> = {
  High: "tc-ev-high",
  Medium: "tc-ev-medium",
  Low: "tc-ev-low",
};

export default function TicketCalendar({ tickets, assignees, onOpenTicket, onSchedule }: TicketCalendarProps) {
  const scheduleRef = useRef<ScheduleComponent>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const ticketsRef = useRef(tickets);
  ticketsRef.current = tickets;
  const savingRef = useRef(new Set<string>());
  const [message, setMessage] = useState("");
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [pickDates, setPickDates] = useState<Record<string, string>>({});

  const events = useMemo(() => ticketsToEvents(tickets), [tickets]);
  const undated = useMemo(() => undatedTickets(tickets), [tickets]);
  const resources = useMemo(() => assigneeResources(tickets, []), [tickets, assignees]);

  const findTicket = (id: string | undefined) => ticketsRef.current.find((t) => t.Id === id);

  const save = useCallback(
    async (ticket: Ticket, patch: SchedulePatch) => {
      if (!patch.DueDate && !patch.AssigneeName) return;
      if (savingRef.current.has(ticket.Id)) return;
      savingRef.current.add(ticket.Id);
      setMessage("Saving " + ticket.Id + "…");
      try {
        const ok = await onSchedule(ticket, patch);
        const parts: string[] = [];
        if (patch.DueDate) parts.push("due " + patch.DueDate);
        if (patch.AssigneeName) parts.push("assignee " + patch.AssigneeName);
        setMessage(ok ? "Saved " + ticket.Id + ": " + parts.join(", ") + "." : "Could not save " + ticket.Id + ". The calendar shows the last saved values.");
      } finally {
        savingRef.current.delete(ticket.Id);
      }
    },
    [onSchedule],
  );

  const onPopupOpen = (args: PopupOpenEventArgs) => {
    // No built-in editor or quick-info popup: those render on document.body, outside the React root.
    // Clicking a ticket opens the portal's own detail view instead.
    if (args.type === "Editor" || args.type === "QuickInfo" || args.type === "EditEventInfo" || args.type === "ViewEventInfo") {
      args.cancel = true;
    }
  };

  const onEventClick = (args: EventClickArgs) => {
    args.cancel = true;
    const data = (Array.isArray(args.event) ? args.event[0] : args.event) as { TicketId?: string } | undefined;
    const ticket = findTicket(data?.TicketId);
    if (ticket) onOpenTicket(ticket);
  };

  const rowAssignee = (groupIndex: number | undefined): string | undefined => {
    const schedule = scheduleRef.current;
    if (!schedule || groupIndex === undefined || groupIndex === null || groupIndex < 0) return undefined;
    if (!schedule.currentView.startsWith("Timeline")) return undefined;
    const details = schedule.getResourcesByIndex(groupIndex);
    const id = details?.resourceData?.id;
    return typeof id === "string" ? id : undefined;
  };

  const onDragStop = (args: DragEventArgs) => {
    const data = args.data as { TicketId?: string; StartTime?: Date };
    const ticket = findTicket(data.TicketId);
    if (!ticket || !data.StartTime) return;
    // We save through the portal and reload; stop the Scheduler from editing its own copy.
    args.cancel = true;
    const due = denverDateKey(new Date(data.StartTime));
    let group = args.groupIndex;
    if (group === undefined || group === null) {
      const target = args.target ?? (args.event ? document.elementFromPoint(args.event.clientX, args.event.clientY) : null);
      const cell = target instanceof Element ? target.closest("[data-group-index]") : null;
      const attr = cell?.getAttribute("data-group-index");
      if (attr !== null && attr !== undefined) group = Number(attr);
    }
    void save(ticket, schedulePatch(ticket, due, rowAssignee(group)));
  };

  const onResizeStop = (args: ResizeEventArgs) => {
    const data = args.data as { TicketId?: string; StartTime?: Date; EndTime?: Date };
    const ticket = findTicket(data.TicketId);
    if (!ticket || !data.StartTime || !data.EndTime) return;
    args.cancel = true;
    const start = new Date(data.StartTime);
    const end = new Date(data.EndTime);
    const startKey = denverDateKey(start);
    // Resizing the left edge moves the start; resizing the right edge moves the end.
    const due = startKey !== ticket.DueDate ? startKey : denverDateKey(new Date(end.getTime() - 1));
    void save(ticket, schedulePatch(ticket, due));
  };

  // Drop from the "No due date" list onto a calendar cell.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const onDragOver = (e: DragEvent) => {
      if (!draggingId) return;
      if ((e.target as HTMLElement).closest(".e-work-cells, .e-all-day-cells, .e-month-cells")) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      const id = e.dataTransfer?.getData("text/aico-ticket") || draggingId;
      if (!id) return;
      const cell = (e.target as HTMLElement).closest<HTMLElement>(".e-work-cells, .e-all-day-cells");
      if (!cell) return;
      e.preventDefault();
      const ticket = findTicket(id);
      const schedule = scheduleRef.current;
      if (!ticket || !schedule) return;
      const details = schedule.getCellDetails(cell);
      if (!details?.startTime) return;
      const group = cell.getAttribute("data-group-index");
      const row = group !== null ? rowAssignee(Number(group)) : undefined;
      void save(ticket, schedulePatch(ticket, denverDateKey(details.startTime), row));
      setDraggingId(null);
    };
    wrap.addEventListener("dragover", onDragOver);
    wrap.addEventListener("drop", onDrop);
    return () => {
      wrap.removeEventListener("dragover", onDragOver);
      wrap.removeEventListener("drop", onDrop);
    };
  }, [draggingId, save]);

  const eventTemplate = (props: { Subject: string; Priority: Ticket["Priority"]; Status: string }) => (
    <div className={"tc-event " + PRIORITY_CLASS[props.Priority]} title={props.Subject + " · " + props.Status}>
      <span className="tc-event-text">{props.Subject}</span>
    </div>
  );

  return (
    <div className="tc-layout">
      <aside className="tc-undated" aria-labelledby="tc-undated-title">
        <h3 id="tc-undated-title">No due date ({undated.length})</h3>
        <p className="tc-hint">Drag a ticket onto a day, or pick a date and choose Schedule.</p>
        {undated.length === 0 ? <p className="tc-empty">Every open ticket has a due date.</p> : null}
        <ul className="tc-undated-list">
          {undated.map((t) => (
            <li
              key={t.Id}
              className="tc-undated-item"
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData("text/aico-ticket", t.Id);
                e.dataTransfer.effectAllowed = "move";
                setDraggingId(t.Id);
              }}
              onDragEnd={() => setDraggingId(null)}
            >
              <button type="button" className="tc-undated-open" onClick={() => onOpenTicket(t)}>
                <span className="tc-undated-id">{t.Id}</span> {t.Title}
              </button>
              <div className="tc-undated-schedule">
                <input
                  type="date"
                  aria-label={"Due date for " + t.Id}
                  value={pickDates[t.Id] ?? ""}
                  onChange={(e) => setPickDates((p) => ({ ...p, [t.Id]: e.target.value }))}
                />
                <button
                  type="button"
                  className="tc-btn"
                  disabled={!pickDates[t.Id]}
                  onClick={() => void save(t, { DueDate: pickDates[t.Id] })}
                >
                  Schedule
                </button>
              </div>
            </li>
          ))}
        </ul>
      </aside>
      <div className="tc-main">
        <p className="tc-status" role="status" aria-live="polite">{message}</p>
        <div className="tc-schedule" ref={wrapRef}>
          <ScheduleComponent
            id="aico-ticket-calendar"
            ref={scheduleRef}
            height="720px"
            timezone={DENVER}
            currentView="Month"
            showQuickInfo={false}
            allowDragAndDrop
            allowResizing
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
            dragStop={onDragStop}
            resizeStop={onResizeStop}
          >
            <ResourcesDirective>
              <ResourceDirective
                field="AssigneeKey"
                title="Assignee"
                name="Assignees"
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
                            <ViewDirective option="TimelineMonth" displayName="Timeline by assignee" group={{ resources: ["Assignees"] }} />
            </ViewsDirective>
            <Inject services={[Day, Week, Month, Agenda, TimelineViews, TimelineMonth, DragAndDrop, Resize]} />
          </ScheduleComponent>
        </div>
      </div>
    </div>
  );
}

export { dueDateToDate };
