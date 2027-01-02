export type StaffAuthView =
  | "signIn"
  | "newPassword"
  | "confirmSignUp"
  | "forgotPassword"
  | "resetPassword"
  | "resetSuccess";

/** Maps Amplify Auth `signIn` next step to a staff UI view. */
export function viewAfterSignInStep(signInStep: string): StaffAuthView | "unsupported" {
  if (signInStep === "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED") return "newPassword";
  if (signInStep === "CONFIRM_SIGN_UP") return "confirmSignUp";
  return "unsupported";
}