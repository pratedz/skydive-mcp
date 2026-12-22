import assert from "node:assert/strict";
import test from "node:test";
import { assess, buildRequest, cleanTask, newId, readRecord, validId } from "../lib.mjs";

test("risky tasks are caught in English and Thai", () => {
  for (const t of ["Like the latest post", "Send the email", "Delete the note", "Buy milk online", "Create a new private repository", "กดไลก์โพสต์ล่าสุด", "ส่งข้อความหาลูกค้า", "ลบโน้ต", "โอนเงิน"])
    assert.equal(assess(t).level, "risky", t);
  for (const t of ["Open Calculator and compute 2 + 2", "เปิด Notes แล้วพิมพ์ สวัสดี"]) assert.equal(assess(t).level, "normal", t);
  for (const t of ["Type my password", "กรอกรหัสผ่าน", "Type the pass\u200bword"]) assert.equal(assess(t).level, "blocked", t);
});
test("a task becomes one line", () => assert.equal(cleanTask(" a\n b\u2028c "), "a b c"));
test("ids", () => { assert.ok(validId(newId())); assert.ok(!validId("../x")); });
test("only an exact, finished reply counts as done", () => {
  const id = newId(), r = (title, state = "done", reason = "success") => readRecord({ title, state, reason }, id);
  assert.deepEqual(r(`OK 42 ${id}`), { state: "done", answer: "42" });
  assert.deepEqual(r(`NO login needed ${id}`), { state: "failed", reason: "login needed" });
  assert.equal(r(`OK 42 ${newId()}`).state, "unverified");
  assert.equal(r(`OK <answer> ${id}`).state, "unverified");
  assert.equal(r(`OK 42 ${id}`, "active").state, "running");
  assert.equal(r("Calculator", "done", "paused").state, "failed");
  assert.equal(readRecord(null, id).state, "not_found");
  assert.ok(buildRequest("x", id).includes(id));
});
