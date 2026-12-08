/** Transactional SMS over plain HTTPS — no SDK, mirrors mailer.ts.
 * Twilio's free trial covers sign-in codes during development.
 * With no key set outside production, the code is printed to the server console. */

export function normalizePhone(phone: unknown): string | null {
  if (typeof phone !== "string") return null;
  const p = phone.trim().replace(/[\s()-]/g, "");
  return /^\+[1-9]\d{7,14}$/.test(p) ? p : null;
}

export async function sendSms(to: string, body: string): Promise<void> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM_NUMBER;

  if (sid && token && from) {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ To: to, From: from, Body: body }),
    });
    if (!res.ok) {
      console.error("[sms] send failed", res.status, await res.text().catch(() => ""));
      throw new Error("We couldn't send the text. Try again in a minute.");
    }
    return;
  }

  if (process.env.NODE_ENV !== "production") {
    console.log(`\n[sms] No TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN/TWILIO_FROM_NUMBER set — text not sent.\n  To: ${to}\n  ${body}\n`);
    return;
  }
  throw new Error("SMS is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER.");
}

export function codeSms(code: string, purpose: "signin" | "stepup"): string {
  const intro = purpose === "signin" ? "Your PM Agent sign-in code is" : "Your PM Agent code is";
  return `${intro} ${code}. It expires in 10 minutes. Nobody from PM Agent will ever ask you for this code.`;
}
