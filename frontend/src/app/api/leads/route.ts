import { NextRequest, NextResponse } from "next/server";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const fullName = String(body.fullName ?? "").trim();
    const workEmail = String(body.workEmail ?? "").trim().toLowerCase();
    const company = String(body.company ?? "").trim();
    const monthlyEvents = String(body.monthlyEvents ?? "10M - 100M").trim();
    const useCase = String(body.useCase ?? "Composable CDP").trim();

    if (!fullName || !workEmail || !workEmail.includes("@") || !company) {
      return NextResponse.json(
        { detail: "Full name, valid work email, and company name are required." },
        { status: 422 }
      );
    }

    const record = {
      id: `lead_${Date.now()}`,
      fullName,
      workEmail,
      company,
      monthlyEvents,
      useCase,
      submittedAt: new Date().toISOString(),
    };

    try {
      const logDir = path.resolve(process.cwd(), "..", "data");
      await mkdir(logDir, { recursive: true });
      await appendFile(path.join(logDir, "demo_leads.jsonl"), `${JSON.stringify(record)}\n`, "utf-8");
    } catch {
      // Non-fatal if container filesystem is read-only
    }

    const resendKey = process.env.RESEND_API_KEY;
    const notifyEmail = process.env.LEADS_NOTIFY_EMAIL;
    if (resendKey && notifyEmail) {
      try {
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${resendKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: process.env.RESEND_FROM_EMAIL ?? "PulseStack CDP <leads@pulsestack.dev>",
            to: [notifyEmail],
            subject: `[PulseStack Lead] ${company} (${monthlyEvents})`,
            text: `New demo request from ${fullName} <${workEmail}> at ${company}.\nVolume: ${monthlyEvents}\nUse case: ${useCase}\nSubmitted: ${record.submittedAt}`,
          }),
        });
      } catch {
        // Non-fatal email notification error
      }
    }

    return NextResponse.json(
      {
        status: "received",
        leadId: record.id,
        message: "Architecture team notified. We will reach out within 2 business hours.",
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json({ detail: "Invalid request payload." }, { status: 400 });
  }
}
