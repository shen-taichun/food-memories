export function anonymousCode(responseId, activityCode = "") {
  const source = `${String(activityCode)}:${String(responseId || "anonymous")}`;
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `匿名 ${String(hash >>> 0).toString(36).toUpperCase().padStart(7, "0").slice(-7)}`;
}

export function compareResponses(left, right, identityMode, activityCode = "") {
  if (identityMode === "anonymous") {
    return anonymousCode(left.id, activityCode).localeCompare(anonymousCode(right.id, activityCode), "zh-Hant");
  }
  const classCompare = String(left.className || "").localeCompare(String(right.className || ""), "zh-Hant");
  if (classCompare !== 0) return classCompare;
  return Number(left.seatNo || 999) - Number(right.seatNo || 999);
}
