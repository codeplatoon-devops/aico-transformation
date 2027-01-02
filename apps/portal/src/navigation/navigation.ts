import { useSyncExternalStore } from "react";

export type PortalView = "board" | "calendar" | "cohort";

export const VIEW_HASH: Record<PortalView, string> = {
  board: "#board",
  calendar: "#calendar",
  cohort: "#course-calendar",
};

const STORAGE_KEY = "aico.tickets.view";
const listeners = new Set<() => void>();

export function viewFromHash(hash: string): PortalView | null {
  switch (hash) {
    case "#board":
    case "#/board":
      return "board";
    case "#calendar":
    case "#/calendar":
      return "calendar";
    case "#course-calendar":
    case "#/course-calendar":
      return "cohort";
    default:
      return null;
  }
}

function savedView(): PortalView {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return saved === "calendar" || saved === "cohort" ? saved : "board";
  } catch {
    return "board";
  }
}

function save(view: PortalView) {
  try {
    window.localStorage.setItem(STORAGE_KEY, view);
  } catch {
    /* storage unavailable */
  }
}

let current: PortalView | null = null;

function snapshot(): PortalView {
  if (current === null) {
    // A shared link takes precedence over the last saved view.
    current = viewFromHash(window.location.hash) ?? savedView();
  }
  return current;
}

function readLocation() {
  const fromHash = viewFromHash(window.location.hash);
  if (fromHash && fromHash !== current) {
    current = fromHash;
    save(fromHash);
    listeners.forEach((l) => l());
  } else if (!window.location.hash) {
    const entry = (window.history.state as { aicoView?: PortalView } | null)?.aicoView;
    if (entry && entry !== current && entry in VIEW_HASH) {
      current = entry;
      save(entry);
      listeners.forEach((l) => l());
    }
  }
}

export function navigateToView(next: PortalView) {
  const previous = snapshot();
  current = next;
  save(next);
  const hash = VIEW_HASH[next];
  if (window.location.hash !== hash) {
    // Remember the view of the entry we leave, for the back button.
    if (!viewFromHash(window.location.hash)) {
      window.history.replaceState(
        { ...window.history.state, aicoView: previous },
        "",
      );
    }
    window.history.pushState({ ...window.history.state, aicoView: next }, "", hash);
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    window.addEventListener("hashchange", readLocation);
    window.addEventListener("popstate", readLocation);
    readLocation();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener("hashchange", readLocation);
      window.removeEventListener("popstate", readLocation);
    }
  };
}

export function usePortalView(): PortalView {
  return useSyncExternalStore(subscribe, snapshot);
}
