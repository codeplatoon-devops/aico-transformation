import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerLicense } from "@syncfusion/ej2-base";
import "@syncfusion/ej2-tailwind3-theme/styles/button/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/dialog/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/icons/tailwind3.css";
import "@syncfusion/ej2-tailwind3-theme/styles/switch/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/kanban/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/ai-assistview/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/inline-ai-assist/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/input/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/textbox/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/check-box/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/schedule/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/calendar/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/drop-down-list/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/toolbar/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/sidebar/index.css";
import { configureAmplify } from "./amplify/configure";
import { initTheme } from "./theme/theme";
import "./styles/tailwind.css";
import "./styles/theme.css";
import "./index.css";
import "./styles/theme-components.css";
import App from "./App.tsx";

initTheme();
configureAmplify();
const syncfusionLicense = import.meta.env.VITE_SYNCFUSION_LICENSE_KEY?.trim();
if (syncfusionLicense) {
  registerLicense(syncfusionLicense);
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);