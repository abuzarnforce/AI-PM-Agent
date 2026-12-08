import { NextRequest, NextResponse } from "next/server";
import { listNotes, listTeam, listUpdates } from "@/lib/standup";

/** Every past standup day, newest first: each person's update plus any call
 * summaries kept for that day. Optional ?memberId= narrows to one person. */
export async function GET(req: NextRequest) {
  const memberId = req.nextUrl.searchParams.get("memberId") || null;
  const limit = Math.min(Math.max(Number(req.nextUrl.searchParams.get("days")) || 60, 1), 365);

  const [team, updates, notes] = await Promise.all([listTeam(), listUpdates(), listNotes()]);

  const hasContent = (u: { yesterday: string; today: string; blockers: string; present: boolean }) =>
    !!(u.yesterday || u.today || u.blockers) || u.present === false;
  const relevant = updates.filter((u) => hasContent(u) && (!memberId || u.memberId === memberId));
  const relevantNotes = memberId ? notes.filter((n) => n.appliedMemberIds.includes(memberId)) : notes;

  const dates = [...new Set([...relevant.map((u) => u.date), ...relevantNotes.map((n) => n.date)])].sort().reverse();
  const days = dates.slice(0, limit).map((date) => ({
    date,
    updates: relevant
      .filter((u) => u.date === date)
      .sort((a, b) => {
        const ai = team.findIndex((m) => m.id === a.memberId);
        const bi = team.findIndex((m) => m.id === b.memberId);
        return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
      }),
    notes: relevantNotes.filter((n) => n.date === date),
  }));

  return NextResponse.json({ team, days, totalDays: dates.length });
}
