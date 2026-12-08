import { NextRequest, NextResponse } from "next/server";
import { getProjectAccess } from "@/lib/jira";
import { isJiraConfigured } from "@/lib/config";

/** Read-only: who can see a Jira project, and through which grant. */
export async function GET(req: NextRequest) {
  if (!(await isJiraConfigured())) {
    return NextResponse.json({ error: "Jira is not configured." }, { status: 400 });
  }
  const projectKey = req.nextUrl.searchParams.get("projectKey")?.trim().toUpperCase();
  if (!projectKey || !/^[A-Z][A-Z0-9_]{0,19}$/.test(projectKey)) {
    return NextResponse.json({ error: "Provide a valid project key, e.g. ONEHR." }, { status: 400 });
  }
  try {
    return NextResponse.json(await getProjectAccess(projectKey));
  } catch (err: any) {
    const msg: string = err.message ?? "Unknown error";
    if (/Jira API error 404/.test(msg)) {
      return NextResponse.json({ error: `No project ${projectKey} that this Jira connection can see.` }, { status: 404 });
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
