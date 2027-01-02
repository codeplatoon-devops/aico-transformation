import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CohortEditDialog, { type SaveResult } from "./CohortEditDialog";
import type { Session } from "./cohortModel";

const session: Session = {
  date: "2027-01-04", weekday: "Mon", instructor: "Jonathan", week: "W8",
  start: "16:30", end: "20:30", allDay: false, notes: "Original", instructorValue: "JONATHAN",
};
const instructors = ["ERRICK", "JONATHAN", "JULIUS", "KIM", "-"];

afterEach(cleanup);

describe("course calendar editing", () => {
  it("confirms old and new values before saving", async () => {
    const save = vi.fn().mockResolvedValue({ kind: "saved" } satisfies SaveResult);
    const close = vi.fn();
    render(<CohortEditDialog request={{ session }} instructors={instructors} onClose={close} onSave={save} />);
    fireEvent.change(screen.getByLabelText("Instructor"), { target: { value: "KIM" } });
    fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "New note" } });
    fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByText("Confirm schedule change")).toBeTruthy();
    expect(screen.getByText("Original")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm and save" }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith(
      "2027-01-04",
      { instructor: "KIM", notes: "New note" },
      { instructor: "JONATHAN", notes: "Original" },
    );
  });

  it("shows a conflict and loads the current values", async () => {
    const save = vi.fn().mockResolvedValue({
      kind: "conflict", message: "Changed in the sheet.", current: { instructor: "ERRICK", notes: "Sheet note" },
    } satisfies SaveResult);
    render(<CohortEditDialog request={{ session, initialInstructor: "KIM", confirmImmediately: true }} instructors={instructors} onClose={() => {}} onSave={save} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm and save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Changed in the sheet.");
    fireEvent.click(screen.getByRole("button", { name: "Load current values" }));
    expect((screen.getByLabelText("Notes") as HTMLTextAreaElement).value).toBe("Sheet note");
    expect((screen.getByLabelText("Instructor") as HTMLSelectElement).value).toBe("ERRICK");
  });
});
