import { onAuthStateChanged, signInAnonymously } from "firebase/auth";
import { doc, getDoc, runTransaction, serverTimestamp } from "firebase/firestore";
import { studentAuth, studentDb } from "./firebase.js";
import { deserializeStateFromFirestore, serializeStateForFirestore } from "./state-serialization.js";
import {
  identityFromState,
  identityToken,
  lastIdentityKey,
  localStateKey,
  normalizeSeatNo,
  resolveStateVersions
} from "./state-persistence.js";

const ACTIVE_ACTIVITY_KEY = "food-memories-active-activity";
const SYNC_DELAY_MS = 1800;

let activeActivity = null;
let pendingState = null;
let syncTimer = null;
let activeIdentity = null;
let activeStorageKey = "";
let syncInFlight = false;
const projectId = String(studentDb.app.options.projectId || "unknown-project");

function setSyncStatus(kind, message) {
  const target = document.getElementById("cloud-sync-status");
  if (target) {
    target.textContent = message;
    target.dataset.status = kind;
  }
  window.dispatchEvent(new CustomEvent("food-memories:sync-status", {
    detail: { kind, message }
  }));
}

function normalizeActivityCode(value) {
  return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const authReady = new Promise((resolve, reject) => {
  const stop = onAuthStateChanged(studentAuth, async (user) => {
    if (user) {
      stop();
      resolve(user);
      return;
    }
    try {
      await signInAnonymously(studentAuth);
    } catch (error) {
      stop();
      reject(error);
    }
  });
});

function readJson(key) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function responseMatchesIdentity(response, identity) {
  return response
    && response.className === identity.className
    && normalizeSeatNo(response.seatNo, activeActivity?.seatMax) === identity.seatNo
    && response.studentId === identity.studentId;
}

function identityClaims(activityCode, identity) {
  return [
    {
      ref: doc(studentDb, "activities", activityCode, "identityClaims", `seat_${identity.seatNo}`),
      claimType: "seat",
      claimValue: identity.seatNo
    },
    {
      ref: doc(studentDb, "activities", activityCode, "identityClaims", `student_${identity.studentId}`),
      claimType: "studentId",
      claimValue: identity.studentId
    }
  ];
}

function dispatchLoadedState(state, extra = {}) {
  window.dispatchEvent(new CustomEvent("food-memories:response-loaded", {
    detail: { state, ...extra }
  }));
}

function preserveConflict(localEnvelope, cloudRecord) {
  const conflictKey = `${activeStorageKey}:conflict:${Date.now()}`;
  writeJson(conflictKey, {
    detectedAt: new Date().toISOString(),
    local: localEnvelope,
    cloud: cloudRecord
  });
  window.dispatchEvent(new CustomEvent("food-memories:response-conflict", {
    detail: { conflictKey }
  }));
}

async function activateIdentity(identity, initialState = null, preserveUnversionedState = false) {
  if (!activeActivity) return;
  activeIdentity = Object.freeze({ ...identity });
  activeStorageKey = localStateKey(projectId, activeActivity.code, activeIdentity);
  writeJson(lastIdentityKey(projectId, activeActivity.code), activeIdentity);

  let localEnvelope = readJson(activeStorageKey);
  if (!localEnvelope && preserveUnversionedState && initialState) {
    localEnvelope = {
      state: JSON.parse(JSON.stringify(initialState)),
      revision: 1,
      baseCloudVersion: -1,
      dirty: true,
      updatedAtClient: ""
    };
    writeJson(activeStorageKey, localEnvelope);
  }
  const user = await authReady;
  const responseRef = doc(studentDb, "activities", activeActivity.code, "responses", user.uid);
  const responseSnapshot = await getDoc(responseRef);
  const cloudRecord = responseSnapshot.exists() ? responseSnapshot.data() : null;
  localEnvelope = readJson(activeStorageKey);

  if (cloudRecord && !responseMatchesIdentity(cloudRecord, activeIdentity)) {
    if (localEnvelope?.state) dispatchLoadedState(localEnvelope.state);
    else window.dispatchEvent(new CustomEvent("food-memories:identity-context-empty", { detail: activeIdentity }));
    setSyncStatus("error", "此瀏覽器的匿名帳號已綁定另一位學生，已停止自動覆蓋作答");
    return;
  }

  const decision = resolveStateVersions(localEnvelope, cloudRecord);
  if (decision.source === "conflict") {
    preserveConflict(localEnvelope, cloudRecord);
    dispatchLoadedState(localEnvelope.state, { conflict: true });
    setSyncStatus("error", "偵測到本機與雲端都有新版本，兩份資料已保留，未自動覆蓋");
    return;
  }

  if (decision.source === "cloud") {
    const cloudState = deserializeStateFromFirestore(cloudRecord.state);
    if (cloudState.student) cloudState.student.seatNo = activeIdentity.seatNo;
    writeJson(activeStorageKey, {
      state: cloudState,
      revision: 0,
      baseCloudVersion: Number(cloudRecord.version || 0),
      dirty: false,
      updatedAtClient: String(cloudRecord.updatedAtClient || "")
    });
    dispatchLoadedState(cloudState);
    return;
  }

  if (decision.source === "local") {
    dispatchLoadedState(localEnvelope.state);
    pendingState = localEnvelope.state;
    if (decision.shouldSync) scheduleCloudSync();
    return;
  }

  if (initialState) {
    saveLocalState(initialState);
    pendingState = initialState;
    scheduleCloudSync();
  } else {
    window.dispatchEvent(new CustomEvent("food-memories:identity-context-empty", { detail: activeIdentity }));
  }
}

async function joinActivity(rawCode, options = {}) {
  const activityCode = normalizeActivityCode(rawCode);
  if (activityCode.length < 4) {
    throw new Error("請輸入正確的活動代碼");
  }

  setSyncStatus("connecting", "正在連接班級活動…");
  const user = await authReady;
  const activityRef = doc(studentDb, "activities", activityCode);
  const activitySnapshot = await getDoc(activityRef);

  if (!activitySnapshot.exists()) {
    setSyncStatus("error", "找不到這組活動代碼");
    throw new Error("找不到這組活動代碼");
  }

  const activity = activitySnapshot.data();
  if (activity.isOpen !== true) {
    setSyncStatus("error", "這個活動目前未開放作答");
    throw new Error("這個活動目前未開放作答");
  }

  activeActivity = Object.freeze({
    code: activityCode,
    className: String(activity.className || ""),
    title: String(activity.title || "吃這件事"),
    seatMax: Number(activity.seatMax || 99),
    studentIdLength: Number(activity.studentIdLength || 0)
  });

  localStorage.setItem(ACTIVE_ACTIVITY_KEY, activityCode);
  window.dispatchEvent(new CustomEvent("food-memories:activity-joined", {
    detail: activeActivity
  }));
  setSyncStatus("ready", `已連接 ${activeActivity.className}，作答會即時同步`);

  if (options.loadExisting !== false) {
    let savedIdentity = readJson(lastIdentityKey(projectId, activityCode));
    let legacyState = null;
    if (!savedIdentity) {
      legacyState = readJson("food-memories-state");
      savedIdentity = identityFromState(legacyState, activeActivity);
    }
    if (savedIdentity) await activateIdentity(savedIdentity, legacyState, Boolean(legacyState));
  }

  return activeActivity;
}

function queueState(state) {
  if (!activeActivity || !state || typeof state !== "object") return;
  const identity = identityFromState(state, activeActivity);
  if (!identity) {
    setSyncStatus("local", `請輸入 01～${activeActivity.seatMax} 的座號及 ${activeActivity.studentIdLength} 位數字學號`);
    return;
  }
  state.student.seatNo = identity.seatNo;

  if (!activeIdentity || identityToken(identity) !== identityToken(activeIdentity)) {
    const isFirstIdentity = !activeIdentity;
    activateIdentity(identity, isFirstIdentity ? state : null).catch(() => {
      setSyncStatus("error", "無法切換學生作答資料，已停止自動同步");
    });
    return;
  }

  saveLocalState(state);
  pendingState = state;
  scheduleCloudSync();
}

function saveLocalState(state) {
  if (!activeStorageKey) return;
  const current = readJson(activeStorageKey);
  writeJson(activeStorageKey, {
    state: JSON.parse(JSON.stringify(state)),
    revision: Number(current?.revision || 0) + 1,
    baseCloudVersion: Number(current?.baseCloudVersion || 0),
    dirty: true,
    updatedAtClient: new Date().toISOString()
  });
}

function scheduleCloudSync(delay = SYNC_DELAY_MS) {
  if (syncTimer) clearTimeout(syncTimer);
  setSyncStatus("pending", "作答已變更，準備同步…");
  syncTimer = setTimeout(syncPendingState, delay);
}

async function syncPendingState() {
  if (!pendingState || !activeActivity || !activeIdentity || syncInFlight) return;
  const envelopeToSave = readJson(activeStorageKey);
  if (!envelopeToSave?.dirty) return;
  const stateToSave = envelopeToSave.state;
  pendingState = null;
  syncTimer = null;
  syncInFlight = true;

  try {
    setSyncStatus("syncing", "正在同步到教師後台…");
    const user = await authReady;
    const responseRef = doc(studentDb, "activities", activeActivity.code, "responses", user.uid);
    const nextVersion = await runTransaction(studentDb, async (transaction) => {
      const snapshot = await transaction.get(responseRef);
      const current = snapshot.exists() ? snapshot.data() : null;
      if (current && !responseMatchesIdentity(current, activeIdentity)) {
        throw new Error("identity-conflict");
      }
      const currentVersion = Number(current?.version || 0);
      if (current && currentVersion > Number(envelopeToSave.baseCloudVersion || 0)) {
        throw new Error("version-conflict");
      }
      const version = currentVersion + 1;
      const serializedState = serializeStateForFirestore(stateToSave);
      identityClaims(activeActivity.code, activeIdentity).forEach((claim) => {
        transaction.set(claim.ref, {
          ownerUid: user.uid,
          activityCode: activeActivity.code,
          claimType: claim.claimType,
          claimValue: claim.claimValue,
          active: true,
          updatedAt: serverTimestamp()
        }, { merge: true });
      });
      transaction.set(responseRef, {
        ownerUid: user.uid,
        activityCode: activeActivity.code,
        className: activeIdentity.className,
        seatNo: activeIdentity.seatNo,
        studentId: activeIdentity.studentId,
        responseDate: String(serializedState.student.date || ""),
        state: serializedState,
        identityActive: true,
        version,
        updatedAt: serverTimestamp(),
        updatedAtClient: new Date().toISOString()
      }, { merge: true });
      return version;
    });

    const latest = readJson(activeStorageKey);
    if (latest && latest.revision === envelopeToSave.revision) {
      writeJson(activeStorageKey, { ...latest, baseCloudVersion: nextVersion, dirty: false });
    } else if (latest) {
      writeJson(activeStorageKey, { ...latest, baseCloudVersion: nextVersion, dirty: true });
      pendingState = latest.state;
      scheduleCloudSync(0);
    }
    setSyncStatus("synced", `已同步至教師後台｜${new Date().toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" })}`);
  } catch (error) {
    if (error?.message === "version-conflict" || error?.message === "identity-conflict") {
      const user = await authReady;
      const snapshot = await getDoc(doc(studentDb, "activities", activeActivity.code, "responses", user.uid));
      preserveConflict(envelopeToSave, snapshot.exists() ? snapshot.data() : null);
      setSyncStatus("error", "偵測到資料衝突，兩份資料已保留，未自動覆蓋");
    } else if (error?.code === "permission-denied") {
      pendingState = stateToSave;
      setSyncStatus("error", "座號或學號已被其他學生綁定，請確認資料或請教師解除綁定；活動關閉時也無法送出");
    } else {
      pendingState = stateToSave;
      setSyncStatus("error", "同步暫時失敗，系統稍後會再試一次");
      syncTimer = setTimeout(syncPendingState, 5000);
    }
  } finally {
    syncInFlight = false;
  }
}

function clearActivity() {
  activeActivity = null;
  activeIdentity = null;
  activeStorageKey = "";
  pendingState = null;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = null;
  localStorage.removeItem(ACTIVE_ACTIVITY_KEY);
  setSyncStatus("local", "尚未連接班級活動");
}

window.foodMemoriesCloud = Object.freeze({
  joinActivity,
  queueState,
  clearActivity
});

window.addEventListener("DOMContentLoaded", async () => {
  try {
    await authReady;
    const savedCode = localStorage.getItem(ACTIVE_ACTIVITY_KEY);
    if (savedCode) {
      const input = document.getElementById("input-activity-code");
      if (input) input.value = savedCode;
      await joinActivity(savedCode);
    } else {
      setSyncStatus("local", "輸入教師提供的活動代碼後開始同步");
    }
  } catch (error) {
    setSyncStatus("error", "Firebase 連線失敗，作答仍會保存在本機");
  }
});

