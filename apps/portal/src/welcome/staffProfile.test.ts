import { afterEach, describe, expect, it } from "vitest";
import { assigneeChoices, dismissWelcome, readGithubLogin, saveGithubLogin, welcomeDismissed } from "./staffProfile";

afterEach(() => {
  window.localStorage.clear();
});

describe("staff profile", () => {
  it("remembers a GitHub login and ignores invalid names", () => {
    expect(readGithubLogin()).toBe("");
    saveGithubLogin("Bigessfour");
    expect(readGithubLogin()).toBe("Bigessfour");
    saveGithubLogin("not a user");
    expect(readGithubLogin()).toBe("Bigessfour");
    saveGithubLogin("");
    expect(readGithubLogin()).toBe("");
  });

  it("shows the welcome once until dismissed", () => {
    expect(welcomeDismissed()).toBe(false);
    dismissWelcome();
    expect(welcomeDismissed()).toBe(true);
  });

  it("builds assignee choices from tickets, the saved login, and collaborators", () => {
    expect(
      assigneeChoices(
        [{ AssigneeName: "Troy" }, { AssigneeName: "Unassigned" }, { AssigneeName: "not a user" }],
        "Bigessfour",
        ["Ada", "Troy"],
      ),
    ).toEqual(["Ada", "Bigessfour", "Troy"]);
  });
});
