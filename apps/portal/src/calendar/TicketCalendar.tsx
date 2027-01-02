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
  Resize,
  Print,
  ExcelExport,
} from "@syncfusion/ej2-react-schedule";
import type {
  ActionEventArgs,
  CellClickEventArgs,
  DragEventArgs,
  PopupOpenEventArgs,
  ResizeEventArgs,
  SelectEventArgs,
} from "@syncfusion/ej2-react-schedule";
import { ContextMenuComponent } from "@syncfusion/ej2-react-navigations";
import type { BeforeOpenCloseMenuEventArgs, MenuEventArgs, MenuItemModel } from "@syncfusion/ej2-navigations";
import type { Ticket, TicketPriority, TicketStatus, TicketType } from "../tickets/types";
import type { TicketPatch } from "../tickets/dataSource";
import {
  DENVER,
  UNASSIGNED,
  assigneeResources,
  denverDateKey,
  dueDateToDate,
  schedulePatch,
  ticketsToEvents,
  undatedTickets,
  type CalendarEvent,
  type SchedulePatch,
} from "./calendarModel";
import {
  CLASS_WORK_DAYS,
  CLASS_WORK_HOURS,
  SCHEDULE_END_HOUR,
  SCHEDULE_START_HOUR,
  addSchedulerToolbarActions,
  customLabelsOnly,
} from "./schedulerConfig";
import { downloadICalendar } from "./calendarExport";
import TicketCalendarEditor, { type TicketEditorRequest } from "./TicketCalendarEditor";
import "./TicketCalendar.css";

export interface TicketCalendarProps {
  tickets: Ticket[];
  assignees: string[];
  writesEnabled?: boolean;
  onOpenTicket: (ticket: Ticket) => void;
  onSchedule: (ticket: Ticket, patch: SchedulePatch) => Promise<boolean>;
  onSaveTicket: (ticket: Ticket, patch: TicketPatch) => Promise<{ ok: boolean; error?: string }>;
  onCreateTicket: (draft: {
    Title: string;
    Type: TicketType;
    Status: TicketStatus;
    Priority: TicketPriority;
    AssigneeName: string;
    DueDate: string;
    Labels: string[];
    Body: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onCloseTicket: (ticket: Ticket) => Promise<{ ok: boolean; error?: string }>;
  onRefresh: () => Promise<void> | void;
}

const PRIORITY_CLASS: Record<Ticket["Priority"], string> = {
  High: "tc-ev-high",
  Medium: "tc-ev-medium",
  Low: "tc-ev-low",
};

interface QuickInfoData {
  elementType?: "cell" | "event";
  TicketId?: string;
  Subject?: string;
  StartTime?: Date;
  EndTime?: Date;
  Priority?: Ticket["Priority"];
  Status?: Ticket["Status"];
  Assignee?: string;
  DueDate?: string;
  Labels?: string[];
  groupIndex?: number;
}

export default function TicketCalendar({
  tickets,
  assignees,
  writesEnabled = true,
  onOpenTicket,
  onSchedule,
  onSaveTicket,
  onCreateTicket,
  onCloseTicket,
  onRefresh,
}: TicketCalendarProps) {
  const scheduleRef = useRef<ScheduleComponent>(null);
  const menuRef = useRef<ContextMenuComponent>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const quickTitleRef = useRef<HTMLInputElement>(null);
  const ticketsRef = useRef(tickets);
  ticketsRef.current = tickets;
  const writesRef = useRef(writesEnabled);
  writesRef.current = writesEnabled;
  const savingRef = useRef(new Set<string>());
  const contextTargetRef = useRef<{ ticket?: Ticket; dueDate?: string; assignee?: string }>({});

  const [message, setMessage] = useState("");
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [pickDates, setPickDates] = useState<Record<string, string>>({});
  const [editor, setEditor] = useState<TicketEditorRequest | null>(null);
  const [quickSaving, setQuickSaving] = useState(false);
  const quickSavingRef = useRef(false);

  const events = useMemo(() => ticketsToEvents(tickets), [tickets]);
  const undated = useMemo(() => undatedTickets(tickets), [tickets]);
  const resources = useMemo(() => assigneeResources(tickets, []), [tickets]);

  const findTicket = (id: string | undefined) => ticketsRef.current.find((t) => t.Id === id);

  const rowAssignee = useCallback((groupIndex: number | undefined): string | undefined => {
    const schedule = scheduleRef.current;
    if (!schedule || groupIndex === undefined || groupIndex === null || groupIndex < 0) return undefined;
    if (!schedule.currentView.startsWith("Timeline")) return undefined;
    const details = schedule.getResourcesByIndex(groupIndex);
    const id = details?.resourceData?.id;
    return typeof id === "string" ? id : undefined;
  }, []);

  const save = useCallback(
    async (ticket: Ticket, patch: SchedulePatch) => {
      if (!writesRef.current) {
        setMessage("Read-only mode: cannot update ticket schedule.");
        return;
      }
      if (!patch.DueDate && !patch.AssigneeName) return;
      if (savingRef.current.has(ticket.Id)) return;
      savingRef.current.add(ticket.Id);
      setMessage("Saving " + ticket.Id + "…");
      try {
        const ok = await onSchedule(ticket, patch);
        const parts: string[] = [];
        if (patch.DueDate) parts.push("due " + patch.DueDate);
        if (patch.AssigneeName) parts.push("assignee " + patch.AssigneeName);
        setMessage(
          ok
            ? "Saved " + ticket.Id + ": " + parts.join(", ") + "."
            : "Could not save " + ticket.Id + ". The calendar shows the last saved values.",
        );
      } finally {
        savingRef.current.delete(ticket.Id);
      }
    },
    [onSchedule],
  );

  const closeQuickInfo = () => {
    scheduleRef.current?.closeQuickInfoPopup();
  };

  const openCreateForDate = useCallback(
    (date: Date | undefined, groupIndex?: number, initialTitle?: string) => {
      closeQuickInfo();
      const dueDate = date ? denverDateKey(new Date(date)) : denverDateKey(new Date());
      const rawAssignee = rowAssignee(groupIndex);
      const assigneeName = rawAssignee && rawAssignee !== UNASSIGNED ? rawAssignee : undefined;
      setEditor({ mode: "create", dueDate, assigneeName, initialTitle });
    },
    [rowAssignee],
  );

  const handleQuickCreate = async (date: Date | undefined, groupIndex?: number) => {
    if (!writesRef.current) {
      setMessage("Read-only mode: creating issues is disabled.");
      return;
    }
    if (quickSavingRef.current) {
      setMessage("A ticket is already being created. Wait for it to finish.");
      return;
    }
    const title = quickTitleRef.current?.value.trim() || "";
    if (!title) {
      openCreateForDate(date, groupIndex);
      return;
    }
    quickSavingRef.current = true;
    const submittedInput = quickTitleRef.current;
    setQuickSaving(true);
    setMessage("Creating ticket…");
    try {
      const dueDate = date ? denverDateKey(new Date(date)) : denverDateKey(new Date());
      const rawAssignee = rowAssignee(groupIndex);
      const res = await onCreateTicket({
        Title: title,
        Type: "Task",
        Status: "Triage",
        Priority: "Medium",
        AssigneeName: rawAssignee && rawAssignee !== UNASSIGNED ? rawAssignee : "Unassigned",
        DueDate: dueDate,
        Labels: [],
        Body: "",
      });
      if (res.ok) {
        // Do not dismiss a different popup opened while this ticket was saving.
        if (quickTitleRef.current === submittedInput) closeQuickInfo();
        setMessage("Created ticket due " + dueDate + ".");
      } else {
        setMessage(res.error || "Could not create ticket.");
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not create ticket.");
    } finally {
      quickSavingRef.current = false;
      setQuickSaving(false);
    }
  };

  const onPopupOpen = (args: PopupOpenEventArgs) => {
    if (args.type === "Editor") {
      args.cancel = true;
      closeQuickInfo();
      const data = args.data as QuickInfoData | undefined;
      const ticket = findTicket(data?.TicketId);
      if (ticket) {
        setEditor({ mode: "edit", ticket });
      } else {
        openCreateForDate(data?.StartTime, data?.groupIndex);
      }
      return;
    }
    if (args.type === "DeleteAlert") {
      args.cancel = true;
      closeQuickInfo();
      const data = args.data as QuickInfoData | undefined;
      const ticket = findTicket(data?.TicketId);
      if (ticket) setEditor({ mode: "edit", ticket, confirmClose: true });
    }
  };

  const onCellDoubleClick = (args: CellClickEventArgs) => {
    args.cancel = true;
    openCreateForDate(args.startTime, args.groupIndex);
  };

  const onSelect = (args: SelectEventArgs) => {
    if (args.requestType === "cellSelect" && args.data && Array.isArray(args.data) && args.data.length > 1) {
      const first = args.data[0] as { StartTime?: Date; groupIndex?: number } | undefined;
      if (first?.StartTime) openCreateForDate(first.StartTime, first.groupIndex);
    }
  };

  const onActionBegin = (args: ActionEventArgs) => {
    if (args.requestType === "toolbarItemRendering") {
      addSchedulerToolbarActions(args, {
        onRefresh: () => {
          setMessage("Refreshing tickets…");
          void Promise.resolve(onRefresh()).then(() => setMessage("Tickets refreshed."));
        },
        onPrint: () => {
          scheduleRef.current?.print();
        },
        onExportIcs: () => {
          downloadICalendar("aico-ticket-schedule", ticketsToEvents(ticketsRef.current).map((ev) => ({
            Id: ev.Id,
            Subject: ev.Subject,
            StartTime: ev.StartTime,
            EndTime: ev.EndTime,
            IsAllDay: true,
            DateKey: ev.DueDate,
          })));
          setMessage("Exported ticket calendar to ICS.");
        },
        onExportExcel: () => {
          scheduleRef.current?.exportToExcel({
            fileName: "aico-ticket-schedule",
            fields: ["TicketId", "Subject", "Status", "Priority", "Assignee", "DueDate", "StartTime", "EndTime"],
          });
          setMessage("Exported ticket calendar to Excel.");
        },
      });
      return;
    }
    if (args.requestType === "eventCreate" || args.requestType === "eventChange" || args.requestType === "eventRemove") {
      args.cancel = true;
    }
  };

  const onDragStop = (args: DragEventArgs) => {
    const data = args.data as { TicketId?: string; StartTime?: Date };
    const ticket = findTicket(data.TicketId);
    if (!ticket || !data.StartTime) return;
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
      const cell = (e.target as HTMLElement).closest<HTMLElement>(".e-work-cells, .e-all-day-cells, .e-month-cells");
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
  }, [draggingId, rowAssignee, save]);

  const contextMenuItems: MenuItemModel[] = useMemo(
    () => [
      { id: "open-ticket", text: "Open full ticket", iconCss: "e-icons e-open-link" },
      { id: "edit-ticket", text: "Edit ticket", iconCss: "e-icons e-edit" },
      { id: "close-ticket", text: "Close issue", iconCss: "e-icons e-trash" },
      { id: "new-ticket", text: "New ticket on this date", iconCss: "e-icons e-plus" },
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
      const details = schedule.getEventDetails(eventEl) as { TicketId?: string } | undefined;
      const ticket = findTicket(details?.TicketId);
      if (ticket) {
        contextTargetRef.current = { ticket };
        menu.showItems(["open-ticket", "edit-ticket", "close-ticket"], true);
        menu.hideItems(["new-ticket"], true);
        return;
      }
    }
    const cellEl = target.closest<HTMLElement>(".e-work-cells, .e-all-day-cells, .e-month-cells");
    if (cellEl) {
      const cell = schedule.getCellDetails(cellEl);
      const groupAttr = cellEl.getAttribute("data-group-index");
      const rawAssignee = groupAttr !== null ? rowAssignee(Number(groupAttr)) : undefined;
      contextTargetRef.current = {
        dueDate: cell?.startTime ? denverDateKey(cell.startTime) : denverDateKey(new Date()),
        assignee: rawAssignee && rawAssignee !== UNASSIGNED ? rawAssignee : undefined,
      };
      menu.hideItems(["open-ticket", "edit-ticket", "close-ticket"], true);
      menu.showItems(["new-ticket"], true);
      return;
    }
    args.cancel = true;
  };

  const onContextMenuSelect = (args: MenuEventArgs) => {
    const id = args.item.id;
    const ctx = contextTargetRef.current;
    if (id === "open-ticket" && ctx.ticket) {
      onOpenTicket(ctx.ticket);
    } else if (id === "edit-ticket" && ctx.ticket) {
      setEditor({ mode: "edit", ticket: ctx.ticket });
    } else if (id === "close-ticket" && ctx.ticket) {
      setEditor({ mode: "edit", ticket: ctx.ticket, confirmClose: true });
    } else if (id === "new-ticket") {
      setEditor({ mode: "create", dueDate: ctx.dueDate || denverDateKey(new Date()), assigneeName: ctx.assignee });
    } else if (id === "go-today") {
      if (scheduleRef.current) scheduleRef.current.selectedDate = new Date();
    } else if (id === "refresh") {
      void Promise.resolve(onRefresh()).then(() => setMessage("Tickets refreshed."));
    }
  };

  const eventTemplate = (props: CalendarEvent) => (
    <div className={"tc-event " + PRIORITY_CLASS[props.Priority]}>
      <span className="tc-event-text">{props.Subject}</span>
    </div>
  );

  const tooltipTemplate = (props: CalendarEvent) => {
    const custom = customLabelsOnly(props.Labels);
    return (
      <div className="aico-tooltip">
        <div className="aico-tooltip-title">{props.Subject}</div>
        <div className="aico-tooltip-meta">
          <span>{props.Status}</span>
          <span>·</span>
          <span>{props.Priority}</span>
          <span>·</span>
          <span>{props.Assignee}</span>
        </div>
        <div className="aico-tooltip-meta">Due {props.DueDate}</div>
        {custom.length ? <div className="aico-tooltip-tags">{custom.join(", ")}</div> : null}
      </div>
    );
  };

  const quickInfoHeader = (props: QuickInfoData) => {
    const isCell = props.elementType === "cell";
    const due = props.StartTime ? denverDateKey(new Date(props.StartTime)) : "";
    return (
      <div className={"aico-qi-head" + (!isCell && props.Priority ? " " + PRIORITY_CLASS[props.Priority] : "")}>
        <div className="aico-qi-title">
          {isCell ? "New ticket · " + due : props.Subject || "Ticket"}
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

  const quickInfoContent = (props: QuickInfoData) => {
    if (props.elementType === "cell") {
      const due = props.StartTime ? denverDateKey(new Date(props.StartTime)) : denverDateKey(new Date());
      return (
        <div className="aico-qi-body">
          <label className="aico-qi-field">
            <span>Title</span>
            <input
              ref={quickTitleRef}
              type="text"
              placeholder="Quick-create ticket title…"
              disabled={!writesEnabled || quickSaving}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleQuickCreate(props.StartTime, props.groupIndex);
                }
              }}
            />
          </label>
          <p className="aico-qi-meta">Due date: <strong>{due}</strong> (America/Denver)</p>
        </div>
      );
    }
    const ticket = findTicket(props.TicketId);
    const custom = customLabelsOnly(ticket?.Labels ?? props.Labels);
    return (
      <div className="aico-qi-body">
        <dl className="aico-qi-details">
          <div><dt>Status</dt><dd>{ticket?.Status ?? props.Status}</dd></div>
          <div><dt>Priority</dt><dd>{ticket?.Priority ?? props.Priority}</dd></div>
          <div><dt>Assignee</dt><dd>{ticket?.AssigneeName ?? props.Assignee ?? "Unassigned"}</dd></div>
          <div><dt>Due</dt><dd>{ticket?.DueDate ?? props.DueDate}</dd></div>
        </dl>
        {custom.length > 0 ? (
          <div className="tce-chips">
            {custom.map((l) => <span key={l} className="tce-chip">{l}</span>)}
          </div>
        ) : null}
      </div>
    );
  };

  const quickInfoFooter = (props: QuickInfoData) => {
    if (props.elementType === "cell") {
      return (
        <div className="aico-qi-foot">
          <button
            type="button"
            className="cs-btn"
            disabled={quickSaving}
            onClick={() => openCreateForDate(props.StartTime, props.groupIndex, quickTitleRef.current?.value)}
          >
            More details
          </button>
          <button
            type="button"
            className="cs-btn ce-primary"
            disabled={!writesEnabled || quickSaving}
            onClick={() => void handleQuickCreate(props.StartTime, props.groupIndex)}
          >
            {quickSaving ? "Creating…" : "Create"}
          </button>
        </div>
      );
    }
    const ticket = findTicket(props.TicketId);
    if (!ticket) return null;
    return (
      <div className="aico-qi-foot">
        <button
          type="button"
          className="cs-btn"
          onClick={() => {
            closeQuickInfo();
            onOpenTicket(ticket);
          }}
        >
          Open full ticket
        </button>
        <button
          type="button"
          className="cs-btn ce-primary"
          disabled={!writesEnabled}
          onClick={() => {
            closeQuickInfo();
            setEditor({ mode: "edit", ticket });
          }}
        >
          Edit
        </button>
        <button
          type="button"
          className="cs-btn tce-danger-outline"
          disabled={!writesEnabled}
          onClick={() => {
            closeQuickInfo();
            setEditor({ mode: "edit", ticket, confirmClose: true });
          }}
        >
          Close issue
        </button>
      </div>
    );
  };

  return (
    <div className="tc-layout">
      <aside className="tc-undated" aria-labelledby="tc-undated-title">
        <h3 id="tc-undated-title">No due date ({undated.length})</h3>
        <p className="tc-hint">Drag a ticket onto a day, or pick a date and choose Schedule.</p>
        {undated.length === 0 ? <p className="tc-empty">Every open ticket has a due date.</p> : null}
        <ul className="tc-undated-list">
          {undated.map((t) => {
            const picked = pickDates[t.Id] ?? "";
            return (
              <li
                key={t.Id}
                className="tc-undated-item"
                draggable={writesEnabled}
                onDragStart={(e) => {
                  setDraggingId(t.Id);
                  e.dataTransfer.setData("text/aico-ticket", t.Id);
                  e.dataTransfer.effectAllowed = "move";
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
                    value={picked}
                    disabled={!writesEnabled}
                    onChange={(e) => setPickDates((prev) => ({ ...prev, [t.Id]: e.target.value }))}
                  />
                  <button
                    type="button"
                    className="tc-btn"
                    disabled={!writesEnabled || !picked}
                    onClick={() => {
                      if (!picked) return;
                      void save(t, schedulePatch(t, picked));
                      if (scheduleRef.current) scheduleRef.current.selectedDate = dueDateToDate(picked);
                    }}
                  >
                    Schedule
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </aside>

      <div className="tc-main" ref={wrapRef}>
        <p className="tc-status" role="status" aria-live="polite">{message}</p>
        <div className="tc-schedule" id="aico-ticket-schedule-wrap">
          <ScheduleComponent
            id="aico-ticket-calendar"
            ref={scheduleRef}
            height="720px"
            timezone={DENVER}
            currentView="Month"
            workDays={CLASS_WORK_DAYS}
            workHours={CLASS_WORK_HOURS}
            startHour={SCHEDULE_START_HOUR}
            endHour={SCHEDULE_END_HOUR}
            showTimeIndicator
            allowKeyboardInteraction
            showQuickInfo
            allowDragAndDrop={writesEnabled}
            allowResizing={writesEnabled}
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
            select={onSelect}
            actionBegin={onActionBegin}
            dragStop={onDragStop}
            resizeStop={onResizeStop}
          >
            <ResourcesDirective>
              <ResourceDirective
                field="AssigneeKey"
                title="Assignee"
                name="Assignees"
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
              <ViewDirective option="TimelineDay" displayName="Timeline Day" group={{ resources: ["Assignees"] }} allowVirtualScrolling />
              <ViewDirective option="TimelineWeek" displayName="Timeline Week" group={{ resources: ["Assignees"] }} allowVirtualScrolling />
              <ViewDirective option="TimelineWorkWeek" displayName="Timeline Work Week" group={{ resources: ["Assignees"] }} allowVirtualScrolling />
              <ViewDirective option="TimelineMonth" displayName="Timeline Month" group={{ resources: ["Assignees"] }} allowVirtualScrolling />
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
                Resize,
                Print,
                ExcelExport,
              ]}
            />
          </ScheduleComponent>
          <ContextMenuComponent
            id="aico-ticket-context-menu"
            ref={menuRef}
            target="#aico-ticket-schedule-wrap"
            items={contextMenuItems}
            beforeOpen={onContextMenuBeforeOpen}
            select={onContextMenuSelect}
          />
        </div>
      </div>

      {editor ? (
        <TicketCalendarEditor
          request={editor}
          assignees={assignees}
          writesEnabled={writesEnabled}
          onClose={() => setEditor(null)}
          onOpenFullTicket={onOpenTicket}
          onSaveTicket={onSaveTicket}
          onCreateTicket={onCreateTicket}
          onCloseIssue={onCloseTicket}
        />
      ) : null}
    </div>
  );
}
