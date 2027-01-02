import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { SidebarComponent } from "@syncfusion/ej2-react-navigations";
import { navigateToView, usePortalView, VIEW_HASH, type PortalView } from "./navigation";
import "./AppSidebar.css";

const NARROW = "(max-width: 900px)";

function isNarrow(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(NARROW).matches;
}

export function useSidebar() {
  const [narrow, setNarrow] = useState(isNarrow);
  const [desktopOpen, setDesktopOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(NARROW);
    const onChange = () => {
      setNarrow(query.matches);
      setMobileOpen(false);
    };
    query.addEventListener("change", onChange);
    onChange();
    return () => query.removeEventListener("change", onChange);
  }, []);

  const open = narrow ? mobileOpen : desktopOpen;
  const setOpen = useCallback(
    (value: boolean) => {
      if (narrow) setMobileOpen(value);
      else setDesktopOpen(value);
    },
    [narrow],
  );
  const closeMobile = useCallback(
    (restoreFocus: boolean) => {
      setMobileOpen(false);
      if (restoreFocus) toggleRef.current?.focus();
    },
    [],
  );

  useEffect(() => {
    if (!narrow || !mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const frame = requestAnimationFrame(() => {
      document.querySelector<HTMLAnchorElement>("#aico-sidebar a")?.focus();
    });
    return () => {
      document.removeEventListener("keydown", onKey);
      cancelAnimationFrame(frame);
    };
  }, [narrow, mobileOpen]);

  return { narrow, open, setOpen, toggleRef, closeMobile };
}

export type SidebarState = ReturnType<typeof useSidebar>;

export function SidebarToggle({ sidebar }: { sidebar: SidebarState }) {
  const label = sidebar.open ? "Collapse navigation" : "Expand navigation";
  return (
    <button
      type="button"
      id="aico-sidebar-toggle"
      ref={sidebar.toggleRef}
      className="as-toggle"
      aria-label={label}
      title={label}
      aria-expanded={sidebar.open}
      aria-controls="aico-sidebar"
      onClick={() => sidebar.setOpen(!sidebar.open)}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M4 6h16M4 12h16M4 18h16" />
      </svg>
    </button>
  );
}

const ITEMS: { view: PortalView; label: string; icon: ReactNode }[] = [
  {
    view: "board",
    label: "Board",
    icon: <><rect x="3" y="3" width="7" height="18" rx="1.5" /><rect x="14" y="3" width="7" height="11" rx="1.5" /></>,
  },
  {
    view: "calendar",
    label: "Calendar",
    icon: <><path d="m4 12 4 4 12-12" /><path d="M4 21h16" /></>,
  },
  {
    view: "cohort",
    label: "Course calendar",
    icon: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></>,
  },
];

/** The Syncfusion Sidebar treats its immediate sibling as the main content, so return both together. */
export default function AppSidebar({ sidebar, children }: { sidebar: SidebarState; children: ReactNode }) {
  const view = usePortalView();
  const layoutRef = useRef<HTMLDivElement>(null);
  const { narrow, open, closeMobile } = sidebar;
  const reducedMotion =
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  useLayoutEffect(() => {
    const header = document.querySelector<HTMLElement>(".app-header");
    const layout = layoutRef.current;
    if (!header || !layout) return;
    const update = () => layout.style.setProperty("--as-header-height", Math.max(0, header.getBoundingClientRect().bottom) + "px");
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(header);
    observer.observe(document.body);
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  const follow = (e: MouseEvent<HTMLAnchorElement>, next: PortalView) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigateToView(next);
    window.scrollTo(0, 0);
    if (narrow) {
      closeMobile(false);
      const main = document.getElementById("board");
      main?.focus({ preventScroll: true });
    }
  };

  return (
    <div className="as-layout" ref={layoutRef}>
      <SidebarComponent
        // Switching between desktop and narrow screens starts each mode cleanly.
        key={narrow ? "narrow" : "wide"}
        id="aico-sidebar"
        type={narrow ? "Over" : "Push"}
        width="216px"
        enableDock={!narrow}
        dockSize="64px"
        isOpen={open}
        enableGestures={false}
        zIndex={25}
        animate={!reducedMotion}
      >
        <nav aria-label="Portal views" className="as-nav">
          <p className="as-heading" aria-hidden="true">Navigation</p>
          <ul>
            {ITEMS.map((item) => (
              <li key={item.view}>
                <a
                  href={VIEW_HASH[item.view]}
                  aria-label={item.view === "calendar" ? "Calendar, ticket due dates" : item.label}
                  title={item.view === "calendar" ? "Calendar — ticket due dates" : item.label}
                  aria-current={view === item.view ? "page" : undefined}
                  onClick={(e) => follow(e, item.view)}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    {item.icon}
                  </svg>
                  <span className="as-label">
                    {item.label}
                    {item.view === "calendar" ? <small>Ticket due dates</small> : null}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </SidebarComponent>
      <div className={"as-content " + (narrow ? "as-content-narrow" : open ? "as-content-open" : "as-content-docked")}>
        {narrow && open ? (
          <div className="as-backdrop" aria-hidden="true" onClick={() => closeMobile(true)} />
        ) : null}
        {children}
      </div>
    </div>
  );
}
