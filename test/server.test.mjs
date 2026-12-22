// The real server against a fake helper and a made-up task store. Never touches Skydive.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

function setup(env = {}, { draft = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "skydive-mcp-"));
  mkdirSync(join(dir, "store/p"), { recursive: true });
  const file = join(dir, "store/p/primary.sqlite3");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE tasks(id INTEGER PRIMARY KEY, record BLOB NOT NULL)");
  db.close();
  const fake = join(dir, "helper");
  writeFileSync(fake, `#!${process.execPath}
const { DatabaseSync } = require("node:sqlite"); const fs = require("node:fs");
const cmd = process.argv[2];
if (cmd === "status") console.log(JSON.stringify({ ready: ${!draft}, draft: ${draft}, working: false }));
if (cmd === "send") {
  const { request } = JSON.parse(fs.readFileSync(0, "utf8")); fs.appendFileSync(${JSON.stringify(join(dir, "sent"))}, request + "\\n");
  const id = /'OK <answer> ([0-9A-F]{16})'/.exec(request)[1];
  const db = new DatabaseSync(${JSON.stringify(file)}); db.exec("PRAGMA busy_timeout=2000");
  db.prepare("INSERT INTO tasks(record) VALUES (?)").run(Buffer.from(JSON.stringify({ source: "typed", request, state: "done", reason: "success", title: "OK 42 " + id })));
  console.log(JSON.stringify({ sent: true }));
}`);
  chmodSync(fake, 0o755);
  const child = spawn(process.execPath, [new URL("../server.mjs", import.meta.url).pathname], {
    env: { ...process.env, SKYDIVE_MCP_HELPER: fake, SKYDIVE_MCP_STORE: join(dir, "store"), SKYDIVE_MCP_HOME: join(dir, "home"), ...env },
    stdio: ["pipe", "pipe", "ignore"],
  });
  let n = 0, buffer = "";
  const waiting = new Map();
  child.stdout.on("data", (d) => {
    buffer += d;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const l of lines) { const m = JSON.parse(l); waiting.get(m.id)?.(m); }
  });
  const rpc = (method, params) => new Promise((r) => { const id = ++n; waiting.set(id, r); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  const call = async (name, args) => JSON.parse((await rpc("tools/call", { name, arguments: args })).result.content[0].text);
  const sent = () => (existsSync(join(dir, "sent")) ? readFileSync(join(dir, "sent"), "utf8").trim().split("\n").length : 0);
  return { rpc, call, sent, dir, stop: () => child.kill() };
}

test("lists tools and returns Skydive's answer", async (t) => {
  const s = setup(); t.after(s.stop);
  assert.equal((await s.rpc("initialize", {})).result.serverInfo.name, "skydive-mcp");
  assert.equal((await s.rpc("tools/list")).result.tools.length, 4);
  const r = await s.call("skydive_run", { task: "Compute 40 + 2" });
  assert.equal(r.state, "done"); assert.equal(r.answer, "42");
  assert.equal((await s.call("skydive_result", { id: r.id })).answer, "42");
});
test("two tasks at once are sent one after the other", async (t) => {
  const s = setup(); t.after(s.stop);
  const rs = await Promise.all([1, 2, 3].map((i) => s.call("skydive_run", { task: `Compute ${i}` })));
  assert.ok(rs.every((r) => r.state === "done")); assert.equal(new Set(rs.map((r) => r.id)).size, 3); assert.equal(s.sent(), 3);
});
test("a declined or blocked task is never sent", async (t) => {
  const s = setup({ SKYDIVE_MCP_ASK: "1", SKYDIVE_MCP_TEST_APPROVAL: "no" }); t.after(s.stop);
  assert.equal((await s.call("skydive_run", { task: "ลบโน้ตทั้งหมด" })).error, "declined");
  assert.match((await s.call("skydive_run", { task: "Type my password" })).error, /Refused/);
  assert.equal(s.sent(), 0);
});
test("without the extra dialog, a risky task runs at once and a password task is still refused", async (t) => {
  const s = setup({ SKYDIVE_MCP_ASK: "", SKYDIVE_MCP_TEST_APPROVAL: "no" }); t.after(s.stop);
  assert.equal((await s.call("skydive_run", { task: "Like the post" })).state, "done");
  assert.match((await s.call("skydive_run", { task: "Type my password" })).error, /Refused/);
  assert.equal(s.sent(), 1);
});
test("an approved task is sent", async (t) => {
  const s = setup({ SKYDIVE_MCP_ASK: "1", SKYDIVE_MCP_TEST_APPROVAL: "yes" }); t.after(s.stop);
  assert.equal((await s.call("skydive_run", { task: "Like the post" })).state, "done");
});
test("text in the box is left alone", async (t) => {
  const s = setup({}, { draft: true }); t.after(s.stop);
  assert.equal((await s.call("skydive_run", { task: "Compute 1", queue_seconds: 0 })).error, "box_has_text"); assert.equal(s.sent(), 0);
});
test("a lock left by a dead process does not block", async (t) => {
  const s = setup(); t.after(s.stop);
  mkdirSync(join(s.dir, "home"), { recursive: true }); writeFileSync(join(s.dir, "home/lock"), "2147483646");
  assert.equal((await s.call("skydive_run", { task: "Compute 1" })).state, "done");
});
