const DISMISS_KEY = "aico.welcome.dismissed";
const LOGIN_KEY = "aico.githubLogin";

export const GITHUB_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function welcomeDismissed(): boolean {
  return storage()?.getItem(DISMISS_KEY) === "1";
}

export function dismissWelcome(): void {
  storage()?.setItem(DISMISS_KEY, "1");
}

export function readGithubLogin(): string {
  const value = storage()?.getItem(LOGIN_KEY) ?? "";
  return GITHUB_LOGIN_RE.test(value) ? value : "";
}

export function saveGithubLogin(login: string): void {
  const store = storage();
  if (!store) return;
  const trimmed = login.trim();
  if (!trimmed) {
    store.removeItem(LOGIN_KEY);
  } else if (GITHUB_LOGIN_RE.test(trimmed)) {
    store.setItem(LOGIN_KEY, trimmed);
  }
  window.dispatchEvent(new Event("aico-staff-updated"));
}

export function assigneeChoices(
  tickets: { AssigneeName?: string }[],
  savedLogin: string,
  extra: string[] = [],
): string[] {
  const names = new Set<string>();
  const add = (value: string) => {
    const login = value.trim();
    if (!login || login.toLowerCase() === "unassigned") return;
    if (!GITHUB_LOGIN_RE.test(login)) return;
    names.add(login);
  };
  for (const ticket of tickets) add(ticket.AssigneeName || "");
  add(savedLogin);
  for (const login of extra) add(login);
  return [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}
