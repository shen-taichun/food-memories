import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment
} from "@firebase/rules-unit-testing";
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch
} from "firebase/firestore";

const PROJECT_ID = "food-memories-classroom";
const ACTIVITY_CODE = "CLASS1";
const TEACHER_UID = "teacher-1";

const testEnvironment = await initializeTestEnvironment({
  projectId: PROJECT_ID,
  firestore: {
    host: "127.0.0.1",
    port: 8080,
    rules: readFileSync("firestore.rules", "utf8")
  }
});

function activityData(overrides = {}) {
  return {
    className: "802",
    title: "吃這件事",
    seatMax: 30,
    studentIdLength: 5,
    isOpen: true,
    createdBy: TEACHER_UID,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
    ...overrides
  };
}

function responseData(uid, overrides = {}) {
  return {
    ownerUid: uid,
    activityCode: ACTIVITY_CODE,
    className: "802",
    seatNo: "07",
    studentId: "80207",
    responseDate: "2026-12-14",
    state: {
      student: {
        className: "802",
        seatNo: "07",
        studentId: "80207"
      },
      motives: ["肚子餓需要能量"]
    },
    identityActive: true,
    version: 1,
    updatedAt: Timestamp.now(),
    updatedAtClient: "2026-12-14T10:00:00.000Z",
    ...overrides
  };
}

function claimData(uid, claimType, claimValue, overrides = {}) {
  return {
    ownerUid: uid,
    activityCode: ACTIVITY_CODE,
    claimType,
    claimValue,
    active: true,
    updatedAt: Timestamp.now(),
    ...overrides
  };
}

async function writeResponseWithClaims(db, uid, response = responseData(uid), responseId = uid) {
  const batch = writeBatch(db);
  batch.set(
    doc(db, "activities", ACTIVITY_CODE, "identityClaims", `seat_${response.seatNo}`),
    claimData(uid, "seat", response.seatNo),
    { merge: true }
  );
  batch.set(
    doc(db, "activities", ACTIVITY_CODE, "identityClaims", `student_${response.studentId}`),
    claimData(uid, "studentId", response.studentId),
    { merge: true }
  );
  batch.set(doc(db, "activities", ACTIVITY_CODE, "responses", responseId), response, { merge: true });
  await batch.commit();
}

async function seedBaseData() {
  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await setDoc(doc(adminDb, "teachers", TEACHER_UID), { active: true });
    await setDoc(doc(adminDb, "activities", ACTIVITY_CODE), activityData());
    await setDoc(
      doc(adminDb, "activities", ACTIVITY_CODE, "responses", "student-2"),
      responseData("student-2", {
        seatNo: "08",
        studentId: "80208",
        state: { student: { className: "802", seatNo: "08", studentId: "80208" }, motives: [] }
      })
    );
    await setDoc(doc(adminDb, "activities", ACTIVITY_CODE, "identityClaims", "seat_08"), claimData("student-2", "seat", "08"));
    await setDoc(doc(adminDb, "activities", ACTIVITY_CODE, "identityClaims", "student_80208"), claimData("student-2", "studentId", "80208"));
  });
}

beforeEach(async () => {
  await testEnvironment.clearFirestore();
  await seedBaseData();
});

after(async () => {
  await testEnvironment.cleanup();
});

test("未登入者不能讀取活動", async () => {
  const db = testEnvironment.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, "activities", ACTIVITY_CODE)));
});

test("匿名學生可以讀取活動並建立自己的有效作答", async () => {
  const db = testEnvironment.authenticatedContext("student-1").firestore();
  await assertSucceeds(getDoc(doc(db, "activities", ACTIVITY_CODE)));
  await assertSucceeds(writeResponseWithClaims(db, "student-1"));
});

test("學生不能冒用其他 UID 建立作答", async () => {
  const db = testEnvironment.authenticatedContext("student-1").firestore();
  await assertFails(writeResponseWithClaims(db, "student-1", responseData("student-1"), "student-2"));
});

test("學生不能使用錯誤班級、錯誤學號或額外欄位", async () => {
  const db = testEnvironment.authenticatedContext("student-1").firestore();
  const responseRef = doc(db, "activities", ACTIVITY_CODE, "responses", "student-1");
  await assertFails(writeResponseWithClaims(db, "student-1", responseData("student-1", { className: "803" })));
  await assertFails(writeResponseWithClaims(db, "student-1", responseData("student-1", { studentId: "1234" })));
  await assertFails(writeResponseWithClaims(db, "student-1", responseData("student-1", { unexpected: true })));
});

test("座號必須是 01 到活動 seatMax 的統一兩位數格式", async () => {
  const db = testEnvironment.authenticatedContext("student-1").firestore();
  const responseRef = doc(db, "activities", ACTIVITY_CODE, "responses", "student-1");
  const withSeat = (seatNo) => responseData("student-1", {
    seatNo,
    studentId: seatNo === "30" ? "80230" : "80207",
    state: {
      student: { className: "802", seatNo, studentId: seatNo === "30" ? "80230" : "80207" },
      motives: []
    }
  });
  await assertFails(writeResponseWithClaims(db, "student-1", withSeat("00")));
  await assertFails(writeResponseWithClaims(db, "student-1", withSeat("7")));
  await assertFails(writeResponseWithClaims(db, "student-1", withSeat("31")));
  await assertSucceeds(writeResponseWithClaims(db, "student-1", withSeat("30")));
});

test("學生更新作答必須遞增版本", async () => {
  const db = testEnvironment.authenticatedContext("student-1").firestore();
  const responseRef = doc(db, "activities", ACTIVITY_CODE, "responses", "student-1");
  await assertSucceeds(writeResponseWithClaims(db, "student-1"));
  await assertFails(setDoc(responseRef, responseData("student-1", { version: 1 })));
  await assertSucceeds(setDoc(responseRef, responseData("student-1", { version: 2 })));
});

test("不同 UID 不能在同一活動占用相同座號或學號", async () => {
  const firstDb = testEnvironment.authenticatedContext("student-1").firestore();
  const secondDb = testEnvironment.authenticatedContext("student-3").firestore();
  await assertSucceeds(writeResponseWithClaims(firstDb, "student-1"));

  const sameSeat = responseData("student-3", {
    studentId: "80209",
    state: { student: { className: "802", seatNo: "07", studentId: "80209" }, motives: [] }
  });
  await assertFails(writeResponseWithClaims(secondDb, "student-3", sameSeat));

  const sameStudentId = responseData("student-3", {
    seatNo: "09",
    state: { student: { className: "802", seatNo: "09", studentId: "80207" }, motives: [] }
  });
  await assertFails(writeResponseWithClaims(secondDb, "student-3", sameStudentId));
});

test("兩位學生同時搶用相同身分時只能一人成功", async () => {
  const firstDb = testEnvironment.authenticatedContext("student-race-1").firestore();
  const secondDb = testEnvironment.authenticatedContext("student-race-2").firestore();
  const results = await Promise.allSettled([
    writeResponseWithClaims(firstDb, "student-race-1", responseData("student-race-1")),
    writeResponseWithClaims(secondDb, "student-race-2", responseData("student-race-2"))
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
});

test("單獨建立座號 claim 必須失敗", async () => {
  const db = testEnvironment.authenticatedContext("student-orphan-seat").firestore();
  await assertFails(setDoc(
    doc(db, "activities", ACTIVITY_CODE, "identityClaims", "seat_07"),
    claimData("student-orphan-seat", "seat", "07")
  ));
});

test("單獨建立學號 claim 必須失敗", async () => {
  const db = testEnvironment.authenticatedContext("student-orphan-id").firestore();
  await assertFails(setDoc(
    doc(db, "activities", ACTIVITY_CODE, "identityClaims", "student_80207"),
    claimData("student-orphan-id", "studentId", "80207")
  ));
});

test("單獨重新啟用 claim 必須失敗", async () => {
  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await setDoc(
      doc(adminDb, "activities", ACTIVITY_CODE, "responses", "student-reenable"),
      responseData("student-reenable", { identityActive: false })
    );
    await setDoc(
      doc(adminDb, "activities", ACTIVITY_CODE, "identityClaims", "seat_07"),
      claimData("student-reenable", "seat", "07", { active: false })
    );
  });
  const db = testEnvironment.authenticatedContext("student-reenable").firestore();
  await assertFails(setDoc(
    doc(db, "activities", ACTIVITY_CODE, "identityClaims", "seat_07"),
    claimData("student-reenable", "seat", "07"),
    { merge: true }
  ));
});

test("claim 與 response 身分不一致時必須失敗", async () => {
  const db = testEnvironment.authenticatedContext("student-mismatch").firestore();
  const response = responseData("student-mismatch", {
    seatNo: "09",
    state: { student: { className: "802", seatNo: "09", studentId: "80207" }, motives: [] }
  });
  const batch = writeBatch(db);
  batch.set(
    doc(db, "activities", ACTIVITY_CODE, "identityClaims", "seat_07"),
    claimData("student-mismatch", "seat", "07")
  );
  batch.set(
    doc(db, "activities", ACTIVITY_CODE, "identityClaims", "student_80207"),
    claimData("student-mismatch", "studentId", "80207")
  );
  batch.set(doc(db, "activities", ACTIVITY_CODE, "responses", "student-mismatch"), response);
  await assertFails(batch.commit());
});

test("合法 claim 與 response 原子寫入仍可成功", async () => {
  const db = testEnvironment.authenticatedContext("student-atomic-valid").firestore();
  await assertSucceeds(writeResponseWithClaims(db, "student-atomic-valid"));
});

test("教師解除綁定必須保留答案並原子標記為已解除", async () => {
  const studentDb = testEnvironment.authenticatedContext("student-1").firestore();
  const teacherDb = testEnvironment.authenticatedContext(TEACHER_UID).firestore();
  await assertSucceeds(writeResponseWithClaims(studentDb, "student-1"));

  const seatClaimRef = doc(teacherDb, "activities", ACTIVITY_CODE, "identityClaims", "seat_07");
  await assertFails(updateDoc(seatClaimRef, {
    active: false,
    updatedAt: Timestamp.now(),
    releasedAt: Timestamp.now(),
    releasedBy: TEACHER_UID
  }));

  const batch = writeBatch(teacherDb);
  for (const [claimId, claimType, claimValue] of [
    ["seat_07", "seat", "07"],
    ["student_80207", "studentId", "80207"]
  ]) {
    batch.set(doc(teacherDb, "activities", ACTIVITY_CODE, "identityClaims", claimId), {
      ...claimData("student-1", claimType, claimValue),
      active: false,
      releasedAt: Timestamp.now(),
      releasedBy: TEACHER_UID
    }, { merge: true });
  }
  batch.update(doc(teacherDb, "activities", ACTIVITY_CODE, "responses", "student-1"), {
    identityActive: false,
    identityReleasedAt: Timestamp.now(),
    identityReleasedBy: TEACHER_UID
  });
  await assertSucceeds(batch.commit());

  const preserved = await getDoc(doc(teacherDb, "activities", ACTIVITY_CODE, "responses", "student-1"));
  assert.equal(preserved.data().state.motives[0], "肚子餓需要能量");
  assert.equal(preserved.data().identityActive, false);

  const replacementDb = testEnvironment.authenticatedContext("student-3").firestore();
  await assertSucceeds(writeResponseWithClaims(replacementDb, "student-3"));
});

test("學生只能讀取自己的作答", async () => {
  const db = testEnvironment.authenticatedContext("student-1").firestore();
  await assertFails(getDoc(doc(db, "activities", ACTIVITY_CODE, "responses", "student-2")));
  const ownRef = doc(db, "activities", ACTIVITY_CODE, "responses", "student-1");
  await assertSucceeds(getDoc(ownRef));
  await assertSucceeds(writeResponseWithClaims(db, "student-1"));
  await assertSucceeds(getDoc(ownRef));
});

test("活動關閉後學生不能新增或更新作答", async () => {
  const db = testEnvironment.authenticatedContext("student-1").firestore();
  const ownRef = doc(db, "activities", ACTIVITY_CODE, "responses", "student-1");
  await assertSucceeds(writeResponseWithClaims(db, "student-1"));
  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), "activities", ACTIVITY_CODE), { isOpen: false });
  });
  await assertFails(updateDoc(ownRef, {
    state: { motives: ["朋友邀請"] },
    updatedAt: Timestamp.now(),
    updatedAtClient: "2026-12-14T10:01:00.000Z"
  }));
});

test("教師可以列出、建立及開關活動，但不能修改班級", async () => {
  const db = testEnvironment.authenticatedContext(TEACHER_UID).firestore();
  await assertSucceeds(getDocs(collection(db, "activities")));
  await assertSucceeds(setDoc(doc(db, "activities", "CLASS2"), activityData({
    className: "803",
    createdBy: TEACHER_UID
  })));
  await assertSucceeds(updateDoc(doc(db, "activities", ACTIVITY_CODE), {
    isOpen: false,
    updatedAt: Timestamp.now()
  }));
  await assertFails(updateDoc(doc(db, "activities", ACTIVITY_CODE), {
    className: "999",
    updatedAt: Timestamp.now()
  }));
});

test("教師可以查看及刪除作答，但不能修改學生答案", async () => {
  const db = testEnvironment.authenticatedContext(TEACHER_UID).firestore();
  const responseRef = doc(db, "activities", ACTIVITY_CODE, "responses", "student-2");
  await assertSucceeds(getDocs(collection(db, "activities", ACTIVITY_CODE, "responses")));
  await assertSucceeds(getDoc(responseRef));
  await assertFails(updateDoc(responseRef, {
    state: { motives: ["教師修改"] },
    updatedAt: Timestamp.now(),
    updatedAtClient: "2026-12-14T10:02:00.000Z"
  }));
  await assertSucceeds(deleteDoc(responseRef));
});

test("網頁端不能建立或修改教師授權文件", async () => {
  const studentDb = testEnvironment.authenticatedContext("student-1").firestore();
  const teacherDb = testEnvironment.authenticatedContext(TEACHER_UID).firestore();
  await assertFails(setDoc(doc(studentDb, "teachers", "student-1"), { active: true }));
  await assertFails(updateDoc(doc(teacherDb, "teachers", TEACHER_UID), { active: false }));
});
