"use client";

import { useEffect, useMemo, useState } from "react";
import { ShieldCheck, ShieldAlert, Users } from "lucide-react";
import { getLastProject, logActivity } from "@/lib/activity";
import type { ProjectAccess, AccessPerson } from "@/lib/jira";
import { Badge, Button, EmptyState, ErrorState, Metric, PageHeader, Section, Skeleton, SourceChip, relativeTime } from "./ui";

type Filter = "access" | "all";

export default function AccessPanel() {
  const [projectKey, setProjectKey] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ProjectAccess | null>(null);
  const [filter, setFilter] = useState<Filter>("access");

  async function load(key = projectKey) {
    const k = key.trim().toUpperCase();
    if (!k) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/project-access?projectKey=${encodeURIComponent(k)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setData(json);
      logActivity("projects", `Checked who can access ${k}`);
    } catch (err: any) {
      setError(err.message ?? "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const k = getLastProject();
    if (k) {
      setProjectKey(k);
      load(k);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const withAccess = useMemo(() => data?.people.filter((p) => p.canBrowse && p.active) ?? [], [data]);
  const viaLicenceOnly = withAccess.filter((p) => p.roles.length === 0);
  const staleRoleMembers = data?.people.filter((p) => !p.canBrowse) ?? [];
  const shown = filter === "access" ? withAccess : data?.people ?? [];

  return (
    <div className="page">
      <PageHeader
        eyebrow="Access"
        title={data ? `Who can see ${data.project.key}` : "Who can see a project"}
        description="Everyone Jira lets open the project, how they get in, and whether any end users or anonymous visitors can see it. Read-only."
        actions={
          <form
            onSubmit={(e) => {
              e.preventDefault();
              load();
            }}
            className="flex gap-2"
          >
            <input
              value={projectKey}
              onChange={(e) => setProjectKey(e.target.value)}
              placeholder="Project key"
              aria-label="Project key"
              className="w-36 px-3 py-2 text-sm uppercase placeholder:normal-case"
            />
            <Button type="submit" variant="primary" loading={loading} disabled={!projectKey.trim()}>
              Check
            </Button>
          </form>
        }
      />

      {error && <ErrorState message={error} onRetry={() => load()} />}

      {!data && !loading && !error && (
        <EmptyState icon={Users} title="Enter a project key to see who has access" description="For example ONEHR. Nothing in Jira is changed." />
      )}

      {loading && !data && (
        <div className="space-y-6">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      )}

      {data && (
        <div className={loading ? "opacity-60 transition-opacity" : ""}>
          <div className="grid grid-cols-2 gap-x-6 gap-y-8 border-y border-border py-6 lg:grid-cols-4">
            <Metric label="Active people with access" value={withAccess.length} caption={`${withAccess.length - viaLicenceOnly.length} through a project role`} />
            <Metric
              label="Access without a role"
              value={viaLicenceOnly.length}
              tone={viaLicenceOnly.length ? "amber" : "green"}
              caption={viaLicenceOnly.length ? "Via Jira licence" : "Everyone has a role"}
            />
            <Metric
              label="End-user accounts on site"
              value={data.customerAccounts ?? "?"}
              tone={data.customerAccounts ? "amber" : data.customerAccounts === 0 ? "green" : undefined}
              caption={data.customerAccounts == null ? "Needs admin rights to read" : data.customerAccounts ? "Customer accounts exist" : "No customer accounts"}
            />
            <Metric label="Apps with access" value={data.apps.length} caption="Integrations and bots" />
          </div>

          <Verdict data={data} licenceOnly={viaLicenceOnly.length} />

          <Section
            title="People"
            description={filter === "access" ? "Active accounts that can open the project." : "Also shows role members who can't get in, such as deactivated accounts."}
            action={
              <div className="flex gap-1">
                <Button size="sm" variant={filter === "access" ? "secondary" : "ghost"} onClick={() => setFilter("access")}>
                  With access ({withAccess.length})
                </Button>
                <Button size="sm" variant={filter === "all" ? "secondary" : "ghost"} onClick={() => setFilter("all")}>
                  All ({data.people.length})
                </Button>
              </div>
            }
          >
            <PeopleTable people={shown} />
            {filter === "access" && staleRoleMembers.length > 0 && (
              <p className="mt-3 text-xs text-muted">
                {staleRoleMembers.length} role {staleRoleMembers.length === 1 ? "member can't" : "members can't"} get in (
                {staleRoleMembers.map((p) => p.name).join(", ")}). Switch to All to see them, or remove them from the role in Jira.
              </p>
            )}
          </Section>

          <Section title="How access is granted" description={`Browse Projects grants in “${data.permissionScheme ?? "unknown scheme"}”.`}>
            <ul className="divide-y divide-border rounded-lg border border-border bg-panel text-sm">
              {data.browseGrants.length === 0 && <li className="px-4 py-3 text-muted">This connection can't read the permission scheme (needs Jira admin rights).</li>}
              {data.browseGrants.map((g, i) => (
                <li key={i} className="flex items-center gap-3 px-4 py-2.5">
                  <Badge tone={g.kind === "anyone" ? "red" : g.kind === "licence" ? "amber" : "neutral"}>{g.kind}</Badge>
                  <span>{g.label}</span>
                </li>
              ))}
              {data.roleGroups.map((g, i) => (
                <li key={`g${i}`} className="flex items-center gap-3 px-4 py-2.5">
                  <Badge tone="blue">group</Badge>
                  <span>
                    {g.group} <span className="text-muted">is in role {g.role}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Section>

          {data.licences && (
            <Section title="Licences on this site" description="Customer and service-desk licences are how end users usually get into Jira.">
              <div className="grid gap-2 sm:grid-cols-3">
                {data.licences.map((l) => (
                  <div key={l.key} className="flex items-center justify-between rounded-md border border-border bg-panel px-3 py-2.5 text-sm">
                    <span className="text-muted">{l.name}</span>
                    <span className="tabular font-medium">{l.userCount}</span>
                  </div>
                ))}
              </div>
            </Section>
          )}

          {data.apps.length > 0 && (
            <Section title="Apps" description="Integrations that can read this project.">
              <div className="flex flex-wrap gap-1.5">
                {data.apps.map((a) => (
                  <Badge key={a}>{a}</Badge>
                ))}
              </div>
            </Section>
          )}

          <div className="mt-10 flex flex-wrap items-center gap-2 border-t border-border pt-6">
            <SourceChip kind="Jira" label={`project ${data.project.key}`} href={data.project.url} />
            <SourceChip kind="Jira" label="Browse Projects permission search" />
            <SourceChip kind="Jira" label="project roles" />
            <span className="flex-1" />
            <span className="text-xs text-subtle">Checked {relativeTime(data.fetchedAt)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function Verdict({ data, licenceOnly }: { data: ProjectAccess; licenceOnly: number }) {
  let tone: "green" | "amber" | "red" = "green";
  let title = "Only the project team can see this project.";
  let detail = "Every way in goes through a project role, and there are no end-user accounts.";
  if (data.openToAnonymous) {
    tone = "red";
    title = "Anyone on the internet can see this project.";
    detail = "The permission scheme grants Browse Projects to anonymous users. Make the project private in Project settings → Access.";
  } else if (data.customerAccounts) {
    tone = "amber";
    title = `${data.customerAccounts} end-user (customer) accounts exist on this site.`;
    detail = "They can't open this project right now, but check that no customer licence or group is ever added to the Browse grants.";
  } else if (data.openToAllLicensed) {
    tone = "amber";
    title = "No end users can see this project, but it isn't locked to the team.";
    detail = `Anyone given a Jira licence can open it, which is how ${licenceOnly} ${licenceOnly === 1 ? "person has" : "people have"} access without a role. To make the role list the only way in, set Project settings → Access to Private and add those people as Members first.`;
  }
  const Icon = tone === "green" ? ShieldCheck : ShieldAlert;
  const color = { green: "text-emerald-400 border-emerald-500/20 bg-emerald-500/[0.05]", amber: "text-amber-400 border-amber-500/20 bg-amber-500/[0.05]", red: "text-red-400 border-red-500/20 bg-red-500/[0.05]" }[tone];
  return (
    <div className={`mt-8 flex gap-3 rounded-lg border p-4 ${color}`}>
      <Icon size={16} className="mt-0.5 shrink-0" />
      <div>
        <div className="text-sm font-medium text-fg">{title}</div>
        <div className="mt-0.5 text-sm text-muted">{detail}</div>
      </div>
    </div>
  );
}

function PeopleTable({ people }: { people: AccessPerson[] }) {
  if (people.length === 0) return <EmptyState compact title="No people found." />;
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-[520px] text-sm">
        <thead className="bg-fg/[0.03] text-left text-xs text-muted">
          <tr>
            <th className="px-4 py-2 font-medium">Name</th>
            <th className="px-4 py-2 font-medium">How they get in</th>
            <th className="px-4 py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {people.map((p) => (
            <tr key={p.accountId}>
              <td className="px-4 py-2.5">
                <div className="font-medium">{p.name}</div>
                {p.email && <div className="text-xs text-subtle">{p.email}</div>}
              </td>
              <td className="px-4 py-2.5">
                {p.roles.length ? (
                  <span className="flex flex-wrap gap-1">
                    {p.roles.map((r) => (
                      <Badge key={r} tone={r === "Administrator" ? "violet" : "neutral"}>
                        {r}
                      </Badge>
                    ))}
                  </span>
                ) : (
                  <Badge tone="amber">{p.via}</Badge>
                )}
              </td>
              <td className="px-4 py-2.5">
                {p.canBrowse ? (
                  <Badge tone="green" dot>
                    Can open
                  </Badge>
                ) : (
                  <Badge tone="red" dot>
                    {p.active ? "No access" : "Deactivated"}
                  </Badge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
