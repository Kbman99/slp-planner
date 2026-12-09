import {
  buildPeriods, formatTarget, formatValue, needsAttention, SESSION_PERIODS_SQL, USAGE_PERIODS_SQL,
  type Finding, type SessionCountRow, type UsageRow,
} from "./attention.ts";
import type { Env } from "./env.ts";
import { addDays, type ReportPayload } from "./validate.ts";

/** The digest compares the last this-many UTC days with the same number of days before. */
const DIGEST_DAYS = 7;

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
  if (report.page) lines.push(`Page:      ${report.page}`);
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

export function digestText(flags: readonly Finding[], link: string): string {
  const lines = [
    `${flags.length} usage metric${flags.length === 1 ? " needs" : "s need"} attention (last ${DIGEST_DAYS} days vs the ${DIGEST_DAYS} days before):`,
    link,
    "",
  ];
  for (const f of flags) {
    const target = f.target === null && f.rule.worsenBy === undefined ? "" : `; target ${formatTarget(f.rule, f.target)}`;
    const prev = f.prev && f.prev.value !== null ? `, previous ${formatValue(f.rule, f.prev.value)}` : "";
    lines.push(`- ${f.rule.title}, ${f.item.label}: ${formatValue(f.rule, f.item.measure.value)} (n=${f.item.measure.n}${target}${prev}). ${f.reasons.join("; ")}.`);
    if (f.item.detail) lines.push(`  ${f.item.detail}`);
  }
  return lines.join("\n");
}

/**
 * Emails the "Needs attention" flags for the last 7 days. Returns how many were flagged (0: nothing
 * flagged, nothing sent), or null when the send_email binding or NOTIFY_EMAIL is not configured.
 */
export async function sendDigest(env: Env, today: string): Promise<number | null> {
  if (!env.EMAIL || !env.NOTIFY_EMAIL) return null;
  const since = addDays(today, -(DIGEST_DAYS - 1));
  const [usage, sessions] = await env.DB.batch([
    env.DB.prepare(USAGE_PERIODS_SQL).bind(addDays(since, -DIGEST_DAYS), since),
    env.DB.prepare(SESSION_PERIODS_SQL).bind(addDays(since, -DIGEST_DAYS), since),
  ]);
  const periods = buildPeriods(usage.results as unknown as UsageRow[], sessions.results as unknown as SessionCountRow[]);
  const flags = needsAttention(periods).filter((f) => f.status === "flag");
  if (!flags.length) return 0;
  await env.EMAIL.send({
    from: { name: "SLP Planner", email: env.EMAIL_FROM },
    to: env.NOTIFY_EMAIL,
    subject: `[SLP Planner] ${flags.length} usage metric${flags.length === 1 ? " needs" : "s need"} attention`,
    text: digestText(flags, `${env.PUBLIC_URL}/admin?range=${DIGEST_DAYS}`),
  });
  return flags.length;
}
