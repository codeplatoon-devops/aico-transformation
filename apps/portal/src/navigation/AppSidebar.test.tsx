import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AppSidebar, { SidebarToggle, useSidebar } from "./AppSidebar";
import { navigateToView, usePortalView, viewFromHash } from "./navigation";

let narrow = false;

function Harness() {
  const sidebar = useSidebar();
  const view = usePortalView();
  return (
    <>
      <header className="app-header"><SidebarToggle sidebar={sidebar} /></header>
      <AppSidebar sidebar={sidebar}>
        <main id="board" tabIndex={-1} data-testid="view">{view}</main>
      </AppSidebar>
    </>
  );
}

beforeEach(() => {
  narrow = false;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("max-width") ? narrow : false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  window.scrollTo = vi.fn();
  window.history.replaceState(null, "", "/");
  navigateToView("board");
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("portal sidebar", () => {
  it("recognizes deep links", () => {
    expect(viewFromHash("#course-calendar")).toBe("cohort");
    expect(viewFromHash("#/course-calendar")).toBe("cohort");
    expect(viewFromHash("#calendar")).toBe("calendar");
    expect(viewFromHash("#board")).toBe("board");
    expect(viewFromHash("#other")).toBeNull();
  });

  it("links to the course calendar and follows the shared view", () => {
    render(<Harness />);
    const link = screen.getByRole("link", { name: "Course calendar" });
    expect(link.getAttribute("href")).toBe("#course-calendar");
    fireEvent.click(link);
    expect(window.location.hash).toBe("#course-calendar");
    expect(screen.getByTestId("view").textContent).toBe("cohort");
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(window.localStorage.getItem("aico.tickets.view")).toBe("cohort");
  });

  it("follows browser history changes", async () => {
    render(<Harness />);
    window.history.pushState(null, "", "#calendar");
    fireEvent(window, new PopStateEvent("popstate"));
    await waitFor(() => expect(screen.getByTestId("view").textContent).toBe("calendar"));
  });

  it("collapses and expands from the toggle", () => {
    render(<Harness />);
    const toggle = screen.getByRole("button", { name: "Collapse navigation" });
    expect(toggle.getAttribute("aria-controls")).toBe("aico-sidebar");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Expand navigation" }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Expand navigation" }));
    expect(screen.getByRole("button", { name: "Collapse navigation" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("opens over the page on narrow screens and closes with Escape or navigation", () => {
    narrow = true;
    render(<Harness />);
    expect(screen.getByRole("button", { name: "Expand navigation" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Expand navigation" }));
    expect(screen.getByRole("button", { name: "Collapse navigation" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Expand navigation" })).toBe(document.activeElement);
    fireEvent.click(screen.getByRole("button", { name: "Expand navigation" }));
    fireEvent.click(screen.getByRole("link", { name: "Course calendar" }));
    expect(screen.getByTestId("view").textContent).toBe("cohort");
    expect(screen.getByRole("button", { name: "Expand navigation" })).toBeTruthy();
  });
});
