import test from "node:test";
import assert from "node:assert/strict";
import { deserializeStateFromFirestore, serializeStateForFirestore } from "../src/state-serialization.js";

test("表情畫座標轉為 Firestore 可接受的物件並可完整還原", () => {
  const state = {
    memory: { story: "保留既有飲食記憶" },
    faceStrokes: [{ colorKey: "navy", width: 5, points: [[12, 34], [56, 78]] }],
    bodyPins: [{ id: "p1", zone: "胃部", x: 100, y: 148, sensation: "暖呼呼", note: "放鬆" }],
    reflectionText: "以後會先分辨身體真正的需要"
  };

  const serialized = serializeStateForFirestore(state);
  assert.deepEqual(serialized.faceStrokes[0].points, [{ x: 12, y: 34 }, { x: 56, y: 78 }]);
  assert.deepEqual(deserializeStateFromFirestore(serialized), state);
  assert.deepEqual(state.faceStrokes[0].points, [[12, 34], [56, 78]]);
});
