import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Markdown from "./Markdown";

describe("Markdown", () => {
  it("renders headings, lists, task items, code, and links", () => {
    const tick = String.fromCharCode(96);
    const source = [
      "## Scope",
      "",
      "- [ ] one",
      "- [x] two",
      "",
      "Use " + tick + "npm test" + tick + " and see [docs](https://example.com) or #38.",
    ].join("\n");
    const { container } = render(<Markdown source={source} />);
    expect(container.querySelector("h4")?.textContent).toBe("Scope");
    expect(container.querySelectorAll("li.md-task")).toHaveLength(2);
    expect(container.querySelector("code")?.textContent).toBe("npm test");
    const links = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(links).toContain("https://example.com");
    expect(links.some((h) => h?.endsWith("/issues/38"))).toBe(true);
  });

  it("shows raw HTML as text and drops javascript: links", () => {
    const { container } = render(
      <Markdown source={'<img src=x onerror=alert(1)> [bad](javascript:alert(1)) **bold**'} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("strong")?.textContent).toBe("bold");
  });

  it("renders tables and fenced code blocks", () => {
    const tick = String.fromCharCode(96);
    const source = ["| A | B |", "| --- | --- |", "| 1 | 2 |", "", tick + tick + tick, "<b>x</b>", tick + tick + tick].join("\n");
    const { container } = render(<Markdown source={source} />);
    expect(container.querySelectorAll("th")).toHaveLength(2);
    expect(container.querySelector("pre code")?.textContent).toBe("<b>x</b>");
  });
});
