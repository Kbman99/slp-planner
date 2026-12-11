export interface Env {
  DB: D1Database;
  /** Analytics Engine dataset; optional so the Worker still runs (D1 only) without it. */
  USAGE?: AnalyticsEngineDataset;
  USAGE_LIMIT: RateLimit;
  REPORT_LIMIT: RateLimit;
  /** Sign-in attempts on /admin/login, keyed by connecting IP. */
  LOGIN_LIMIT: RateLimit;
  /** Email Routing send_email binding; optional, notifications are skipped without it. */
  EMAIL?: SendEmail;
  /** Sender address on the Email Routing zone. */
  EMAIL_FROM: string;
  /** Secret: verified Email Routing destination that receives report notifications. */
  NOTIFY_EMAIL?: string;
  /** Days a new report is kept; "0" pauses all automatic report deletion (src/retention.ts). */
  REPORT_RETENTION_DAYS?: string;
  /** Public origin used for links in notification emails. */
  PUBLIC_URL: string;
  /** Secret: the /admin sign-in password. Without it nobody can sign in. */
  ADMIN_PASSWORD?: string;
}
