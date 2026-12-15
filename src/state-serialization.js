function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

export function serializeStateForFirestore(state) {
  const serialized = cloneState(state);
  serialized.faceStrokes = (serialized.faceStrokes || []).map((stroke) => ({
    ...stroke,
    points: (stroke.points || []).map((point) => Array.isArray(point)
      ? { x: Number(point[0]), y: Number(point[1]) }
      : point)
  }));
  return serialized;
}

export function deserializeStateFromFirestore(state) {
  const deserialized = cloneState(state);
  deserialized.faceStrokes = (deserialized.faceStrokes || []).map((stroke) => ({
    ...stroke,
    points: (stroke.points || []).map((point) => (
      point && !Array.isArray(point) && typeof point === "object"
        ? [Number(point.x), Number(point.y)]
        : point
    ))
  }));
  return deserialized;
}
