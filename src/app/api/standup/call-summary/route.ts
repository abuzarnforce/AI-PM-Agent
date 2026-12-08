import { NextRequest, NextResponse } from "next/server";
import { generateJson } from "@/lib/gemini";
import { isGeminiConfigured } from "@/lib/config";
import { addNote, deleteNote, listTeam, listUpdates, upsertUpdate, type Confidence } from "@/lib/standup";

const MAX_CHARS = 40_000;
const CONFIDENCES: Confidence[] = ["on_track", "at_risk", "blocked"];
const isDate = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);

export interface ExtractedUpdate {
  memberId: string | null;
  nameInSummary: string;
  match: "exact" | "likely" | "unsure";
  present: boolean;
  yesterday: string;
  today: string;
  blockers: string;
  confidence: Confidence;
  evidence: string;
}

/** Step 1 — preview only. Reads a call summary (e.g. from Wispr Flow) and proposes
 * one standup update per team member it mentions. Nothing is saved. */
export async function POST(req: NextRequest) {
  if (!(await isGeminiConfigured())) {
    return NextResponse.json({ error: "AI engine is not configured." }, { status: 400 });
  }
  const { date, text } = await req.json();
  if (!isDate(date)) return NextResponse.json({ error: "A date (YYYY-MM-DD) is required." }, { status: 400 });
  if (typeof text !== "string" || !text.trim()) return NextResponse.json({ error: "Paste or upload the call summary first." }, { status: 400 });
  if (text.length > MAX_CHARS) return NextResponse.json({ error: `The summary is too long (max ${MAX_CHARS.toLocaleString()} characters).` }, { status: 400 });

  const team = await listTeam();
  if (!team.length) return NextResponse.json({ error: "Add your team members first, so the summary can be matched to people." }, { status: 400 });

  const roster = team.map((m) => `- id: ${m.id} | name: ${m.name}${m.jiraDisplayName ? ` | Jira name: ${m.jiraDisplayName}` : ""}${m.role ? ` | role: ${m.role}` : ""}`).join("\n");

  const prompt = `You are turning a daily standup call summary into structured standup updates for a Product Manager.

Standup date: ${date}

Team roster:
${roster}

Call summary (dictated or transcribed — may be informal, out of order, or use nicknames):
"""
${text}
"""

For EACH person in the summary who gave or received a standup update, return one entry.
Rules:
- Use ONLY what the summary says. Never invent work, tickets or blockers. Leave a field "" if the summary doesn't cover it.
- Match the person to the roster. "exact" = same name; "likely" = clear nickname/first name with only one roster candidate; "unsure" = could be more than one roster member or no clear match. For "unsure", set memberId to null.
- "present" is false only if the summary says the person was absent / on leave / didn't join.
- "confidence": "blocked" if they are blocked, "at_risk" if work may slip or they voiced concern, else "on_track".
- Keep ticket keys (e.g. ONEHR-123) exactly as written.
- "evidence": a short quote (under 20 words) from the summary that supports the entry.

Return JSON:
{
  "updates": [
    { "memberId": string | null, "nameInSummary": string, "match": "exact" | "likely" | "unsure", "present": boolean,
      "yesterday": string, "today": string, "blockers": string, "confidence": "on_track" | "at_risk" | "blocked", "evidence": string }
  ]
}`;

  try {
    const result = await generateJson<{ updates?: any[] }>(prompt);
    const ids = new Set(team.map((m) => m.id));
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const seen = new Set<string>();
    const updates: ExtractedUpdate[] = (Array.isArray(result?.updates) ? result.updates : []).map((u: any) => {
      let memberId = typeof u.memberId === "string" && ids.has(u.memberId) ? u.memberId : null;
      let match: ExtractedUpdate["match"] = ["exact", "likely", "unsure"].includes(u.match) ? u.match : "unsure";
      // Two entries claiming the same person: keep the first, flag the rest for the PM.
      if (memberId && seen.has(memberId)) {
        memberId = null;
        match = "unsure";
      }
      if (memberId) seen.add(memberId);
      if (!memberId) match = "unsure";
      return {
        memberId,
        nameInSummary: str(u.nameInSummary) || "Unknown",
        match,
        present: u.present !== false,
        yesterday: str(u.yesterday),
        today: str(u.today),
        blockers: str(u.blockers),
        confidence: CONFIDENCES.includes(u.confidence) ? u.confidence : "on_track",
        evidence: str(u.evidence),
      };
    });

    const existing = await listUpdates(date);
    const alreadyHasUpdate = existing.filter((u) => u.yesterday || u.today || u.blockers).map((u) => u.memberId);
    const mentioned = new Set(updates.map((u) => u.memberId).filter(Boolean));
    const notMentioned = team.filter((m) => !mentioned.has(m.id)).map((m) => m.name);

    return NextResponse.json({ updates, alreadyHasUpdate, notMentioned });
  } catch (err: any) {
    return NextResponse.json({ error: err.message ?? "Unknown error" }, { status: 500 });
  }
}

/** Step 2 — after the PM reviews the preview: keeps the call summary in history and
 * saves the updates the PM ticked. Only touches the members listed. */
export async function PUT(req: NextRequest) {
  const { date, text, source, updates } = await req.json();
  if (!isDate(date)) return NextResponse.json({ error: "A date (YYYY-MM-DD) is required." }, { status: 400 });
  if (typeof text !== "string" || !text.trim() || text.length > MAX_CHARS) {
    return NextResponse.json({ error: "The call summary is missing or too long." }, { status: 400 });
  }
  const team = await listTeam();
  const ids = new Set(team.map((m) => m.id));
  const chosen: any[] = (Array.isArray(updates) ? updates : []).filter((u) => typeof u?.memberId === "string" && ids.has(u.memberId));
  const memberIds = [...new Set(chosen.map((u) => u.memberId as string))];
  if (memberIds.length !== chosen.length) return NextResponse.json({ error: "Each person can only be saved once." }, { status: 400 });

  const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 4000) : "");
  const existing = await listUpdates(date);

  const note = await addNote({ date, source: str(source) || "Call summary", text: text.trim(), appliedMemberIds: memberIds });
  try {
    for (const u of chosen) {
      const prev = existing.find((e) => e.memberId === u.memberId);
      await upsertUpdate({
        date,
        memberId: u.memberId,
        yesterday: str(u.yesterday),
        today: str(u.today),
        blockers: str(u.blockers),
        confidence: CONFIDENCES.includes(u.confidence) ? u.confidence : "on_track",
        notes: prev?.notes ?? "",
        relatedIssueKeys: [...new Set([...(prev?.relatedIssueKeys ?? []), ...`${u.yesterday} ${u.today} ${u.blockers}`.match(/\b[A-Z][A-Z0-9]+-\d+\b/g) ?? []])],
        present: u.present !== false,
        source: "call_summary",
      });
    }
  } catch (err: any) {
    return NextResponse.json({ error: err.message ?? "Saving failed part-way. Check the day's updates.", note }, { status: 500 });
  }
  return NextResponse.json({ note, saved: memberIds.length });
}

/** Removes a stored call summary. Updates already saved from it stay. */
export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });
  await deleteNote(id);
  return NextResponse.json({ ok: true });
}
