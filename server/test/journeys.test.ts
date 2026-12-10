import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeSessions, median, SESSION_START, type SessionEvent, type SessionRow } from "../src/journeys.ts";

function run(streams: Record<string, SessionEvent[]>, day = "2026-12-01", lastEndedDay = "2026-12-05") {
  const sessions: SessionRow[] = Object.entries(streams).map(([id, list]) => ({
    session_id: id, day, events: list.length, duration: list.length ? list[list.length - 1][1] : 0,
  }));
  return analyzeSessions(sessions, new Map(Object.entries(streams)), lastEndedDay);
}

const browse = (...pages: string[]): SessionEvent[] => pages.map((page, i) => [`page_view:${page}:sidebar`, i * 10]);

test("paths: first 4 pages, repeats collapsed, rare paths folded into other", () => {
  const stats = run({
    a: browse("dashboard", "dashboard", "caseload", "student", "calendar", "settings"),
    b: browse("dashboard", "caseload", "caseload", "student", "calendar"),
    c: browse("dashboard", "caseload", "student", "calendar"),
    d: browse("dashboard", "settings"),
    e: browse("dashboard", "settings"),
    f: [["app:open", 0]],
  });
  assert.equal(stats.pathSessions, 5);
  assert.deepEqual(stats.paths, [["dashboard → caseload → student → calendar", 3]]);
  assert.equal(stats.pathsOther, 2);
  assert.equal(stats.pathsOtherDistinct, 1);
});

test("task funnels count sessions, only steps after the first open, and time first open → first done", () => {
  const stats = run({
    a: [["task:add_goal:open", 10], ["task:add_goal:cancel", 15], ["task:add_goal:open", 20], ["task:add_goal:done", 70], ["task:add_goal:done", 90]],
    b: [["task:add_goal:done", 1], ["task:add_goal:open", 5], ["task:add_goal:cancel", 8]],
    c: [["task:import:open", 0], ["task:import:error_parse", 3]],
  });
  const goal = stats.tasks.get("add_goal");
  assert.deepEqual(goal, { opened: 2, done: 1, cancelled: 2, errored: 0, times: [60] });
  assert.equal(stats.tasks.get("import")?.errored, 1);
});

test("before giving up: the event right before each cancel and rage click", () => {
  const stats = run({
    a: [["task:add_goal:cancel", 0], ["page_view:caseload:start", 1], ["friction:rage_click:caseload", 2]],
    b: [["task:add_goal:open", 0], ["task:add_goal:cancel", 4]],
    c: [["task:add_goal:open", 0], ["task:add_goal:cancel", 9]],
  });
  assert.deepEqual([...stats.beforeGiveUp.get("task:add_goal:cancel")!], [[SESSION_START, 1], ["task:add_goal:open", 2]]);
  assert.deepEqual([...stats.beforeGiveUp.get("friction:rage_click:caseload")!], [["page_view:caseload:start", 1]]);
});

test("exit pages only count ended sessions; first session_logged time", () => {
  const streams: Record<string, SessionEvent[]> = {
    a: [...browse("dashboard", "calendar"), ["session_logged:new:single:1", 45], ["session_logged:new:single:1", 400]],
    b: [...browse("caseload"), ["app:open", 50]],
  };
  const ended = run(streams);
  assert.deepEqual([...ended.exitPages], [["calendar", 1], ["caseload", 1]]);
  assert.equal(ended.firstLoggedSessions, 1);
  assert.equal(ended.medianFirstLogged, 45);
  assert.deepEqual([...ended.firstLogged], [["30s-1m", 1]]);
  assert.equal(run(streams, "2026-12-06").endedSessions, 0);
});

test("median", () => {
  assert.equal(median([]), null);
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 10]), 3.5);
});

test("4-segment cancels count as the task's cancel step and group by task", () => {
  const stats = run({
    a: [["task:add_goal:open", 0], ["task:add_goal:cancel:partial", 5]],
    b: [["task:add_goal:open", 0], ["page_view:student:link", 2], ["task:add_goal:cancel:empty", 3]],
  });
  assert.equal(stats.tasks.get("add_goal")?.cancelled, 2);
  assert.deepEqual([...stats.beforeGiveUp.keys()], ["task:add_goal:cancel"]);
});

test("save_next counts as task completion without double counting and keeps cancel/delete distinct", () => {
  const stats = run({
    saveNextOnly: [["task:log_session:open", 10], ["task:log_session:save_next", 40]],
    saveNextThenDone: [["task:log_session:open", 5], ["task:log_session:save_next", 25], ["task:log_session:done", 60]],
    doneThenSaveNext: [["task:log_session:open", 10], ["task:log_session:done", 30], ["task:log_session:save_next", 50]],
    beforeOpenThenDelete: [["task:log_session:save_next", 2], ["task:log_session:open", 10], ["task:log_session:delete", 20]],
    cancelled: [["task:log_session:open", 0], ["task:log_session:cancel:partial", 15]],
  });
  assert.deepEqual(stats.tasks.get("log_session"), {
    opened: 5,
    done: 3,
    cancelled: 1,
    errored: 0,
    times: [30, 20, 20],
  });
  assert.deepEqual([...stats.beforeGiveUp.get("task:log_session:cancel")!], [["task:log_session:open", 1]]);
});
