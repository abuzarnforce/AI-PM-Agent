"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, CalendarDays, FileText, History, Sparkles, Trash2, Upload, X } from "lucide-react";
import { linkifyTicketKeys } from "@/lib/useJiraBaseUrl";
import { logActivity } from "@/lib/activity";
import type { Confidence, StandupNote, StandupUpdate, TeamMember } from "@/lib/standup";
import { Badge, Button, EmptyState, ErrorState, Field, HumanApprovalNote, Section, Skeleton, WorkingState, inputCls, relativeTime, type Tone } from "./ui";

const CONFIDENCE_TONE: Record<Confidence, Tone> = { on_track: "green", at_risk: "amber", blocked: "red" };
const CONFIDENCE_LABEL: Record<Confidence, string> = { on_track: "On Track", at_risk: "At Risk", blocked: "Blocked" };

function formatDay(date: string) {
  return new Date(date + "T00:00:00").toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

/* ------------------------------------------------- Import a call summary */

interface Proposal {
  memberId: string | null;
  nameInSummary: string;
  match: "exact" | "likely" | "unsure";
  present: boolean;
  yesterday: string;
  today: string;
  blockers: string;
  confidence: Confidence;
  evidence: string;
  include: boolean;
}

export function CallSummaryImport({ date, team, onClose, onSaved }: { date: string; team: TeamMember[]; onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState("");
  const [source, setSource] = useState("Wispr Flow");
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [alreadyHas, setAlreadyHas] = useState<string[]>([]);
  const [notMentioned, setNotMentioned] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  async function importFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 400_000) return setError("That file is too large. Paste the summary text instead.");
    setText(await file.text());
    setProposals(null);
  }

  async function read() {
    setReading(true);
    setError(null);
    try {
      const res = await fetch("/api/standup/call-summary", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date, text }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      const has: string[] = json.alreadyHasUpdate ?? [];
      setAlreadyHas(has);
      setNotMentioned(json.notMentioned ?? []);
      // Unsure matches and people who already have a saved update start unticked.
      setProposals((json.updates ?? []).map((u: any) => ({ ...u, include: !!u.memberId && u.match !== "unsure" && !has.includes(u.memberId) })));
    } catch (err: any) {
      setError(err.message ?? "Something went wrong");
    } finally {
      setReading(false);
    }
  }

  function patch(i: number, p: Partial<Proposal>) {
    setProposals((list) => list && list.map((x, j) => (j === i ? { ...x, ...p } : x)));
  }

  const chosen = proposals?.filter((p) => p.include && p.memberId) ?? [];
  const duplicate = new Set(chosen.map((p) => p.memberId)).size !== chosen.length;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/standup/call-summary", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date, text, source, updates: chosen }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      logActivity("health", `Saved ${json.saved} standup update${json.saved === 1 ? "" : "s"} from a ${source} call summary for ${date}`);
      onSaved();
    } catch (err: any) {
      setError(err.message ?? "Something went wrong");
    } finally {
      setSaving(false);
    }
  }

  return (
    <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="mb-6 rounded-lg border border-border bg-panel p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-medium">Add updates from the standup call</div>
          <p className="mt-0.5 text-[13px] text-muted">
            Paste the call summary (for example from Wispr Flow) or upload it as a text file. PM Agent splits it into each person's update for {formatDay(date)}. You review it before anything is saved.
          </p>
        </div>
        <button onClick={onClose} className="btn text-muted hover:text-fg" aria-label="Close">
          <X size={16} />
        </button>
      </div>

      {!proposals && (
        <>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={8}
            className={`${inputCls} resize-y font-[inherit]`}
            placeholder={"e.g. Aanuj finished the leave-balance API yesterday, picking up ONEHR-412 today, no blockers. Lahari is blocked on staging access…"}
          />
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <Field label="Source" className="w-40">
              <input value={source} onChange={(e) => setSource(e.target.value)} className={inputCls} />
            </Field>
            <input ref={fileRef} type="file" accept=".txt,.md,.text" className="hidden" onChange={importFile} />
            <Button icon={Upload} onClick={() => fileRef.current?.click()}>
              Upload file
            </Button>
            <span className="flex-1" />
            <span className="text-xs text-subtle">{text.length ? `${text.length.toLocaleString()} characters` : ""}</span>
            <Button variant="primary" icon={Sparkles} loading={reading} disabled={!text.trim()} onClick={read}>
              Read summary
            </Button>
          </div>
          {reading && (
            <div className="mt-4">
              <WorkingState steps={["Reading the call summary…", "Matching names to your team…", "Drafting each update…"]} />
            </div>
          )}
        </>
      )}

      {error && (
        <div className="mt-4">
          <ErrorState message={error} />
        </div>
      )}

      {proposals && (
        <div>
          {proposals.length === 0 ? (
            <EmptyState compact icon={FileText} title="No standup updates found in this summary." description="Check the text mentions team members by name, then try again." />
          ) : (
            <div className="space-y-3">
              {proposals.map((p, i) => {
                const replaces = !!p.memberId && alreadyHas.includes(p.memberId);
                return (
                  <div key={i} className={`rounded-md border p-3 ${p.include ? "border-accent/40" : "border-border opacity-80"}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="checkbox"
                        checked={p.include}
                        disabled={!p.memberId}
                        onChange={(e) => patch(i, { include: e.target.checked })}
                        aria-label={`Save update for ${p.nameInSummary}`}
                        className="h-4 w-4"
                      />
                      <select
                        value={p.memberId ?? ""}
                        onChange={(e) => patch(i, { memberId: e.target.value || null, match: e.target.value ? "exact" : "unsure", include: !!e.target.value })}
                        className="rounded-md border border-border bg-panel px-2 py-1 text-sm"
                        aria-label="Team member"
                      >
                        <option value="">Choose who this is…</option>
                        {team.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                      <span className="text-xs text-muted">said as “{p.nameInSummary}”</span>
                      {p.match === "unsure" && (
                        <Badge tone="amber">
                          <AlertTriangle size={11} /> Not sure who this is
                        </Badge>
                      )}
                      {p.match === "likely" && <Badge tone="blue">Likely match</Badge>}
                      {replaces && <Badge tone="amber">Replaces saved update</Badge>}
                      <span className="flex-1" />
                      <button
                        onClick={() => patch(i, { present: !p.present })}
                        className={`btn rounded-md border px-2 py-0.5 text-[11px] font-medium ${p.present ? "border-border text-muted" : "border-amber-500/30 bg-amber-500/10 text-amber-400"}`}
                      >
                        {p.present ? "Present" : "Absent"}
                      </button>
                      <select
                        value={p.confidence}
                        onChange={(e) => patch(i, { confidence: e.target.value as Confidence })}
                        className="rounded-md border border-border bg-panel px-1.5 py-1 text-xs"
                        aria-label="Confidence"
                      >
                        {(["on_track", "at_risk", "blocked"] as Confidence[]).map((c) => (
                          <option key={c} value={c}>
                            {CONFIDENCE_LABEL[c]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="mt-3 grid gap-2 sm:grid-cols-3">
                      {(["yesterday", "today", "blockers"] as const).map((f) => (
                        <Field key={f} label={f[0].toUpperCase() + f.slice(1)}>
                          <textarea value={p[f]} onChange={(e) => patch(i, { [f]: e.target.value })} rows={3} className={`${inputCls} resize-none`} />
                        </Field>
                      ))}
                    </div>
                    {p.evidence && <p className="mt-2 text-xs italic text-subtle">From the summary: “{p.evidence}”</p>}
                  </div>
                );
              })}
            </div>
          )}

          {notMentioned.length > 0 && proposals.length > 0 && (
            <p className="mt-3 text-xs text-muted">Not mentioned in this summary: {notMentioned.join(", ")}. Their updates stay as they are.</p>
          )}
          {duplicate && <p className="mt-3 text-xs text-red-400">Two entries are set to the same person. Untick or reassign one.</p>}

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4">
            <HumanApprovalNote>Only the ticked updates are saved, and the summary is kept in this day's history.</HumanApprovalNote>
            <span className="flex-1" />
            <Button variant="ghost" onClick={() => setProposals(null)}>
              Back to text
            </Button>
            <Button variant="primary" loading={saving} disabled={!chosen.length || duplicate} onClick={save}>
              Save {chosen.length || ""} update{chosen.length === 1 ? "" : "s"}
            </Button>
          </div>
        </div>
      )}
    </motion.div>
  );
}

/* ----------------------------------------- The day's stored call summaries */

export function DayNotes({ notes, team, onReload }: { notes: StandupNote[]; team: TeamMember[]; onReload: () => void }) {
  if (!notes.length) return null;
  async function remove(id: string) {
    if (!confirm("Delete this call summary? Updates already saved from it are kept.")) return;
    await fetch(`/api/standup/call-summary?id=${id}`, { method: "DELETE" });
    onReload();
  }
  return (
    <div className="mb-4 space-y-2">
      {notes.map((n) => (
        <NoteItem key={n.id} note={n} team={team} onDelete={() => remove(n.id)} />
      ))}
    </div>
  );
}

function NoteItem({ note, team, onDelete }: { note: StandupNote; team: TeamMember[]; onDelete?: () => void }) {
  const names = note.appliedMemberIds.map((id) => team.find((m) => m.id === id)?.name ?? "Former member");
  return (
    <details className="group rounded-md border border-border bg-panel">
      <summary className="flex cursor-pointer select-none items-center gap-2 px-3 py-2 text-sm">
        <FileText size={14} className="shrink-0 text-muted" />
        <span className="font-medium">Call summary</span>
        <Badge>{note.source}</Badge>
        <span className="min-w-0 flex-1 truncate text-xs text-muted">{names.length ? `Updated ${names.join(", ")}` : "No updates saved from it"}</span>
        <span className="text-xs text-subtle">{relativeTime(note.createdAt)}</span>
        {onDelete && (
          <button
            onClick={(e) => {
              e.preventDefault();
              onDelete();
            }}
            className="btn text-muted hover:text-red-400"
            aria-label="Delete call summary"
          >
            <Trash2 size={13} />
          </button>
        )}
      </summary>
      <p className="whitespace-pre-wrap border-t border-border px-3 py-3 text-[13px] leading-relaxed text-muted">{note.text}</p>
    </details>
  );
}

/* --------------------------------------------------------------- History */

interface HistoryDay {
  date: string;
  updates: StandupUpdate[];
  notes: StandupNote[];
}

export function StandupHistory({ jiraBaseUrl, onOpenDate }: { jiraBaseUrl: string | null; onOpenDate: (date: string) => void }) {
  const [memberId, setMemberId] = useState("");
  const [data, setData] = useState<{ team: TeamMember[]; days: HistoryDay[]; totalDays: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState(30);

  useEffect(() => {
    setError(null);
    fetch(`/api/standup/history?days=${days}${memberId ? `&memberId=${memberId}` : ""}`)
      .then(async (r) => {
        const json = await r.json();
        if (!r.ok) throw new Error(json.error);
        setData(json);
      })
      .catch((err) => setError(err.message ?? "Something went wrong"));
  }, [memberId, days]);

  const name = (id: string) => data?.team.find((m) => m.id === id)?.name ?? "Former member";

  return (
    <Section
      title="Standup history"
      description="Every day's updates and call summaries, newest first."
      action={
        <select value={memberId} onChange={(e) => setMemberId(e.target.value)} className="rounded-md border border-border bg-panel px-2 py-1.5 text-sm" aria-label="Filter by person">
          <option value="">Everyone</option>
          {data?.team.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      }
    >
      {error && <ErrorState message={error} />}
      {!data && !error && <Skeleton className="h-48 w-full" />}
      {data && data.days.length === 0 && <EmptyState compact icon={History} title="No standup history yet." description="Saved updates and call summaries show up here, day by day." />}
      {data && data.days.length > 0 && (
        <div className="space-y-8">
          {data.days.map((d) => (
            <div key={d.date}>
              <div className="mb-3 flex items-center gap-2">
                <CalendarDays size={14} className="text-muted" />
                <span className="text-sm font-medium">{formatDay(d.date)}</span>
                <span className="text-xs text-subtle">
                  {d.updates.length} update{d.updates.length === 1 ? "" : "s"}
                  {d.notes.length ? ` · ${d.notes.length} call summar${d.notes.length === 1 ? "y" : "ies"}` : ""}
                </span>
                <span className="flex-1" />
                <Button size="sm" variant="ghost" onClick={() => onOpenDate(d.date)}>
                  Open day
                </Button>
              </div>
              {d.notes.map((n) => (
                <div key={n.id} className="mb-2">
                  <NoteItem note={n} team={data.team} />
                </div>
              ))}
              <div className="divide-y divide-border rounded-lg border border-border">
                {d.updates.map((u) => (
                  <div key={u.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{name(u.memberId)}</span>
                      {u.present === false ? (
                        <Badge tone="amber">Absent</Badge>
                      ) : (
                        <Badge tone={CONFIDENCE_TONE[u.confidence]} dot>
                          {CONFIDENCE_LABEL[u.confidence]}
                        </Badge>
                      )}
                      {u.source === "call_summary" && <Badge tone="violet">From call summary</Badge>}
                      <span className="flex-1" />
                      <span className="text-xs text-subtle">{relativeTime(u.updatedAt)}</span>
                    </div>
                    {(u.yesterday || u.today || u.blockers) && (
                      <div className="mt-2 grid gap-3 text-[13px] sm:grid-cols-3">
                        {(["yesterday", "today", "blockers"] as const).map((f) => (
                          <div key={f}>
                            <div className="text-[11px] font-medium uppercase tracking-wide text-subtle">{f}</div>
                            <p className={`mt-0.5 whitespace-pre-wrap ${f === "blockers" && u.blockers ? "text-amber-400" : ""}`}>
                              {u[f] ? linkifyTicketKeys(u[f], jiraBaseUrl) : <span className="text-muted">—</span>}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {d.updates.length === 0 && <div className="px-4 py-3 text-sm text-muted">No individual updates saved for this day.</div>}
              </div>
            </div>
          ))}
          {data.totalDays > data.days.length && (
            <div className="text-center">
              <Button onClick={() => setDays((n) => n + 30)}>Show older days</Button>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}
