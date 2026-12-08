import { getJiraConfig, isJiraConfigured } from "./config";

export interface JiraIssue {
  key: string;
  summary: string;
  status: string;
  issueType: string;
  assignee: string | null;
  updated: string;
  created: string;
  description: string;
  storyPoints: number | null;
  epicKey: string | null;
  acceptanceCriteria: string | null;
  labels: string[];
  url: string;
}

export interface JiraComment {
  author: string;
  body: string;
  created: string;
}

class JiraNotConfiguredError extends Error {
  constructor() {
    super("Jira is not configured. Connect it from the Connector tab.");
    this.name = "JiraNotConfiguredError";
  }
}

async function authHeader(): Promise<string> {
  const { email, apiToken } = await getJiraConfig();
  const raw = `${email}:${apiToken}`;
  return `Basic ${Buffer.from(raw).toString("base64")}`;
}

/** Transient connection hiccups (cold TCP/TLS handshake, brief network blips) happen
 * occasionally and aren't Jira's or the user's fault — retry a couple of times before
 * surfacing an error, same approach as the Gemini transient-error handling. */
async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  const delays = [300, 800, 1500];
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(url, init);
    } catch (err: any) {
      if (attempt >= delays.length) {
        const cause = err?.cause ? ` (${err.cause.code ?? err.cause.message ?? err.cause})` : "";
        throw new Error(`Could not reach Jira: ${err.message}${cause}`);
      }
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
}

async function jiraFetch(path: string, init?: RequestInit): Promise<any> {
  if (!(await isJiraConfigured())) throw new JiraNotConfiguredError();
  const [{ baseUrl }, auth] = await Promise.all([getJiraConfig(), authHeader()]);
  const res = await fetchWithRetry(`${baseUrl}${path}`, {
    ...init,
    headers: {
      Authorization: auth,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Jira API error ${res.status}: ${text.slice(0, 500)}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

function adfToText(adf: any): string {
  if (!adf) return "";
  if (typeof adf === "string") return adf;
  let out = "";
  const walk = (node: any) => {
    if (!node) return;
    if (node.type === "text") out += node.text ?? "";
    if (node.type === "paragraph") out += "\n";
    for (const child of node.content ?? []) walk(child);
  };
  walk(adf);
  return out.trim();
}

/** A section title inside a description: a real heading, or a paragraph that is
 * entirely bold (how this team writes "Acceptance Criteria", "Dev Notes", ...). */
function sectionTitle(node: any): string | null {
  if (node?.type === "heading") return adfToText(node);
  if (node?.type !== "paragraph") return null;
  const texts = (node.content ?? []).filter((c: any) => c.type === "text" && c.text?.trim());
  if (!texts.length || !texts.every((c: any) => c.marks?.some((m: any) => m.type === "strong"))) return null;
  return adfToText(node);
}

const AC_TITLE = /^\s*(acceptance criteria|acceptance criterion|ac)\s*:?\s*$/i;

/** Sites without a dedicated AC field keep acceptance criteria in the description.
 * Takes the "Acceptance Criteria" section (up to the next section title); failing
 * that, any Gherkin Given/When/Then lines. Returns null when neither is there. */
function acceptanceCriteriaFromDescription(adf: any): string | null {
  const nodes: any[] = adf && typeof adf === "object" ? adf.content ?? [] : [];
  const start = nodes.findIndex((n) => AC_TITLE.test(sectionTitle(n) ?? ""));
  if (start !== -1) {
    const body: any[] = [];
    for (const n of nodes.slice(start + 1)) {
      if (sectionTitle(n) !== null) break;
      body.push(n);
    }
    const text = adfToText({ type: "doc", content: body });
    if (text) return text;
  }
  const gherkin = adfToText(adf)
    .split("\n")
    .filter((line) => /^\s*(given|when|then|and)\b/i.test(line));
  return gherkin.some((l) => /^\s*given\b/i.test(l)) && gherkin.some((l) => /^\s*then\b/i.test(l))
    ? gherkin.join("\n").trim()
    : null;
}

function mapIssue(raw: any, baseUrl: string): JiraIssue {
  const f = raw.fields ?? {};
  return {
    key: raw.key,
    summary: f.summary ?? "",
    status: f.status?.name ?? "Unknown",
    issueType: f.issuetype?.name ?? "Unknown",
    assignee: f.assignee?.displayName ?? null,
    updated: f.updated ?? "",
    created: f.created ?? "",
    description: adfToText(f.description),
    storyPoints: f.customfield_10016 ?? f.storyPoints ?? null,
    epicKey: f.parent?.key ?? f.epic?.key ?? null,
    acceptanceCriteria:
      (f.customfield_10100 ? adfToText(f.customfield_10100) : null) ||
      acceptanceCriteriaFromDescription(f.description),
    labels: f.labels ?? [],
    url: `${baseUrl}/browse/${raw.key}`,
  };
}

/** Fast aggregate count for a bounded JQL query, via Jira's approximate-count
 * endpoint — used to build our own live stat widgets without paging through
 * every issue. "Approximate" per Atlassian's naming, but accurate in practice
 * for dashboard-style counts. */
export async function approximateCount(jql: string): Promise<number> {
  const data = await jiraFetch(`/rest/api/3/search/approximate-count`, {
    method: "POST",
    body: JSON.stringify({ jql }),
  });
  return data.count as number;
}

/** Search issues by JQL. Accepts a plain-language hint too, which is passed through
 * as-is if it already looks like JQL, otherwise the caller (chat route) should
 * convert it to JQL via Gemini before calling this.
 *
 * Uses POST /rest/api/3/search/jql — the old GET /rest/api/3/search was removed
 * by Atlassian (see https://developer.atlassian.com/changelog/#CHANGE-2046). */
export async function searchIssues(jql: string, maxResults = 50): Promise<JiraIssue[]> {
  const [data, { baseUrl }] = await Promise.all([
    jiraFetch(`/rest/api/3/search/jql`, {
      method: "POST",
      body: JSON.stringify({
        jql,
        maxResults,
        // mapIssue reads story points (customfield_10016) and acceptance criteria
        // (customfield_10100); without them here every searched story looks
        // unestimated and missing AC in health checks.
        fields: [
          "summary", "status", "issuetype", "assignee", "updated", "created", "description", "labels", "parent",
          "customfield_10016", "customfield_10100",
        ],
      }),
    }),
    getJiraConfig(),
  ]);
  return (data.issues ?? []).map((raw: any) => mapIssue(raw, baseUrl));
}

export interface JiraProject {
  key: string;
  name: string;
}

export async function getProjects(): Promise<JiraProject[]> {
  const data = await jiraFetch(`/rest/api/3/project/search`);
  return (data?.values ?? []).map((p: any) => ({ key: p.key, name: p.name }));
}

export interface JiraVersion {
  id: string;
  name: string;
  released: boolean;
}

export async function getVersions(projectKey: string): Promise<JiraVersion[]> {
  const data = await jiraFetch(`/rest/api/3/project/${encodeURIComponent(projectKey)}/versions`);
  return (data ?? []).map((v: any) => ({ id: v.id, name: v.name, released: !!v.released }));
}

/** Exact status counts for a JQL scope (e.g. one fixVersion) — approximateCount
 * only gives a total, not a breakdown, so this pages through /search/jql fetching
 * just the status field (light payload) and tallies client-side. Capped at a few
 * pages so a huge scope can't turn a dashboard widget into a slow crawl. */
export async function getStatusBreakdown(jql: string, maxPages = 5): Promise<{ status: string; count: number }[]> {
  const counts = new Map<string, number>();
  let nextPageToken: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const data = await jiraFetch(`/rest/api/3/search/jql`, {
      method: "POST",
      body: JSON.stringify({ jql, maxResults: 100, fields: ["status"], ...(nextPageToken ? { nextPageToken } : {}) }),
    });
    for (const raw of data.issues ?? []) {
      const name = raw.fields?.status?.name ?? "Unknown";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    if (data.isLast || !data.nextPageToken) break;
    nextPageToken = data.nextPageToken;
  }
  return [...counts.entries()].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count);
}

export async function getIssue(key: string): Promise<JiraIssue> {
  const [raw, { baseUrl }] = await Promise.all([jiraFetch(`/rest/api/3/issue/${key}`), getJiraConfig()]);
  return mapIssue(raw, baseUrl);
}

export async function getIssueComments(key: string): Promise<JiraComment[]> {
  const data = await jiraFetch(`/rest/api/3/issue/${key}/comment`);
  return (data.comments ?? []).map((c: any) => ({
    author: c.author?.displayName ?? "Unknown",
    body: adfToText(c.body),
    created: c.created,
  }));
}

export interface NewIssueFields {
  projectKey: string;
  issueType: string;
  summary: string;
  description: string;
  labels?: string[];
  epicKey?: string;
}

/** Actually creates the issue in Jira. Only ever called after explicit PM approval
 * (see src/lib/drafts.ts) — never call this directly from a route handler. */
export async function createIssue(fields: NewIssueFields): Promise<{ key: string; url: string }> {
  const body = {
    fields: {
      project: { key: fields.projectKey },
      issuetype: { name: fields.issueType },
      summary: fields.summary,
      description: {
        type: "doc",
        version: 1,
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: fields.description }],
          },
        ],
      },
      labels: fields.labels ?? [],
      ...(fields.epicKey ? { parent: { key: fields.epicKey } } : {}),
    },
  };
  const [data, { baseUrl }] = await Promise.all([
    jiraFetch(`/rest/api/3/issue`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
    getJiraConfig(),
  ]);
  return { key: data.key, url: `${baseUrl}/browse/${data.key}` };
}

/** Actually updates the issue in Jira. Only ever called after explicit PM approval. */
export async function updateIssue(key: string, fields: Record<string, unknown>): Promise<void> {
  await jiraFetch(`/rest/api/3/issue/${key}`, {
    method: "PUT",
    body: JSON.stringify({ fields }),
  });
}

/* ------------------------------------------------------------ Project access */

export interface AccessGrant {
  /** role | licence (any user with a product licence) | group | user | anyone (anonymous) | other */
  kind: "role" | "licence" | "group" | "user" | "anyone" | "other";
  label: string;
}

export interface AccessPerson {
  accountId: string;
  name: string;
  email: string | null;
  active: boolean;
  canBrowse: boolean;
  roles: string[];
  /** Why they can see the project: their roles, or the licence-wide grant. */
  via: string;
}

export interface ProjectAccess {
  project: { key: string; name: string; url: string };
  permissionScheme: string | null;
  browseGrants: AccessGrant[];
  /** Anyone with a Jira product licence can open the project, role or not. */
  openToAllLicensed: boolean;
  /** Anonymous (not logged in) users can open the project. */
  openToAnonymous: boolean;
  people: AccessPerson[];
  apps: string[];
  roleGroups: { role: string; group: string }[];
  /** Customer / portal-only accounts on the site: end users in a service-desk sense. */
  customerAccounts: number | null;
  licences: { key: string; name: string; userCount: number }[] | null;
  fetchedAt: string;
}

/** Offset-paged endpoints that return a bare array (user searches). */
async function jiraPagedArray(path: string, pageSize = 100, max = 2000): Promise<any[]> {
  const out: any[] = [];
  const sep = path.includes("?") ? "&" : "?";
  for (let start = 0; start < max; start += pageSize) {
    const page = await jiraFetch(`${path}${sep}startAt=${start}&maxResults=${pageSize}`);
    if (!Array.isArray(page)) break;
    out.push(...page);
    if (page.length < pageSize) break;
  }
  return out;
}

function describeGrant(holder: any): AccessGrant {
  const h = holder ?? {};
  if (h.type === "projectRole") return { kind: "role", label: h.projectRole?.name ?? h.parameter ?? "Project role" };
  if (h.type === "applicationRole")
    return { kind: "licence", label: h.parameter ? `Licensed users of ${h.parameter}` : "Any user with a Jira licence" };
  if (h.type === "group") return { kind: "group", label: h.group?.name ?? h.parameter ?? "Group" };
  if (h.type === "user") return { kind: "user", label: h.user?.displayName ?? "User" };
  if (h.type === "anyone") return { kind: "anyone", label: "Anyone, including anonymous visitors" };
  return { kind: "other", label: `${h.type ?? "Unknown"}${h.parameter ? `: ${h.parameter}` : ""}` };
}

/** Who can see a project and why: the permission scheme's Browse Projects grants,
 * the project's role members, and every user Jira says can browse it. Read-only. */
export async function getProjectAccess(projectKey: string): Promise<ProjectAccess> {
  const key = encodeURIComponent(projectKey);
  const { baseUrl } = await getJiraConfig();
  const project = await jiraFetch(`/rest/api/3/project/${key}`);

  const [scheme, roleLinks, browseUsers, siteUsers, appRoles] = await Promise.all([
    jiraFetch(`/rest/api/3/project/${key}/permissionscheme?expand=permissions,user,group,projectRole`).catch(() => null),
    jiraFetch(`/rest/api/3/project/${key}/role`),
    jiraPagedArray(`/rest/api/3/user/permission/search?projectKey=${key}&permissions=BROWSE_PROJECTS`),
    // Site-wide lists need broader rights; the page still works without them.
    jiraPagedArray(`/rest/api/3/users/search`).catch(() => null),
    jiraFetch(`/rest/api/3/applicationrole`).catch(() => null),
  ]);

  const browseGrants: AccessGrant[] = (scheme?.permissions ?? [])
    .filter((g: any) => g.permission === "BROWSE_PROJECTS")
    .map((g: any) => describeGrant(g.holder));

  const roles = await Promise.all(
    Object.entries(roleLinks ?? {}).map(async ([name, url]) => {
      const id = String(url).split("/").pop();
      const role = await jiraFetch(`/rest/api/3/project/${key}/role/${id}`);
      return { name, actors: (role?.actors ?? []) as any[] };
    })
  );

  const rolesOf = new Map<string, string[]>();
  const roleUserNames = new Map<string, string>();
  const roleGroups: { role: string; group: string }[] = [];
  for (const r of roles) {
    for (const a of r.actors) {
      const id = a.actorUser?.accountId;
      if (id) {
        rolesOf.set(id, [...(rolesOf.get(id) ?? []), r.name]);
        roleUserNames.set(id, a.displayName ?? "");
      } else if (a.actorGroup) {
        roleGroups.push({ role: r.name, group: a.actorGroup.displayName ?? a.actorGroup.name ?? "Group" });
      }
    }
  }

  const site = new Map<string, any>((siteUsers ?? []).map((u: any) => [u.accountId, u]));
  const openToAllLicensed = browseGrants.some((g) => g.kind === "licence");
  const openToAnonymous = browseGrants.some((g) => g.kind === "anyone");

  const people = new Map<string, AccessPerson>();
  const apps: string[] = [];
  for (const u of browseUsers) {
    if (u.accountType === "app") {
      apps.push(u.displayName);
      continue;
    }
    const r = rolesOf.get(u.accountId) ?? [];
    people.set(u.accountId, {
      accountId: u.accountId,
      name: u.displayName,
      email: u.emailAddress || null,
      active: u.active !== false,
      canBrowse: true,
      roles: r,
      via: r.length ? r.join(", ") : openToAllLicensed ? "Jira licence (no role)" : "Group or direct grant",
    });
  }
  // Role members Jira didn't list as able to browse: usually deactivated accounts.
  for (const [id, r] of rolesOf) {
    if (people.has(id)) continue;
    const u = site.get(id);
    if (u?.accountType === "app") continue;
    people.set(id, {
      accountId: id,
      name: u?.displayName ?? roleUserNames.get(id) ?? id,
      email: u?.emailAddress || null,
      active: u ? u.active !== false : false,
      canBrowse: false,
      roles: r,
      via: r.join(", "),
    });
  }

  return {
    project: { key: project.key, name: project.name, url: `${baseUrl}/browse/${project.key}` },
    permissionScheme: scheme?.name ?? null,
    browseGrants,
    openToAllLicensed,
    openToAnonymous,
    people: [...people.values()].sort((a, b) => Number(b.canBrowse) - Number(a.canBrowse) || a.name.localeCompare(b.name)),
    apps: apps.sort((a, b) => a.localeCompare(b)),
    roleGroups,
    customerAccounts: siteUsers ? siteUsers.filter((u: any) => u.accountType === "customer").length : null,
    licences: Array.isArray(appRoles) ? appRoles.map((a: any) => ({ key: a.key, name: a.name, userCount: a.userCount ?? 0 })) : null,
    fetchedAt: new Date().toISOString(),
  };
}
