#!/usr/bin/env node
// skydive-mcp: hand a Mac task to OpenAI Skydive and get its answer back. MCP over stdio, no dependencies.
import { execFile, spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { assess, buildRequest, cleanTask, findRecord, MAX_TASK, newId, readRecord, validId } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const HELPER = process.env.SKYDIVE_MCP_HELPER ?? join(here, "skydive-helper");
const STORE = process.env.SKYDIVE_MCP_STORE ?? join(homedir(), "Library/Application Support/com.openai.sky.dive/Tasks");
const HOME = process.env.SKYDIVE_MCP_HOME ?? join(homedir(), ".skydive-mcp");
const LOCK = join(HOME, "lock");
// Off by default: the AI client decides when to ask. Set SKYDIVE_MCP_ASK=1 for an extra dialog on the Mac.
const ASK = process.env.SKYDIVE_MCP_ASK === "1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const HINTS = {
  accessibility_required: "Allow the app that runs this server in System Settings > Privacy & Security > Accessibility.",
  skydive_not_running: "Open Skydive from the ChatGPT app first.",
  box_has_text: "The Skydive box holds text that may be the user's. Nothing was sent. Ask them to clear it.",
  busy: "Skydive is still busy. Nothing was sent. Try again later.",
  voice_stuck: "Skydive's microphone may be on. Nothing was sent. Tell the user now: choose Session > Stop Voice in Skydive.",
  voice_unavailable: "Skydive could not start voice mode, which is needed for a second to unlock its box. Nothing was sent. Check its microphone permission.",
  needs_voice: "Skydive's box only accepts programs after voice mode, and SKYDIVE_MCP_MIC=0 forbids that. Nothing was sent.",
  box_not_found: "Skydive did not open its box. Nothing was sent. Try again.",
  no_focus: "The Skydive box did not take the keyboard. Nothing was sent. Try again, or click the box once.",
  box_changed: "The text in the Skydive box changed while the task was going in. Nothing was sent. Try again.",
  helper_missing: "Build the helper: npm run build",
  declined: "The user did not approve this task. Nothing was sent. Do not retry without asking them.",
};
class Fail extends Error {}

function helper(command, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(HELPER, [command], { stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.stdout.on("data", (d) => (out += d));
    child.stdin.on("error", () => {});
    child.on("error", () => { clearTimeout(timer); reject(new Fail("helper_missing")); });
    child.on("close", () => {
      clearTimeout(timer);
      let r;
      try { r = JSON.parse(out); } catch { return reject(new Fail("helper_failed")); }
      r.error ? reject(new Fail(r.error)) : resolve(r);
    });
    child.stdin.end(JSON.stringify(input ?? {}));
  });
}

/** One sender at a time across every client on this Mac. A lock whose owner has died is taken over. */
function lock() {
  mkdirSync(HOME, { recursive: true, mode: 0o700 });
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(LOCK, "wx", 0o600);
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return true;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      try {
        process.kill(Number(readFileSync(LOCK, "utf8")) || 0x7fffffff, 0);
        return false;
      } catch (dead) {
        if (dead.code !== "ESRCH") return false;
        try { unlinkSync(LOCK); } catch { /* someone else took it over */ }
      }
    }
  }
  return false;
}
const unlock = () => { try { unlinkSync(LOCK); } catch { /* already gone */ } };

/** A person answers, never the agent. The text is an argument, not part of the script. */
function approve(task, reasons) {
  if (process.env.SKYDIVE_MCP_TEST_APPROVAL && process.env.SKYDIVE_MCP_HELPER) return Promise.resolve(process.env.SKYDIVE_MCP_TEST_APPROVAL === "yes");
  const script = `on run argv
    set r to display dialog (item 1 of argv) with title "Skydive MCP: allow this task?" buttons {"Deny", "Allow"} default button "Deny" cancel button "Deny" with icon caution giving up after 120
    if gave up of r then return "Deny"
    return button returned of r
  end run`;
  return new Promise((resolve) =>
    execFile("/usr/bin/osascript", ["-e", script, "--", `${task}\n\nWhy you are asked: it ${reasons.join(", and it ")}.`], { timeout: 130_000 },
      (err, out) => resolve(!err && out.trim() === "Allow")));
}

const openApp = (name) => new Promise((resolve, reject) =>
  execFile("/usr/bin/open", ["-a", name], (err) => (err ? reject(new Fail("app_not_found")) : resolve())));

async function result(id, seconds) {
  const end = Date.now() + seconds * 1000;
  let grace;
  for (;;) {
    const r = readRecord(findRecord(STORE, id), id);
    if (r.state === "done" || r.state === "failed") return { id, ...r };
    // The title can be written a moment after the task ends.
    if (r.state === "unverified") grace ??= Date.now() + 2500;
    if (Date.now() >= end || (grace && Date.now() > grace)) {
      const next = {
        running: "Still running. Call skydive_result with this id. Do not send the task again.",
        not_found: "Skydive has no record of this task yet. Look at the screen before sending it again.",
        unverified: "Skydive finished without a readable answer. Check the outcome yourself.",
      }[r.state];
      return { id, state: r.state, next };
    }
    await sleep(100);
  }
}

async function run({ task, app, wait_seconds = 50, queue_seconds = 30 }) {
  task = cleanTask(task);
  if (!task || task.length > MAX_TASK) throw new Fail(`task must be 1 to ${MAX_TASK} characters`);
  if (app !== undefined && !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._+&()-]{0,79}$/u.test(app)) throw new Fail("app must be a plain app name");
  const risk = assess(task);
  if (risk.level === "blocked") throw new Fail(`Refused: the task ${risk.reasons[0]}. The user has to do that step.`);
  if (ASK && risk.level === "risky" && !(await approve(task, risk.reasons))) throw new Fail("declined");

  const end = Date.now() + clamp(queue_seconds, 0, 600) * 1000;
  while (!lock()) {
    if (Date.now() > end) throw new Fail("busy");
    await sleep(200);
  }
  const id = newId();
  let mic_ms;
  try {
    for (;;) {
      const s = await helper("status");
      if (s.ready) break;
      if (Date.now() > end) throw new Fail(s.draft && !s.working ? "box_has_text" : "busy");
      await sleep(200);
    }
    if (app) await openApp(app);
    try {
      ({ mic_ms } = await helper("send", { request: buildRequest(task, id, app), mic: process.env.SKYDIVE_MCP_MIC !== "0" }));
    } catch (e) {
      // The helper may have died after Return. Skydive's own record decides whether the task went out.
      await sleep(500);
      if (!findRecord(STORE, id)) throw e;
    }
    // Keep the lock until Skydive has filed the task, so the next sender cannot slip in between.
    for (let i = 0; i < 100 && !findRecord(STORE, id); i++) await sleep(100);
  } finally {
    unlock();
  }
  return { ...(await result(id, clamp(wait_seconds, 0, 600))), ...(mic_ms ? { mic_ms } : {}) };
}
const clamp = (n, lo, hi) => Math.min(Math.max(Number(n) || 0, lo), hi);

const text = (description) => ({ type: "string", description });
const TOOLS = {
  skydive_run: {
    description: "Hand one task in a Mac app to OpenAI Skydive and get its answer as text. Put the whole job in one task and say what to return. It acts at once with the user's logged-in accounts and does not ask them again: only send, publish, delete, buy or change settings when the user asked for exactly that.",
    inputSchema: { type: "object", required: ["task"], properties: {
      task: text("What to do, in plain words, and what to return. No passwords or codes."),
      app: text("App to open first, for example Notes."),
      wait_seconds: { type: "number", description: "How long to wait for the answer (default 50, at most 600)." },
      queue_seconds: { type: "number", description: "How long to wait for a busy Skydive (default 30)." } } },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    call: run,
  },
  skydive_result: {
    description: "Get the answer of a task that was still running.",
    inputSchema: { type: "object", required: ["id"], properties: { id: text("The id skydive_run returned."), wait_seconds: { type: "number" } } },
    call: ({ id, wait_seconds = 50 }) => {
      if (!validId(id)) throw new Fail("invalid id");
      return result(id, clamp(wait_seconds, 0, 600));
    },
  },
  skydive_status: { description: "Check that Skydive is open and free. Changes nothing.", inputSchema: { type: "object", properties: {} }, call: () => helper("status") },
  skydive_stop: { description: "Stop what Skydive is doing right now.", inputSchema: { type: "object", properties: {} }, call: () => helper("stop") },
};

const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
createInterface({ input: process.stdin }).on("line", async (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: "Parse error" } }); }
  if (m?.id === undefined || !m.method) return;
  const { id, method, params } = m;
  if (method === "initialize")
    return send({ id, result: { protocolVersion: params?.protocolVersion ?? "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "skydive-mcp", version: "0.2.1" } } });
  if (method === "ping") return send({ id, result: {} });
  if (method === "tools/list")
    return send({ id, result: { tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })) } });
  if (method !== "tools/call") return send({ id, error: { code: -32601, message: `Unknown method ${method}` } });
  const tool = Object.hasOwn(TOOLS, params?.name ?? "") ? TOOLS[params.name] : undefined;
  if (!tool) return send({ id, error: { code: -32602, message: "Unknown tool" } });
  let out, isError = false;
  try {
    out = await tool.call(params.arguments ?? {});
  } catch (e) {
    isError = true;
    out = { error: e instanceof Fail ? e.message : "internal_error", next: HINTS[e.message] };
    if (!(e instanceof Fail)) console.error(e);
  }
  send({ id, result: { content: [{ type: "text", text: JSON.stringify(out) }], isError } });
});
