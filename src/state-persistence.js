const LOCAL_STATE_PREFIX = "food-memories-state:v2";
const LAST_IDENTITY_PREFIX = "food-memories-last-identity:v2";

export function normalizeSeatNo(value, seatMax) {
  const raw = String(value || "").trim();
  if (!/^\d{1,2}$/.test(raw)) return null;
  const seat = Number(raw);
  if (!Number.isInteger(seat) || seat < 1 || seat > Number(seatMax)) return null;
  return String(seat).padStart(2, "0");
}

export function identityFromState(state, activity) {
  if (!state || !activity) return null;
  const className = String(state.student?.className || "").trim();
  const seatNo = normalizeSeatNo(state.student?.seatNo, activity.seatMax);
  const studentId = String(state.student?.studentId || "").trim();
  if (className !== activity.className || !seatNo) return null;
  if (!/^\d+$/.test(studentId) || studentId.length !== activity.studentIdLength) return null;
  return { className, seatNo, studentId };
}

function encodePart(value) {
  return encodeURIComponent(String(value || ""));
}

export function identityToken(identity) {
  return [identity.className, identity.seatNo, identity.studentId].map(encodePart).join(":");
}

export function localStateKey(projectId, activityCode, identity) {
  return [LOCAL_STATE_PREFIX, encodePart(projectId), encodePart(activityCode), identityToken(identity)].join(":");
}

export function lastIdentityKey(projectId, activityCode) {
  return [LAST_IDENTITY_PREFIX, encodePart(projectId), encodePart(activityCode)].join(":");
}

export function resolveStateVersions(localEnvelope, cloudRecord) {
  if (!localEnvelope && !cloudRecord) return { source: "empty" };
  if (localEnvelope && !cloudRecord) return { source: "local", shouldSync: true };
  if (!localEnvelope && cloudRecord) return { source: "cloud" };

  const cloudVersion = Number(cloudRecord.version || 0);
  const baseCloudVersion = Number(localEnvelope.baseCloudVersion || 0);
  if (localEnvelope.dirty && cloudVersion > baseCloudVersion) {
    return { source: "conflict", cloudVersion, baseCloudVersion };
  }
  if (localEnvelope.dirty) return { source: "local", shouldSync: true };
  return { source: "cloud" };
}
