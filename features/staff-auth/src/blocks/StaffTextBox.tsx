import { useId, useMemo, useSyncExternalStore } from "react";
import { ButtonComponent } from "@syncfusion/ej2-react-buttons";
import { TextBoxComponent } from "@syncfusion/ej2-react-inputs";
import "./StaffTextBox.css";

export interface StaffTextBoxProps {
  value: string;
  onValueChange: (value: string) => void;
  type?: string;
  placeholder?: string;
  label?: string;
  autoComplete?: string;
  inputMode?: string;
}

function createVisibilityStore() {
  let visible = false;
  const listeners = new Set<() => void>();
  return {
    get: () => visible,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set: (next: boolean) => {
      visible = next;
      listeners.forEach((listener) => listener());
    },
  };
}
type VisibilityStore = ReturnType<typeof createVisibilityStore>;

function PasswordToggle({ store, inputId }: { store: VisibilityStore; inputId: string }) {
  const visible = useSyncExternalStore(store.subscribe, store.get, store.get);
  const label = visible ? "Hide password" : "Show password";
  const aria = {
    "aria-label": label,
    "aria-pressed": visible,
    "aria-controls": inputId,
  };
  return (
    <ButtonComponent
      type="button"
      cssClass="staff-password-toggle"
      title={label}
      {...aria}
      onClick={() => store.set(!store.get())}
    >
      <svg
        aria-hidden="true"
        focusable="false"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {visible ? (
          <>
            <path d="M3 3l18 18" />
            <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
            <path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5 0 9 4.5 10 7a13.2 13.2 0 0 1-3.2 4.1" />
            <path d="M6.6 6.6C4.4 8 2.7 10.2 2 12c1 2.5 5 7 10 7a10.6 10.6 0 0 0 5.4-1.6" />
          </>
        ) : (
          <>
            <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
            <circle cx="12" cy="12" r="3" />
          </>
        )}
      </svg>
    </ButtonComponent>
  );
}

/** Syncfusion TextBox with \`input\` + \`change\` so Enter-submit sees the latest value. */
export function StaffTextBox({
  value,
  onValueChange,
  type,
  placeholder,
  label,
  autoComplete,
  inputMode,
}: StaffTextBoxProps) {
  const inputId = "staff-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const store = useMemo(createVisibilityStore, []);
  const visible = useSyncExternalStore(store.subscribe, store.get, store.get);
  const isPassword = type === "password";
  const sync = (e: { value?: string | number | null }) => {
    onValueChange(String(e.value ?? ""));
  };
  const appendTemplate = useMemo(
    () => () => <PasswordToggle store={store} inputId={inputId} />,
    [store, inputId],
  );
  const htmlAttributes = useMemo(() => {
    const attrs: Record<string, string> = { "aria-label": label || placeholder || "Text" };
    if (inputMode) attrs.inputmode = inputMode;
    if ((isPassword && visible) || inputMode === "numeric") {
      attrs.autocapitalize = "none";
      attrs.spellcheck = "false";
    }
    return attrs;
  }, [label, placeholder, inputMode, isPassword, visible]);

  return (
    <TextBoxComponent
      id={inputId}
      cssClass={isPassword ? "e-bigger staff-password-field" : "e-bigger"}
      type={isPassword ? (visible ? "text" : "password") : type}
      placeholder={placeholder}
      floatLabelType="Never"
      value={value}
      autocomplete={autoComplete}
      htmlAttributes={htmlAttributes}
      appendTemplate={isPassword ? appendTemplate : undefined}
      input={sync}
      change={sync}
    />
  );
}
