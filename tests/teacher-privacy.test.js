import test from "node:test";
import assert from "node:assert/strict";
import { anonymousCode, compareResponses } from "../src/teacher-privacy.js";

test("匿名代碼在活動內穩定且不使用座號", () => {
  assert.equal(anonymousCode("uid-random-a", "FXY988"), anonymousCode("uid-random-a", "FXY988"));
  assert.notEqual(anonymousCode("uid-random-a", "FXY988"), anonymousCode("uid-random-b", "FXY988"));
  assert.notEqual(anonymousCode("uid-random-a", "FXY988"), anonymousCode("uid-random-a", "OTHER1"));
});

test("匿名模式依匿名代碼排序，班級模式才依座號排序", () => {
  const responses = [
    { id: "uid-z", className: "802", seatNo: "01" },
    { id: "uid-a", className: "802", seatNo: "30" }
  ];
  const anonymousOrder = [...responses].sort((a, b) => compareResponses(a, b, "anonymous", "FXY988"));
  const seatOrder = [...responses].sort((a, b) => compareResponses(a, b, "seat"));
  assert.deepEqual(anonymousOrder.map((item) => item.id), [...responses].sort((a, b) => anonymousCode(a.id, "FXY988").localeCompare(anonymousCode(b.id, "FXY988"), "zh-Hant")).map((item) => item.id));
  assert.deepEqual(seatOrder.map((item) => item.seatNo), ["01", "30"]);
});
