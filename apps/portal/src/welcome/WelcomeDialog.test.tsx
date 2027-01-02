import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import WelcomeDialog from "./WelcomeDialog";

function Harness() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button onClick={() => setOpen(true)}>How this works</button>
      <WelcomeDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  window.localStorage.clear();
  vi.useRealTimers();
});

describe("welcome dialog", () => {
  it("saves the GitHub username, validates it, and reopens with the saved value", async () => {
    render(<Harness />);
    const input = await screen.findByPlaceholderText("Shown in the assignee list after you sign in");
    fireEvent.change(input, { target: { value: "invalid user!" } });
    fireEvent.click(screen.getByRole("button", { name: "Go to the board" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Use a GitHub username");
    expect(window.localStorage.getItem("aico.welcome.dismissed")).toBeNull();

    fireEvent.change(input, { target: { value: "Bigessfour" } });
    fireEvent.click(screen.getByRole("button", { name: "Go to the board" }));
    await waitFor(() => {
      expect(window.localStorage.getItem("aico.githubLogin")).toBe("Bigessfour");
      expect(window.localStorage.getItem("aico.welcome.dismissed")).toBe("1");
    });

    fireEvent.click(screen.getByRole("button", { name: "How this works" }));
    await waitFor(() => {
      expect(screen.getByPlaceholderText("Shown in the assignee list after you sign in")).toHaveValue("Bigessfour");
    });

    fireEvent.change(screen.getByPlaceholderText("Shown in the assignee list after you sign in"), {
      target: { value: "second-user" },
    });
    fireEvent.click(document.querySelector(".aico-welcome .e-dlg-closeicon-btn")!);
    await waitFor(() => {
      expect(window.localStorage.getItem("aico.githubLogin")).toBe("second-user");
    });
  });
});
