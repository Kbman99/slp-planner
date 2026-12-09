export interface Env {
  DB: D1Database;
  /** Analytics Engine dataset; optional so the Worker still runs (D1 only) without it. */
  USAGE?: AnalyticsEngineDataset;
  USAGE_LIMIT: RateLimit;
  REPORT_LIMIT: RateLimit;
  /** Email Routing send_email binding; optional, notifications are skipped without it. */
  EMAIL?: SendEmail;
  /** Sender address on the Email Routing zone. */
  EMAIL_FROM: string;
  /** Secret: verified Email Routing destination that receives report notifications. */
  NOTIFY_EMAIL?: string;
  /** Public origin used for links in notification emails. */
  PUBLIC_URL: string;
  /** Secret: password for the "admin" user on /admin. */
  ADMIN_PASSWORD?: string;
}
