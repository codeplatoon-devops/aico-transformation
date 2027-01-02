export const RESET_CODE_MESSAGE = "If that account exists, a code was sent.";

function errorName(err: unknown): string {
  if (err && typeof err === "object" && "name" in err && typeof err.name === "string") return err.name;
  return "";
}

/** Returns null when the UI should show the same neutral response as a successful request. */
export function resetRequestError(err: unknown): string | null {
  switch (errorName(err)) {
    case "NetworkError":
    case "TimeoutError":
      return "Could not connect. Check your connection and try again.";
    default:
      // Cognito errors differ for unknown, unconfirmed, disabled, or rate-limited accounts.
      return null;
  }
}

export function resetConfirmationError(err: unknown): string {
  switch (errorName(err)) {
    case "InvalidPasswordException":
      return "Choose a password with at least 12 characters, including uppercase and lowercase letters, a number, and a symbol.";
    case "LimitExceededException":
    case "TooManyRequestsException":
    case "TooManyFailedAttemptsException":
      return "Too many attempts. Wait a while and try again, or request a new code.";
    case "NetworkError":
    case "TimeoutError":
      return "Could not connect. Check your connection and try again.";
    default:
      return "Could not reset the password. Check the verification code or request a new one.";
  }
}
