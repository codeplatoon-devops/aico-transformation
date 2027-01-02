import { describe, expect, it } from "vitest";
import { RESET_CODE_MESSAGE, resetConfirmationError, resetRequestError } from "../src/passwordReset";

const err = (name: string) => Object.assign(new Error("Account-specific Cognito message"), { name });

describe("password reset messages", () => {
  it("does not reveal whether an account exists when requesting a code", () => {
    expect(RESET_CODE_MESSAGE).toBe("If that account exists, a code was sent.");
    for (const name of ["UserNotFoundException", "InvalidParameterException", "NotAuthorizedException", "UserNotConfirmedException", "LimitExceededException", "CodeDeliveryFailureException"]) {
      expect(resetRequestError(err(name))).toBeNull();
    }
  });

  it("reports connection failures", () => {
    expect(resetRequestError(err("NetworkError"))).toContain("Could not connect");
  });

  it("keeps confirmation errors generic except for password requirements", () => {
    expect(resetConfirmationError(err("UserNotFoundException"))).toBe(resetConfirmationError(err("CodeMismatchException")));
    expect(resetConfirmationError(err("ExpiredCodeException"))).toBe(resetConfirmationError(err("CodeMismatchException")));
    expect(resetConfirmationError(err("InvalidPasswordException"))).toContain("12 characters");
  });
});
