"use client";

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Plug, Sparkles, ShieldCheck, Unplug, Lock, GitBranch, FileSpreadsheet, MessageSquare } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useNav } from "@/lib/nav";
import { Badge, Button, Field, PageHeader, Section, codeInputCls, inputCls } from "./ui";
import IntelligenceLayer from "./IntelligenceLayer";

interface Status {
  jira: { baseUrl: string; email: string; apiTokenMasked: string; configured: boolean };
  gemini: { model: string; apiKeyMasked: string; configured: boolean };
  github: { repo: string; tokenMasked: string; configured: boolean };
  slack?: { defaultChannel: string; botTokenMasked: string; appTokenMasked: string; configured: boolean };
}

type TestResult = { ok: boolean; detail: string } | null;

/** Connections hold Jira/AI/GitHub credentials, so they're admin-only and need a fresh
 * emailed code (valid 15 minutes, enforced server-side by /api/connector). */
export default function ConnectorPanel() {
  const [state, setState] = useState<"checking" | "locked" | "sent" | "forbidden" | "open">("checking");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/connector").then((r) => setState(r.ok ? "open" : r.status === 403 ? "forbidden" : "locked"));
  }, []);

  async function post(url: string, body: object) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      return true;
    } catch (err: any) {
      setError(err.message ?? "Something went wrong");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const sendCode = async () => (await post("/api/auth/otp/request", { purpose: "stepup" })) && setState("sent");
  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (await post("/api/auth/otp/verify", { purpose: "stepup", code })) setState("open");
  }

  if (state === "open") return <ConnectorPanelContent />;
  if (state === "checking") return <div className="min-h-[80dvh]" />;

  return (
    <div className="flex min-h-[80dvh] items-center justify-center p-4">
      <motion.form
        onSubmit={verify}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-sm rounded-xl border border-border bg-panel p-6"
      >
        <div className="mb-4 flex h-9 w-9 items-center justify-center rounded-lg border border-border text-muted">
          <Lock size={16} />
        </div>
        {state === "forbidden" ? (
          <>
            <h1 className="text-lg font-semibold tracking-tight">Admins only</h1>
            <p className="mt-1 text-sm text-muted">Connections hold your workspace's Jira, AI and GitHub credentials. Ask a workspace admin to change them.</p>
          </>
        ) : (
          <>
            <h1 className="text-lg font-semibold tracking-tight">Confirm it's you</h1>
            <p className="mb-5 mt-1 text-sm text-muted">
              {state === "sent"
                ? "We emailed you a 6-digit code. It expires in 10 minutes."
                : "Connections hold your Jira, AI and GitHub credentials, so we'll email you a one-time code first."}
            </p>
            {state === "sent" && (
              <input
                autoFocus
                aria-label="6-digit code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                placeholder="000000"
                className={`${inputCls} ${codeInputCls} mb-3`}
              />
            )}
            {error && (
              <div role="alert" className="mb-3 text-xs text-red-400">
                {error}
              </div>
            )}
            {state === "sent" ? (
              <Button type="submit" variant="primary" loading={busy} disabled={code.length !== 6} className="w-full">
                Unlock
              </Button>
            ) : (
              <Button type="button" variant="primary" loading={busy} onClick={sendCode} className="w-full">
                Email me a code
              </Button>
            )}
          </>
        )}
      </motion.form>
    </div>
  );
}

function ConnectorPanelContent() {
  const { navigate } = useNav();
  const [status, setStatus] = useState<Status | null>(null);

  const [jiraBaseUrl, setJiraBaseUrl] = useState("");
  const [jiraEmail, setJiraEmail] = useState("");
  const [jiraToken, setJiraToken] = useState("");
  const [geminiKey, setGeminiKey] = useState("");
  const [geminiModel, setGeminiModel] = useState("gemini-3.6-flash");
  const [githubRepo, setGithubRepo] = useState("");
  const [githubToken, setGithubToken] = useState("");
  const [slackBotToken, setSlackBotToken] = useState("");
  const [slackAppToken, setSlackAppToken] = useState("");
  const [slackChannel, setSlackChannel] = useState("");

  const [savingJira, setSavingJira] = useState(false);
  const [savingGemini, setSavingGemini] = useState(false);
  const [savingGithub, setSavingGithub] = useState(false);
  const [savingSlack, setSavingSlack] = useState(false);
  const [testingJira, setTestingJira] = useState(false);
  const [testingGemini, setTestingGemini] = useState(false);
  const [testingGithub, setTestingGithub] = useState(false);
  const [testingSlack, setTestingSlack] = useState(false);
  const [jiraTest, setJiraTest] = useState<TestResult>(null);
  const [geminiTest, setGeminiTest] = useState<TestResult>(null);
  const [githubTest, setGithubTest] = useState<TestResult>(null);
  const [slackTest, setSlackTest] = useState<TestResult>(null);

  async function load() {
    const res = await fetch("/api/connector");
    const data: Status = await res.json();
    setStatus(data);
    setJiraBaseUrl(data.jira.baseUrl);
    setJiraEmail(data.jira.email);
    setGeminiModel(data.gemini.model || "gemini-3.6-flash");
    setGithubRepo(data.github.repo);
    setSlackChannel(data.slack?.defaultChannel || "");
  }

  useEffect(() => {
    load();
  }, []);

  async function saveJira() {
    setSavingJira(true);
    setJiraTest(null);
    try {
      await fetch("/api/connector", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jira: { baseUrl: jiraBaseUrl, email: jiraEmail, apiToken: jiraToken || undefined },
        }),
      });
      setJiraToken("");
      await load();
    } finally {
      setSavingJira(false);
    }
  }

  async function saveGemini() {
    setSavingGemini(true);
    setGeminiTest(null);
    try {
      let modelToSave = geminiModel;
      if (geminiKey.startsWith("nvapi-") && (!modelToSave || modelToSave.startsWith("gemini"))) {
        modelToSave = "nvidia/nemotron-3.5-lightning-30b-a3b";
        setGeminiModel(modelToSave);
      }
      await fetch("/api/connector", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gemini: { apiKey: geminiKey || undefined, model: modelToSave },
        }),
      });
      setGeminiKey("");
      await load();
    } finally {
      setSavingGemini(false);
    }
  }

  async function saveGithub() {
    setSavingGithub(true);
    setGithubTest(null);
    try {
      await fetch("/api/connector", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          github: { repo: githubRepo, token: githubToken || undefined },
        }),
      });
      setGithubToken("");
      await load();
    } finally {
      setSavingGithub(false);
    }
  }

  async function saveSlack() {
    setSavingSlack(true);
    setSlackTest(null);
    try {
      await fetch("/api/connector", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slack: {
            botToken: slackBotToken || undefined,
            appToken: slackAppToken || undefined,
            defaultChannel: slackChannel || undefined,
          },
        }),
      });
      setSlackBotToken("");
      setSlackAppToken("");
      await load();
    } finally {
      setSavingSlack(false);
    }
  }

  async function disconnect(kind: "jira" | "gemini" | "github" | "slack") {
    await fetch("/api/connector", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind }),
    });
    if (kind === "jira") {
      setJiraBaseUrl("");
      setJiraEmail("");
      setJiraToken("");
      setJiraTest(null);
    } else if (kind === "gemini") {
      setGeminiKey("");
      setGeminiTest(null);
    } else if (kind === "github") {
      setGithubRepo("");
      setGithubToken("");
      setGithubTest(null);
    } else {
      setSlackBotToken("");
      setSlackAppToken("");
      setSlackChannel("");
      setSlackTest(null);
    }
    await load();
  }

  async function test(target: "jira" | "gemini" | "github" | "slack") {
    const setTesting =
      target === "jira"
        ? setTestingJira
        : target === "gemini"
        ? setTestingGemini
        : target === "github"
        ? setTestingGithub
        : setTestingSlack;
    const setResult =
      target === "jira"
        ? setJiraTest
        : target === "gemini"
        ? setGeminiTest
        : target === "github"
        ? setGithubTest
        : setSlackTest;
    setTesting(true);
    setResult(null);
    try {
      const res = await fetch("/api/connector/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
      });
      setResult(await res.json());
    } catch (err: any) {
      setResult({ ok: false, detail: err.message ?? "Test failed" });
    } finally {
      setTesting(false);
    }
  }


  return (
    <div className="page">
      <PageHeader
        eyebrow="Connections"
        title="Connect everything."
        description="PM Agent reads from these services on your behalf. Credentials stay with this app and are only ever sent to the service they belong to."
      />

      <div className="mb-12 rounded-xl border border-border bg-panel px-4 py-6 sm:px-8">
        <IntelligenceLayer
          live={{
            Jira: !!status?.jira.configured,
            GitHub: !!status?.github.configured,
            QA: true,
            Feedback: !!status?.gemini.configured,
            Analytics: false,
          }}
        />
      </div>

      <div className="divide-hairline border-y border-border">
        <Integration
          name="Jira"
          blurb="Issues, epics and sprints. The source for answers, health checks and duplicate detection — and the only place approved drafts are written."
          icon={Plug}
          configured={status?.jira.configured}
          detail={status?.jira.configured ? status.jira.baseUrl : undefined}
          onSave={saveJira}
          saving={savingJira}
          saveDisabled={!jiraBaseUrl || !jiraEmail}
          onTest={() => test("jira")}
          testing={testingJira}
          onDisconnect={() => disconnect("jira")}
          result={jiraTest}
          help="Create a token at Atlassian account → Security → API tokens."
        >
          <Field label="Site URL">
            <input value={jiraBaseUrl} onChange={(e) => setJiraBaseUrl(e.target.value)} placeholder="https://your-domain.atlassian.net" className={inputCls} />
          </Field>
          <Field label="Account email">
            <input value={jiraEmail} onChange={(e) => setJiraEmail(e.target.value)} placeholder="you@example.com" className={inputCls} />
          </Field>
          <Field label="API token" hint={status?.jira.apiTokenMasked ? `current: ${status.jira.apiTokenMasked}` : undefined} className="sm:col-span-2">
            <input
              type="password"
              value={jiraToken}
              onChange={(e) => setJiraToken(e.target.value)}
              placeholder={status?.jira.apiTokenMasked ? "Leave blank to keep current token" : "Paste your Jira API token"}
              className={inputCls}
            />
          </Field>
        </Integration>

        {(() => {
          const isNvidia = geminiKey.startsWith("nvapi-") || (status?.gemini.apiKeyMasked?.startsWith("nvap") ?? false);
          return (
            <Integration
              name={isNvidia ? "NVIDIA NIM" : "Gemini / NVIDIA NIM"}
              blurb="The reasoning engine behind answers, drafts and verdicts."
              icon={Sparkles}
              configured={status?.gemini.configured}
              detail={status?.gemini.configured ? status.gemini.model : undefined}
              onSave={saveGemini}
              saving={savingGemini}
              onTest={() => test("gemini")}
              testing={testingGemini}
              onDisconnect={() => disconnect("gemini")}
              result={geminiTest}
              help={isNvidia ? "Connected using NVIDIA NIM API key." : "Supports Google AI Studio (Gemini) or NVIDIA NIM (nvapi-...) keys."}
            >
              <Field label="API key" hint={status?.gemini.apiKeyMasked ? `current: ${status.gemini.apiKeyMasked}` : undefined}>
                <input
                  type="password"
                  value={geminiKey}
                  onChange={(e) => {
                    const val = e.target.value;
                    setGeminiKey(val);
                    if (val.startsWith("nvapi-") && (!geminiModel || geminiModel.startsWith("gemini"))) {
                      setGeminiModel("nvidia/nemotron-3.5-lightning-30b-a3b");
                    }
                  }}
                  placeholder={status?.gemini.apiKeyMasked ? "Leave blank to keep current key" : "Paste your Gemini or NVIDIA NIM key"}
                  className={inputCls}
                />
              </Field>
              <Field label="Model" hint={isNvidia ? "e.g. nvidia/nemotron-3.5-lightning-30b-a3b" : "e.g. gemini-3.6-flash or nvidia/nemotron-3.5-lightning-30b-a3b"}>
                <input
                  value={geminiModel}
                  onChange={(e) => setGeminiModel(e.target.value)}
                  placeholder={isNvidia ? "nvidia/nemotron-3.5-lightning-30b-a3b" : "gemini-3.6-flash"}
                  list="gemini-model-suggestions"
                  className={inputCls}
                />
                <datalist id="gemini-model-suggestions">
                  <option value="nvidia/nemotron-3.5-lightning-30b-a3b" />
                  <option value="minimaxai/minimax-m3.1-flash" />
                  <option value="gemini-3.6-flash" />
                  <option value="gemini-3.8-flash" />
                </datalist>
              </Field>
            </Integration>
          );
        })()}

        <Integration
          name="GitHub"
          blurb="Read-only commit and Pull Request activity for one repository."
          icon={GitBranch}
          configured={status?.github.configured}
          detail={status?.github.configured ? status.github.repo : undefined}
          onSave={saveGithub}
          saving={savingGithub}
          saveDisabled={!githubRepo}
          onTest={() => test("github")}
          testing={testingGithub}
          onDisconnect={() => disconnect("github")}
          result={githubTest}
          help="Create a fine-grained, read-only token at GitHub → Settings → Developer settings."
        >
          <Field label="Repository">
            <input value={githubRepo} onChange={(e) => setGithubRepo(e.target.value)} placeholder="owner/repo or a github.com link" className={inputCls} />
          </Field>
          <Field label="Personal access token" hint={status?.github.tokenMasked ? `current: ${status.github.tokenMasked}` : undefined}>
            <input
              type="password"
              value={githubToken}
              onChange={(e) => setGithubToken(e.target.value)}
              placeholder={status?.github.tokenMasked ? "Leave blank to keep current token" : "Paste a read-only fine-grained PAT"}
              className={inputCls}
            />
          </Field>
        </Integration>

        <Integration
          name="Slack"
          blurb="Interact with PM Agent directly from your Slack workspace (Socket Mode supported)."
          icon={MessageSquare}
          configured={status?.slack?.configured}
          detail={status?.slack?.configured ? (status.slack.defaultChannel || "Connected") : undefined}
          onSave={saveSlack}
          saving={savingSlack}
          onTest={() => test("slack")}
          testing={testingSlack}
          onDisconnect={() => disconnect("slack")}
          result={slackTest}
          help="Create a Slack App with Bot Token (xoxb-) and App-Level Token (xapp-)."
        >
          <Field label="Bot User OAuth Token" hint={status?.slack?.botTokenMasked ? `current: ${status.slack.botTokenMasked}` : undefined}>
            <input
              type="password"
              value={slackBotToken}
              onChange={(e) => setSlackBotToken(e.target.value)}
              placeholder={status?.slack?.botTokenMasked ? "Leave blank to keep current token" : "xoxb-..."}
              className={inputCls}
            />
          </Field>
          <Field label="App-Level Token (Socket Mode)" hint={status?.slack?.appTokenMasked ? `current: ${status.slack.appTokenMasked}` : undefined}>
            <input
              type="password"
              value={slackAppToken}
              onChange={(e) => setSlackAppToken(e.target.value)}
              placeholder={status?.slack?.appTokenMasked ? "Leave blank to keep current token" : "xapp-..."}
              className={inputCls}
            />
          </Field>
          <Field label="Default Channel" hint="e.g. #general or #pm-agent">
            <input
              value={slackChannel}
              onChange={(e) => setSlackChannel(e.target.value)}
              placeholder="#general"
              className={inputCls}
            />
          </Field>
        </Integration>

        <div className="flex flex-wrap items-center gap-4 py-6">
          <IntegrationTitle icon={FileSpreadsheet} name="QA spreadsheets" blurb="Excel workbooks with Regression, Testcase_Tracker and Automation_Scenarios sheets." />
          <Button onClick={() => navigate("health", { subtab: "qa" })}>Manage in Health → QA</Button>
        </div>
      </div>

      <Section title="Coming soon" description="Not available yet — listed so you know what's planned." className="!mt-14">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {["Confluence", "Analytics", "CRM", "Notion"].map((n) => (
            <div key={n} className="flex items-center justify-between rounded-lg border border-dashed border-border px-4 py-3 text-sm text-muted">
              {n}
              <Badge>Soon</Badge>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}

function IntegrationTitle({
  icon: Icon,
  name,
  blurb,
  configured,
  detail,
}: {
  icon: LucideIcon;
  name: string;
  blurb: string;
  configured?: boolean;
  detail?: string;
}) {
  return (
    <div className="flex min-w-0 flex-1 gap-4">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-panel">
        <Icon size={18} />
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{name}</span>
          {configured !== undefined && (
            <Badge tone={configured ? "green" : "neutral"} dot>
              {configured ? "Connected" : "Not connected"}
            </Badge>
          )}
        </div>
        <p className="mt-0.5 text-sm text-muted">{blurb}</p>
        {detail && <div className="mt-1 truncate text-xs text-subtle">{detail}</div>}
      </div>
    </div>
  );
}

function Integration({
  name,
  blurb,
  icon,
  configured,
  detail,
  children,
  onSave,
  saving,
  saveDisabled,
  onTest,
  testing,
  onDisconnect,
  result,
  help,
}: {
  name: string;
  blurb: string;
  icon: LucideIcon;
  configured?: boolean;
  detail?: string;
  children: React.ReactNode;
  onSave: () => void;
  saving: boolean;
  saveDisabled?: boolean;
  onTest: () => void;
  testing: boolean;
  onDisconnect: () => void;
  result: TestResult;
  help: string;
}) {
  const [open, setOpen] = useState(false);
  const expanded = open || configured === false;
  return (
    <div className="py-6">
      <div className="flex flex-wrap items-start gap-4">
        <IntegrationTitle icon={icon} name={name} blurb={blurb} configured={configured} detail={detail} />
        {configured && (
          <div className="flex gap-2">
            <Button icon={ShieldCheck} loading={testing} onClick={onTest}>
              Test connection
            </Button>
            <Button variant="ghost" onClick={() => setOpen((o) => !o)} aria-expanded={expanded}>
              {expanded ? "Close" : "Configure"}
            </Button>
          </div>
        )}
      </div>
      <AnimatePresence initial={false}>
        {result && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
            <div
              role="status"
              className={`mt-3 rounded-md border px-3 py-2 text-xs sm:ml-14 ${
                result.ok ? "border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-400" : "border-red-500/25 bg-red-500/[0.06] text-red-400"
              }`}
            >
              {result.ok ? "Healthy — " : "We couldn’t connect — "}
              {result.detail}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
            <div className="mt-5 sm:ml-14">
              <div className="grid gap-4 sm:grid-cols-2">{children}</div>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button variant="primary" loading={saving} disabled={saveDisabled} onClick={onSave}>
                  Save
                </Button>
                {configured && (
                  <Button variant="ghost" icon={Unplug} onClick={onDisconnect} className="hover:!text-red-400">
                    Disconnect
                  </Button>
                )}
                <span className="text-xs text-subtle">{help}</span>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
