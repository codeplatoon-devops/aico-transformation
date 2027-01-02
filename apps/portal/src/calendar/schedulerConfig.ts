import type { ActionEventArgs } from "@syncfusion/ej2-react-schedule";

/** Foxtrot class days: Monday (1), Tuesday (2), Saturday (6). */
export const CLASS_WORK_DAYS = [1, 2, 6];

/** Class evening hours highlighted across views; startHour/endHour frame Sat 7 AM through Tue 8:30 PM. */
export const CLASS_WORK_HOURS = {
  highlight: true,
  start: "16:30",
  end: "20:30",
};

export const SCHEDULE_START_HOUR = "06:00";
export const SCHEDULE_END_HOUR = "22:00";

const MANAGED_LABEL = /^(status:|type:)/i;

export function customLabelsOnly(labels: string[] | undefined): string[] {
  if (!labels?.length) return [];
  return labels.filter((l) => !MANAGED_LABEL.test(l.trim()));
}

export function parseLabelInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const cleaned = part.trim();
    if (!cleaned || MANAGED_LABEL.test(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out.slice(0, 20);
}

export interface ToolbarActionHandlers {
  onRefresh?: () => void;
  onPrint?: () => void;
  onExportIcs?: () => void;
  onExportExcel?: () => void;
}

/**
 * Adds Refresh, Print, ICS, and Excel buttons to the Syncfusion Scheduler header toolbar
 * during toolbarItemRendering. Uses Syncfusion's native ItemModel.click handler so clicks
 * work reliably regardless of React portal boundaries.
 */
export function addSchedulerToolbarActions(
  args: ActionEventArgs,
  handlers: ToolbarActionHandlers,
): void {
  if (args.requestType !== "toolbarItemRendering" || !Array.isArray(args.items)) return;
  const items = args.items as Array<Record<string, unknown>>;
  if (items.some((item) => item.cssClass === "aico-tb-refresh")) return;

  if (handlers.onRefresh) {
    items.push({
      align: "Right",
      text: "Refresh",
      tooltipText: "Refresh schedule data",
      prefixIcon: "e-icons e-refresh",
      cssClass: "aico-tb-refresh",
      click: () => handlers.onRefresh?.(),
    });
  }
  if (handlers.onPrint) {
    items.push({
      align: "Right",
      text: "Print",
      tooltipText: "Print schedule",
      prefixIcon: "e-icons e-print",
      cssClass: "aico-tb-print",
      click: () => handlers.onPrint?.(),
    });
  }
  if (handlers.onExportIcs) {
    items.push({
      align: "Right",
      text: "ICS",
      tooltipText: "Export calendar to ICS (.ics)",
      prefixIcon: "e-icons e-export",
      cssClass: "aico-tb-ics",
      click: () => handlers.onExportIcs?.(),
    });
  }
  if (handlers.onExportExcel) {
    items.push({
      align: "Right",
      text: "Excel",
      tooltipText: "Export schedule to Excel (.xlsx)",
      prefixIcon: "e-icons e-export-excel",
      cssClass: "aico-tb-excel",
      click: () => handlers.onExportExcel?.(),
    });
  }
}
