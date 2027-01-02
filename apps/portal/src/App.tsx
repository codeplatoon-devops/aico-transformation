import { useMemo, useState } from "react";
import TicketKanban from "./components/TicketKanban";
import { StaffAuthProvider, useStaffAuth } from "./auth/StaffAuthContext";
import { StaffAuthGate, StaffSessionControls } from "./auth/StaffAuthGate";
import { createDefaultTicketsDataSource } from "./tickets/dataSource";
import ThemeToggle from "./components/ThemeToggle";
import WelcomeDialog from "./welcome/WelcomeDialog";
import { welcomeDismissed } from "./welcome/staffProfile";
import { ButtonComponent } from "@syncfusion/ej2-react-buttons";
import AppSidebar, { SidebarToggle, useSidebar } from "./navigation/AppSidebar";
import { usePortalView, VIEW_HASH } from "./navigation/navigation";
import "./App.css";

const DOCS = "https://github.com/codeplatoon-devops/aico-transformation/blob/main";

export default function App() {
  return (
    <StaffAuthProvider>
      <PortalApp />
    </StaffAuthProvider>
  );
}

function PortalApp() {
  const { getAuthHeaders } = useStaffAuth();
  const dataSource = useMemo(() => createDefaultTicketsDataSource(getAuthHeaders), [getAuthHeaders]);
  const sidebar = useSidebar();
  const view = usePortalView();
  const [welcomeOpen, setWelcomeOpen] = useState(() => !welcomeDismissed());

  return (
    <div className="app-shell">
      <StaffAuthGate>
      <header className="app-header">
        <div className="app-header-start">
          <SidebarToggle sidebar={sidebar} />
          <Brand />
        </div>
        <div className="app-header-end">
          <nav aria-label="Primary">
            <a
              href={VIEW_HASH[view]}
              className="nav-active"
              aria-current="page"
            >
              Tickets
            </a>
            <ButtonComponent
              cssClass="e-flat"
              content="How this works"
              onClick={() => setWelcomeOpen(true)}
            />
          </nav>
          <ThemeToggle />
          <StaffSessionControls />
        </div>
      </header>
      <AppSidebar sidebar={sidebar}>
        <main id="board" className="app-main" tabIndex={-1}>
          <TicketKanban dataSource={dataSource} />
        </main>
        <footer className="app-footer">
          Staff board for Code Platoon tools · GitHub Issues are the record ·{" "}
          <a href={DOCS + "/docs/vision.md"}>Vision</a>
          {" · "}
          <a href={DOCS + "/CONTRIBUTING.md"}>How features are added</a>
          {" · "}
          <a href={DOCS + "/docs/getting-started-github-project.md"}>GitHub Project setup</a>
        </footer>
      </AppSidebar>
      <WelcomeDialog open={welcomeOpen} onClose={() => setWelcomeOpen(false)} />
      </StaffAuthGate>
    </div>
  );
}

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">✦</span>
      <span className="brand-text">
        <span className="brand-title">AICO Transformation Portal</span>
        <span className="brand-sub">Staff board for Code Platoon tools</span>
      </span>
    </div>
  );
}
