import test from "node:test";
import assert from "node:assert/strict";
import {
  identityFromState,
  localStateKey,
  normalizeSeatNo,
  resolveStateVersions
} from "../src/state-persistence.js";

const activity = { code: "FXY988", className: "802", seatMax: 30, studentIdLength: 5 };

test("座號統一為兩位數並拒絕 00、超過上限及不合法值", () => {
  assert.equal(normalizeSeatNo("7", 30), "07");
  assert.equal(normalizeSeatNo("07", 30), "07");
  assert.equal(normalizeSeatNo("00", 30), null);
  assert.equal(normalizeSeatNo("31", 30), null);
  assert.equal(normalizeSeatNo("A7", 30), null);
});

test("本機儲存鍵依專案、活動及學生身分隔離", () => {
  const first = { className: "802", seatNo: "07", studentId: "80207" };
  const second = { className: "802", seatNo: "08", studentId: "80208" };
  assert.notEqual(localStateKey("project-a", "FXY988", first), localStateKey("project-a", "FXY988", second));
  assert.notEqual(localStateKey("project-a", "FXY988", first), localStateKey("project-a", "OTHER1", first));
  assert.notEqual(localStateKey("project-a", "FXY988", first), localStateKey("project-b", "FXY988", first));
});

test("學生身分必須符合活動班級、座號上限及學號格式", () => {
  const valid = { student: { className: "802", seatNo: "7", studentId: "80207" } };
  assert.deepEqual(identityFromState(valid, activity), { className: "802", seatNo: "07", studentId: "80207" });
  assert.equal(identityFromState({ student: { ...valid.student, seatNo: "31" } }, activity), null);
  assert.equal(identityFromState({ student: { ...valid.student, studentId: "802A7" } }, activity), null);
});

test("新舊版本可安全判斷，雙方皆更新時回報衝突", () => {
  assert.deepEqual(resolveStateVersions(null, { version: 3 }), { source: "cloud" });
  assert.deepEqual(resolveStateVersions({ dirty: true, baseCloudVersion: 3 }, { version: 3 }), { source: "local", shouldSync: true });
  assert.deepEqual(resolveStateVersions({ dirty: true, baseCloudVersion: 2 }, { version: 3 }), {
    source: "conflict", cloudVersion: 3, baseCloudVersion: 2
  });
});
