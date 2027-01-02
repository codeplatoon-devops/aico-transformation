import { useState, type FormEvent, type ReactNode } from "react";
import { ButtonComponent } from "@syncfusion/ej2-react-buttons";
import { StaffTextBox } from "./blocks/StaffTextBox";
import "@syncfusion/ej2-tailwind3-theme/styles/button/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/input/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/textbox/index.css";
import "@syncfusion/ej2-tailwind3-theme/styles/check-box/index.css";
import { AuthPageShell } from "./blocks/AuthPageShell";
import { viewAfterSignInStep, type StaffAuthView } from "./signInFlow";
import { RESET_CODE_MESSAGE, resetConfirmationError, resetRequestError } from "./passwordReset";

export interface StaffAuthFlowActions {
  signInStaff: (username: string, password: string) => Promise<{ isSignedIn: boolean; nextStep?: string }>;
  confirmNewPassword: (newPassword: string) => Promise<void>;
  confirmSignUpCode: (username: string, code: string) => Promise<void>;
  requestPasswordReset: (username: string) => Promise<void>;
  confirmPasswordReset: (username: string, code: string, newPassword: string) => Promise<void>;
}

export interface StaffAuthFlowProps {
  actions: StaffAuthFlowActions;
}

const linkClass =
  "text-primary-600 dark:text-primary-400 font-medium text-base p-0 bg-transparent border-0 cursor-pointer";

function Field({ label, hint, spacing = "mb-4", children }: { label: string; hint?: string; spacing?: string; children: ReactNode }) {
  return (
    <div className={spacing}>
      <label className="block mb-1 text-sm font-medium text-gray-700 dark:text-gray-300">{label}</label>
      {hint ? <p className="text-sm text-gray-600 dark:text-gray-400 mb-1">{hint}</p> : null}
      {children}
    </div>
  );
}

function Submit({ busy, label, busyLabel }: { busy: boolean; label: string; busyLabel: string }) {
  return (
    <div className="e-bigger">
      <ButtonComponent className="w-full e-primary" content={busy ? busyLabel : label} type="submit" disabled={busy} />
    </div>
  );
}

function Info({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p className="text-sm text-gray-700 dark:text-gray-300 mb-4" role="status">
      {message}
    </p>
  );
}

export function StaffAuthFlow({ actions }: StaffAuthFlowProps) {
  const [view, setView] = useState<StaffAuthView>("signIn");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirmationCode, setConfirmationCode] = useState("");
  const [pendingUsername, setPendingUsername] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  const resetMessages = () => {
    setError("");
    setInfo("");
  };

  const clearPasswords = () => {
    setPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setConfirmationCode("");
  };

  const backToSignIn = () => {
    if (busy) return;
    resetMessages();
    clearPasswords();
    setPendingUsername("");
    setView("signIn");
  };

  const backLink = (
    <span className="flex items-center justify-center gap-2">
      <span className="text-center text-gray-900 dark:text-white">Return to</span>
      <button type="button" className={linkClass} onClick={backToSignIn} disabled={busy}>
        Sign in
      </button>
    </span>
  );

  const errorBanner = error ? (
    <p className="text-sm text-red-600 dark:text-red-400 mb-4" role="alert">
      {error}
    </p>
  ) : null;

  const validNewPassword = () => {
    if (!newPassword || !confirmPassword) {
      setError("Enter and confirm your new password.");
      return false;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return false;
    }
    return true;
  };

  const newPasswordFields = (
    <>
      <Field
        label="New password"
        hint="At least 12 characters, with uppercase and lowercase letters, a number, and a symbol."
      >
        <StaffTextBox
          type="password"
          placeholder="New password"
          autoComplete="new-password"
          value={newPassword}
          onValueChange={setNewPassword}
        />
      </Field>
      <Field label="Confirm new password">
        <StaffTextBox
          type="password"
          placeholder="Confirm new password"
          autoComplete="new-password"
          value={confirmPassword}
          onValueChange={setConfirmPassword}
        />
      </Field>
    </>
  );

  const codeField = (
    <Field label="Verification code">
      <StaffTextBox
        placeholder="Code"
        label="Verification code"
        autoComplete="one-time-code"
        inputMode="numeric"
        value={confirmationCode}
        onValueChange={setConfirmationCode}
      />
    </Field>
  );

  const onSignIn = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    resetMessages();
    setBusy(true);
    try {
      const result = await actions.signInStaff(username, password);
      if (result.isSignedIn) return;
      const step = result.nextStep ?? "";
      const next = viewAfterSignInStep(step);
      if (next === "unsupported") {
        setError("Sign-in requires an additional step (" + step + "). Contact an administrator.");
        return;
      }
      setPendingUsername(username);
      setView(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  const onNewPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    resetMessages();
    if (!validNewPassword()) return;
    setBusy(true);
    try {
      await actions.confirmNewPassword(newPassword);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not set new password");
    } finally {
      setBusy(false);
    }
  };

  const onConfirmSignUp = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    resetMessages();
    setBusy(true);
    try {
      await actions.confirmSignUpCode(pendingUsername || username, confirmationCode);
      setView("signIn");
      setInfo("Email confirmed. Sign in with your password.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Confirmation failed");
    } finally {
      setBusy(false);
    }
  };

  const sendResetCode = async (email: string) => {
    setBusy(true);
    resetMessages();
    try {
      let message: string | null = null;
      try {
        await actions.requestPasswordReset(email);
      } catch (err) {
        message = resetRequestError(err);
      }
      if (message) {
        setError(message);
        return;
      }
      setUsername(email);
      setPendingUsername(email);
      setConfirmationCode("");
      setNewPassword("");
      setConfirmPassword("");
      setView("resetPassword");
      setInfo(RESET_CODE_MESSAGE);
    } finally {
      setBusy(false);
    }
  };

  const onForgotPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    resetMessages();
    const email = username.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("Enter a valid email address.");
      return;
    }
    await sendResetCode(email);
  };

  const onResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    resetMessages();
    const code = confirmationCode.trim();
    if (!code) {
      setError("Enter the verification code from your email.");
      return;
    }
    if (!validNewPassword()) return;
    setBusy(true);
    try {
      await actions.confirmPasswordReset(pendingUsername || username, code, newPassword);
      clearPasswords();
      setPendingUsername("");
      setView("resetSuccess");
    } catch (err) {
      setError(resetConfirmationError(err));
    } finally {
      setBusy(false);
    }
  };

  if (view === "newPassword") {
    return (
      <AuthPageShell
        title="Set a new password"
        subtitle="Your administrator created this account. Choose a new password to finish signing in."
      >
        <form onSubmit={onNewPassword}>
          {errorBanner}
          {newPasswordFields}
          <Submit busy={busy} label="Continue" busyLabel="Saving…" />
        </form>
      </AuthPageShell>
    );
  }

  if (view === "confirmSignUp") {
    return (
      <AuthPageShell
        title="Confirm your email"
        subtitle={"Enter the verification code sent to " + (pendingUsername || username) + "."}
      >
        <form onSubmit={onConfirmSignUp}>
          {errorBanner}
          {codeField}
          <Submit busy={busy} label="Confirm" busyLabel="Confirming…" />
        </form>
        <div className="mt-6">{backLink}</div>
      </AuthPageShell>
    );
  }

  if (view === "forgotPassword") {
    return (
      <AuthPageShell
        title="Forgot password?"
        subtitle="Enter your email address and we'll send a verification code to reset your password."
        footer={backLink}
      >
        <form onSubmit={onForgotPassword} noValidate>
          {errorBanner}
          <Field label="Email">
            <StaffTextBox type="email" placeholder="Email" autoComplete="username" value={username} onValueChange={setUsername} />
          </Field>
          <Submit busy={busy} label="Send verification code" busyLabel="Sending…" />
        </form>
      </AuthPageShell>
    );
  }

  if (view === "resetPassword") {
    return (
      <AuthPageShell
        title="Reset password"
        subtitle="Enter the code from your email, then choose and confirm a new password."
        footer={backLink}
      >
        <form onSubmit={onResetPassword}>
          {errorBanner}
          <Info message={info} />
          {codeField}
          {newPasswordFields}
          <Submit busy={busy} label="Update password" busyLabel="Updating…" />
          <div className="mt-4 text-center">
            <button
              type="button"
              className={linkClass}
              disabled={busy}
              onClick={() => void sendResetCode(pendingUsername || username)}
            >
              Send a new code
            </button>
          </div>
        </form>
      </AuthPageShell>
    );
  }

  if (view === "resetSuccess") {
    return (
      <AuthPageShell
        title="Password updated"
        subtitle="Your password has been reset. You can now sign in with your new password."
      >
        <div className="e-bigger">
          <ButtonComponent className="w-full e-primary" content="Back to sign in" type="button" onClick={backToSignIn} />
        </div>
      </AuthPageShell>
    );
  }

  return (
    <AuthPageShell
      title="Sign in"
      subtitle="Staff accounts are created by administrators. Sign in to use CodeBuddy on tickets."
    >
      <form onSubmit={onSignIn}>
        {errorBanner}
        <Info message={info} />
        <Field label="Email">
          <StaffTextBox type="email" placeholder="Email" autoComplete="username" value={username} onValueChange={setUsername} />
        </Field>
        <Field label="Password" spacing="mb-5 relative">
          <StaffTextBox
            type="password"
            placeholder="Password"
            autoComplete="current-password"
            value={password}
            onValueChange={setPassword}
          />
        </Field>
        <div className="flex items-center justify-end mb-6">
          <button
            type="button"
            className={linkClass}
            disabled={busy}
            onClick={() => {
              resetMessages();
              clearPasswords();
              setView("forgotPassword");
            }}
          >
            Forgot password?
          </button>
        </div>
        <Submit busy={busy} label="Sign in" busyLabel="Signing in…" />
      </form>
    </AuthPageShell>
  );
}
