import { Fragment, type ReactNode } from "react";

/**
 * Small, dependency-free Markdown renderer for GitHub issue bodies and comments.
 * It builds React elements directly and never injects HTML, so raw HTML in an
 * issue is shown as text and cannot run. Links are limited to http(s), mailto,
 * and same-page anchors.
 */

const ISSUE_URL = "https://github.com/codeplatoon-devops/aico-transformation/issues/";
const B = String.fromCharCode(96); // backtick
const FENCE_MARK = "(?:" + B + "{3}|~~~)";

function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (/^(https?:\/\/|mailto:)/i.test(href)) return href;
  if (href.startsWith("#")) return href;
  return null;
}

const INLINE = new RegExp(
  [
    "(" + B + "+)([^" + B + "]|[^" + B + "][\\s\\S]*?[^" + B + "])\\1(?!" + B + ")", // 1,2 code
    "!\\[([^\\]]*)\\]\\(([^)\\s]+)(?:\\s+\"[^\"]*\")?\\)", // 3,4 image
    "\\[([^\\]]+)\\]\\(([^)\\s]+)(?:\\s+\"[^\"]*\")?\\)", // 5,6 link
    "<(https?:\\/\\/[^\\s>]+)>", // 7 autolink
    "\\*\\*([\\s\\S]+?)\\*\\*", // 8 bold
    "__([^_\\s][\\s\\S]*?)__", // 9 bold
    "~~([\\s\\S]+?)~~", // 10 strike
    "\\*([^\\s*][\\s\\S]*?)\\*", // 11 italic
    "(?<![A-Za-z0-9_])_([^\\s_][\\s\\S]*?)_(?![A-Za-z0-9_])", // 12 italic
    "(https?:\\/\\/[^\\s<]+[^\\s<.,;:!?)\\]])", // 13 bare url
    "(?<![\\w/&])#(\\d+)\\b", // 14 issue ref
  ].join("|"),
  "g",
);

export function renderInline(text: string, keyPrefix = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  const re = new RegExp(INLINE.source, "g");
  let m: RegExpExecArray | null;
  const pushText = (value: string) => {
    if (!value) return;
    const parts = value.split(/\n/);
    parts.forEach((part, idx) => {
      if (idx > 0) out.push(<br key={keyPrefix + "-br-" + n++} />);
      if (part) out.push(<Fragment key={keyPrefix + "-t-" + n++}>{part}</Fragment>);
    });
  };
  while ((m = re.exec(text))) {
    if (m[0] === "") {
      re.lastIndex += 1;
      continue;
    }
    pushText(text.slice(last, m.index));
    const key = keyPrefix + "-m-" + n++;
    if (m[2] !== undefined) {
      out.push(<code key={key}>{m[2]}</code>);
    } else if (m[4] !== undefined) {
      const href = safeHref(m[4]);
      out.push(
        href ? (
          <a key={key} href={href} target="_blank" rel="noreferrer noopener">
            {m[3] || "image"}
          </a>
        ) : (
          <Fragment key={key}>{m[3]}</Fragment>
        ),
      );
    } else if (m[6] !== undefined) {
      const href = safeHref(m[6]);
      out.push(
        href ? (
          <a key={key} href={href} target="_blank" rel="noreferrer noopener">
            {renderInline(m[5], key)}
          </a>
        ) : (
          <Fragment key={key}>{renderInline(m[5], key)}</Fragment>
        ),
      );
    } else if (m[7] !== undefined) {
      out.push(
        <a key={key} href={m[7]} target="_blank" rel="noreferrer noopener">
          {m[7]}
        </a>,
      );
    } else if (m[8] !== undefined || m[9] !== undefined) {
      const inner = (m[8] ?? m[9]) as string;
      out.push(<strong key={key}>{renderInline(inner, key)}</strong>);
    } else if (m[10] !== undefined) {
      out.push(<del key={key}>{renderInline(m[10], key)}</del>);
    } else if (m[11] !== undefined || m[12] !== undefined) {
      const inner = (m[11] ?? m[12]) as string;
      out.push(<em key={key}>{renderInline(inner, key)}</em>);
    } else if (m[13] !== undefined) {
      out.push(
        <a key={key} href={m[13]} target="_blank" rel="noreferrer noopener">
          {m[13]}
        </a>,
      );
    } else if (m[14] !== undefined) {
      out.push(
        <a key={key} href={ISSUE_URL + m[14]} target="_blank" rel="noreferrer noopener">
          {"#" + m[14]}
        </a>,
      );
    }
    last = m.index + m[0].length;
  }
  pushText(text.slice(last));
  return out;
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = new RegExp("^\\s{0,3}(" + FENCE_MARK + ")\\s*(\\S*)\\s*$");
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const UL = /^(\s*)[-*+]\s+(.*)$/;
const OL = /^(\s*)(\d+)[.)]\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

function isBlockStart(line: string, next: string | undefined): boolean {
  return (
    HEADING.test(line) ||
    FENCE.test(line) ||
    HR.test(line) ||
    UL.test(line) ||
    OL.test(line) ||
    QUOTE.test(line) ||
    (line.includes("|") && next !== undefined && TABLE_SEP.test(next))
  );
}

function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  return row.split("|").map((c) => c.trim());
}

interface ListItem {
  indent: number;
  ordered: boolean;
  start: number;
  lines: string[];
}

function renderList(items: ListItem[], key: string): ReactNode {
  const ordered = items[0].ordered;
  const baseIndent = items[0].indent;
  const groups: { head: string[]; children: ListItem[] }[] = [];
  for (const item of items) {
    if (item.indent <= baseIndent + 1 || groups.length === 0) {
      groups.push({ head: item.lines, children: [] });
    } else {
      groups[groups.length - 1].children.push(item);
    }
  }
  const children = groups.map((g, idx) => {
    const text = g.head.join("\n");
    const task = /^\[( |x|X)\]\s+/.exec(text);
    const body = task ? text.slice(task[0].length) : text;
    const done = task ? task[1].toLowerCase() === "x" : false;
    return (
      <li key={key + "-" + idx} className={task ? "md-task" : undefined}>
        {task ? <input type="checkbox" checked={done} readOnly disabled aria-label={done ? "Done" : "Not done"} /> : null}
        {renderInline(body, key + "-" + idx)}
        {g.children.length ? renderList(g.children, key + "-" + idx + "-sub") : null}
      </li>
    );
  });
  return ordered ? (
    <ol key={key} start={items[0].start !== 1 ? items[0].start : undefined}>
      {children}
    </ol>
  ) : (
    <ul key={key}>{children}</ul>
  );
}

export function renderMarkdown(source: string): ReactNode[] {
  const lines = (source || "").replace(/\r\n?/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = "b" + k++;
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const closer = new RegExp("^\\s{0,3}" + (fence[1][0] === B ? B + "{3,}" : "~~~") + "\\s*$");
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !closer.test(lines[i])) {
        buf.push(lines[i]);
        i += 1;
      }
      i += 1;
      out.push(
        <pre key={key}>
          <code>{buf.join("\n")}</code>
        </pre>,
      );
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = Math.min(6, heading[1].length + 2); // keep page heading order: # -> h3
      const Tag = ("h" + level) as "h3" | "h4" | "h5" | "h6";
      out.push(<Tag key={key}>{renderInline(heading[2], key)}</Tag>);
      i += 1;
      continue;
    }
    if (HR.test(line)) {
      out.push(<hr key={key} />);
      i += 1;
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const head = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      out.push(
        <div key={key} className="md-table-wrap">
          <table>
            <thead>
              <tr>
                {head.map((c, idx) => (
                  <th key={idx} scope="col">
                    {renderInline(c, key + "-h" + idx)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {head.map((_, ci) => (
                    <td key={ci}>{renderInline(r[ci] ?? "", key + "-" + ri + "-" + ci)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (QUOTE.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) {
        buf.push((QUOTE.exec(lines[i]) as RegExpExecArray)[1]);
        i += 1;
      }
      out.push(<blockquote key={key}>{renderMarkdown(buf.join("\n"))}</blockquote>);
      continue;
    }
    if (UL.test(line) || OL.test(line)) {
      const items: ListItem[] = [];
      while (i < lines.length) {
        const ul = UL.exec(lines[i]);
        const ol = OL.exec(lines[i]);
        if (ul) {
          items.push({ indent: ul[1].replace(/\t/g, "  ").length, ordered: false, start: 1, lines: [ul[2]] });
        } else if (ol) {
          items.push({ indent: ol[1].replace(/\t/g, "  ").length, ordered: true, start: Number(ol[2]), lines: [ol[3]] });
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
          items[items.length - 1].lines.push(lines[i].trim());
        } else {
          break;
        }
        i += 1;
      }
      out.push(renderList(items, key));
      continue;
    }
    const buf: string[] = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i], lines[i + 1])) {
      buf.push(lines[i]);
      i += 1;
    }
    out.push(<p key={key}>{renderInline(buf.join("\n"), key)}</p>);
  }
  return out;
}

export default function Markdown({ source, className }: { source: string; className?: string }) {
  return <div className={"md" + (className ? " " + className : "")}>{renderMarkdown(source)}</div>;
}
