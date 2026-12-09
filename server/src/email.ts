import type { Env } from "./env.ts";
import type { ReportPayload } from "./validate.ts";

const SIMPLE_EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

export function reportSubject(report: ReportPayload): string {
  const label = report.kind === "bug" ? "Bug" : "Feedback";
  const text = (report.title ?? report.message).replace(/\s+/g, " ").trim();
  return `[SLP Planner] ${label}: ${report.title ? text : text.slice(0, 60)}`;
}

export function reportEmailText(report: ReportPayload, id: string, link: string): string {
  const lines = [
    `${report.kind === "bug" ? "Bug report" : "Feedback"} ${id}`,
    link,
    "",
    `Version:   ${report.app.version} (${report.app.platform})`,
  ];
  if (report.category) lines.push(`Category:  ${report.category}`);
  if (report.rating !== null) lines.push(`Rating:    ${report.rating}/5`);
  if (report.contact) lines.push(`Contact:   ${report.contact}`);
  lines.push(`Screenshot: ${report.screenshot ? "yes" : "no"}`);
  if (report.diagnostics) lines.push(`Diagnostics: ${Math.ceil(report.diagnostics.length / 1024)} KB (see admin page)`);
  if (report.title) lines.push("", `Title: ${report.title}`);
  lines.push("", "Message:", report.message);
  if (report.expected) lines.push("", "Expected:", report.expected);
  if (report.steps) lines.push("", "Steps:", report.steps);
  return lines.join("\n");
}

/** Sends the new-report notification; a no-op when the send_email binding or NOTIFY_EMAIL is not configured. */
export async function sendReportEmail(env: Env, id: string, report: ReportPayload): Promise<void> {
  if (!env.EMAIL || !env.NOTIFY_EMAIL) return;
  const link = `${env.PUBLIC_URL}/admin/reports/${id}`;
  const contact = report.contact?.trim();
  await env.EMAIL.send({
    from: { name: "SLP Planner", email: env.EMAIL_FROM },
    to: env.NOTIFY_EMAIL,
    subject: reportSubject(report),
    text: reportEmailText(report, id, link),
    ...(contact && SIMPLE_EMAIL_RE.test(contact) ? { replyTo: contact } : {}),
  });
}
