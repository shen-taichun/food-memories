import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut
} from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch
} from "firebase/firestore";
import { auth, db } from "./firebase.js";
import { deserializeStateFromFirestore } from "./state-serialization.js";
import { anonymousCode, compareResponses } from "./teacher-privacy.js";

const FOOD_NAMES = {
  noodle: "巷口乾麵配貢丸湯",
  boba: "珍珠奶茶／手搖飲",
  friedchicken: "香脆炸雞排／鹽酥雞",
  onigiri_meal: "超商飯糰＋無糖茶",
  dessert: "蛋糕／焦糖布丁",
  salad: "水果切盤／清爽沙拉",
  nightmarket: "夜市滷味／蚵仔煎",
  spicy: "香辣乾麵／麻辣燙",
  curry: "濃郁咖哩豬排飯",
  wheelcake: "紅豆餅／熱雞蛋糕"
};

function foodName(scenario) {
  if (!scenario) return "";
  return String(scenario.customFood || FOOD_NAMES[scenario.cardId] || "");
}

const QUESTIONS = [
  { id: "hunger", label: "01 課前肚子狀態", title: "你現在的肚子狀態是？", values: (s) => [s.student?.hungerMood].filter(Boolean), detail: (s) => s.student?.hungerMood || "未作答" },
  { id: "motives", label: "02 吃的動機", title: "吃東西的動機", values: (s) => s.motives || [], detail: (s) => [...(s.motives || []), s.motiveText].filter(Boolean).join("；") || "未作答" },
  { id: "scenario1", label: "03 情境一選食", title: "情境一的食物選擇", values: (s) => [foodName(s.scenarios?.sc1)].filter(Boolean), detail: (s) => [foodName(s.scenarios?.sc1), s.scenarios?.sc1?.reason].filter(Boolean).join("｜") || "未作答" },
  { id: "scenario2", label: "04 情境二選食", title: "情境二的食物選擇", values: (s) => [foodName(s.scenarios?.sc2)].filter(Boolean), detail: (s) => [foodName(s.scenarios?.sc2), s.scenarios?.sc2?.reason].filter(Boolean).join("｜") || "未作答" },
  { id: "scenario3", label: "05 情境三選食", title: "情境三的食物選擇", values: (s) => [foodName(s.scenarios?.sc3)].filter(Boolean), detail: (s) => [foodName(s.scenarios?.sc3), s.scenarios?.sc3?.reason].filter(Boolean).join("｜") || "未作答" },
  { id: "scenarioNow", label: "06 此刻想吃", title: "此刻最想吃的食物", values: (s) => [foodName(s.scenarios?.scNow)].filter(Boolean), detail: (s) => [foodName(s.scenarios?.scNow), s.scenarios?.scNow?.reason].filter(Boolean).join("｜") || "未作答" },
  { id: "sentence1", label: "07 句型一", title: "食物與理由句型", values: (s) => [s.sentences?.s1Food ? "已作答" : "未作答"], detail: (s) => s.sentences?.s1Food ? `我想吃${s.sentences.s1Food}，因為${s.sentences.s1Reason || "……"}` : "未作答" },
  { id: "sentence2", label: "08 句型二", title: "情緒與食物句型", values: (s) => [s.sentences?.s2Food ? "已作答" : "未作答"], detail: (s) => s.sentences?.s2Food ? `當我${s.sentences.s2Emotion || "……"}時，我會想吃${s.sentences.s2Food}，因為${s.sentences.s2Reason || "……"}` : "未作答" },
  { id: "memory", label: "09 飲食記憶", title: "深刻飲食記憶的情緒", values: (s) => [s.memory?.tone].filter(Boolean), detail: (s) => [s.memory?.tone, s.memory?.story].filter(Boolean).join("｜") || "未作答" },
  { id: "face", label: "10 表情畫", title: "飲食記憶表情畫", values: (s) => (s.faceStrokes || []).length > 0 ? ["已作答"] : [], detail: (s) => (s.faceStrokes || []).length > 0 ? `已完成（${s.faceStrokes.length} 筆畫）` : "未作答" },
  { id: "body", label: "11 身體感受", title: "身體感受標記位置", values: (s) => (s.bodyPins || []).map((pin) => pin.zone).filter(Boolean), detail: (s) => (s.bodyPins || []).map((pin) => `${pin.zone}：${pin.sensation}${pin.note ? `（${pin.note}）` : ""}`).join("；") || "未作答" },
  { id: "reflection", label: "12 經驗與改變", title: "日後想做的改變", values: (s) => s.reflectionTags || [], detail: (s) => [...(s.reflectionTags || []), s.reflectionText].filter(Boolean).join("；") || "未作答" }
];

const state = {
  user: null,
  teacherReady: false,
  activities: [],
  selectedActivity: null,
  responses: [],
  questionId: QUESTIONS[0].id,
  identityMode: "anonymous",
  contentMode: "all",
  stopActivities: null,
  stopResponses: null
};

const elements = Object.fromEntries([
  "login-panel", "pending-panel", "dashboard", "google-login", "login-status", "teacher-uid",
  "copy-uid", "retry-teacher", "pending-signout", "pending-status", "teacher-account", "signout",
  "activity-form", "activity-class", "activity-title", "activity-seat-max", "activity-id-length",
  "activity-status", "activity-list", "activity-count", "results-panel", "empty-state", "selected-code",
  "selected-title", "selected-meta", "copy-activity-code", "toggle-activity", "delete-activity",
  "response-count", "answered-count", "last-updated", "question-tabs", "question-number", "question-title",
  "question-total", "question-chart", "answers-panel", "identity-caption", "answer-rows", "answer-table-wrap",
  "face-answer-grid", "face-dialog", "face-dialog-title", "face-dialog-canvas", "face-dialog-close"
].map((id) => [id, document.getElementById(id)]));

function setStatus(target, message, isError = false) {
  target.textContent = message;
  target.classList.toggle("error", isError);
}

function showOnly(panelName) {
  elements["login-panel"].hidden = panelName !== "login";
  elements["pending-panel"].hidden = panelName !== "pending";
  elements.dashboard.hidden = panelName !== "dashboard";
}

async function checkTeacherAccess(user) {
  try {
    const teacherSnapshot = await getDoc(doc(db, "teachers", user.uid));
    if (!teacherSnapshot.exists() || teacherSnapshot.data().active !== true) {
      state.teacherReady = false;
      elements["teacher-uid"].textContent = user.uid;
      showOnly("pending");
      return;
    }
    state.teacherReady = true;
    elements["teacher-account"].textContent = user.email || "已登入教師";
    showOnly("dashboard");
    subscribeActivities();
  } catch (error) {
    state.teacherReady = false;
    elements["teacher-uid"].textContent = user.uid;
    showOnly("pending");
    setStatus(elements["pending-status"], "目前無法檢查教師權限，請先確認 Firestore 安全規則已設定。", true);
  }
}

async function loginWithGoogle() {
  setStatus(elements["login-status"], "正在開啟 Google 登入…");
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (error) {
    const errorCode = typeof error?.code === "string" ? error.code : "unknown";
    setStatus(elements["login-status"], `Google 登入未完成（${errorCode}），請再試一次。`, true);
  }
}

function stopSubscriptions() {
  if (state.stopActivities) state.stopActivities();
  if (state.stopResponses) state.stopResponses();
  state.stopActivities = null;
  state.stopResponses = null;
}

function subscribeActivities() {
  if (state.stopActivities) state.stopActivities();
  const activitiesQuery = query(collection(db, "activities"), orderBy("createdAt", "desc"));
  state.stopActivities = onSnapshot(activitiesQuery, (snapshot) => {
    state.activities = snapshot.docs.map((item) => ({ code: item.id, ...item.data() }));
    renderActivities();
    if (!state.selectedActivity && state.activities.length > 0) selectActivity(state.activities[0].code);
    if (state.selectedActivity) {
      const refreshed = state.activities.find((item) => item.code === state.selectedActivity.code);
      if (refreshed) state.selectedActivity = refreshed;
      renderSelectedActivity();
    }
  }, () => setStatus(elements["activity-status"], "無法讀取班級活動，請檢查安全規則。", true));
}

function renderActivities() {
  elements["activity-count"].textContent = String(state.activities.length);
  elements["activity-list"].innerHTML = "";
  state.activities.forEach((activity) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `activity-item${state.selectedActivity?.code === activity.code ? " active" : ""}`;
    button.innerHTML = `<strong>${escapeHtml(activity.className || "未命名班級")}</strong><span>${escapeHtml(activity.title || "吃這件事")}</span><small>${activity.code}｜${activity.isOpen ? "開放中" : "已關閉"}</small>`;
    button.addEventListener("click", () => selectActivity(activity.code));
    elements["activity-list"].appendChild(button);
  });
}

function randomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (value) => alphabet[value % alphabet.length]).join("");
}

async function createActivity(event) {
  event.preventDefault();
  const className = elements["activity-class"].value.trim();
  const title = elements["activity-title"].value.trim();
  const seatMax = Number(elements["activity-seat-max"].value);
  const studentIdLength = Number(elements["activity-id-length"].value);
  if (!className || !title || !seatMax || !studentIdLength) return;

  setStatus(elements["activity-status"], "正在建立活動代碼…");
  try {
    let code = randomCode();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const snapshot = await getDoc(doc(db, "activities", code));
      if (!snapshot.exists()) break;
      code = randomCode();
    }
    await setDoc(doc(db, "activities", code), {
      className,
      title,
      seatMax,
      studentIdLength,
      isOpen: true,
      createdBy: state.user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    setStatus(elements["activity-status"], `已建立 ${className}，活動代碼：${code}`);
    elements["activity-class"].value = "";
  } catch (error) {
    setStatus(elements["activity-status"], "建立失敗，請檢查教師權限與網路連線。", true);
  }
}

function selectActivity(code) {
  const activity = state.activities.find((item) => item.code === code);
  if (!activity) return;
  state.selectedActivity = activity;
  renderActivities();
  renderSelectedActivity();
  subscribeResponses();
}

function renderSelectedActivity() {
  if (!state.selectedActivity) {
    elements["results-panel"].hidden = true;
    elements["empty-state"].hidden = false;
    return;
  }
  elements["results-panel"].hidden = false;
  elements["empty-state"].hidden = true;
  elements["selected-code"].textContent = `活動代碼 ${state.selectedActivity.code}`;
  elements["selected-title"].textContent = `${state.selectedActivity.className}｜${state.selectedActivity.title}`;
  elements["selected-meta"].textContent = `座號 1～${state.selectedActivity.seatMax}｜學號 ${state.selectedActivity.studentIdLength} 碼`;
  elements["toggle-activity"].textContent = state.selectedActivity.isOpen ? "關閉作答" : "重新開放";
  renderQuestions();
  renderResults();
}

function subscribeResponses() {
  if (state.stopResponses) state.stopResponses();
  state.responses = [];
  renderResults();
  const responsesRef = collection(db, "activities", state.selectedActivity.code, "responses");
  state.stopResponses = onSnapshot(responsesRef, (snapshot) => {
    state.responses = snapshot.docs.map((item) => {
      const response = { id: item.id, ...item.data() };
      if (response.state && typeof response.state === "object") {
        response.state = deserializeStateFromFirestore(response.state);
      }
      return response;
    });
    renderResults();
  }, () => setStatus(elements["activity-status"], "無法讀取學生作答，請檢查安全規則。", true));
}

function currentQuestion() {
  return QUESTIONS.find((item) => item.id === state.questionId) || QUESTIONS[0];
}

function renderQuestions() {
  elements["question-tabs"].innerHTML = "";
  QUESTIONS.forEach((question) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `question-tab${question.id === state.questionId ? " active" : ""}`;
    button.textContent = question.label;
    button.addEventListener("click", () => {
      state.questionId = question.id;
      renderQuestions();
      renderResults();
    });
    elements["question-tabs"].appendChild(button);
  });
}

function sortedResponses() {
  return [...state.responses].sort((a, b) => compareResponses(a, b, state.identityMode, state.selectedActivity?.code));
}

const FACE_COLORS = Object.freeze({
  navy: "#1d2a5a",
  pink: "#ff52b4",
  blue: "#006aa8",
  orange: "#d9531e",
  bg: "#ffffff",
  guide: "rgba(29, 42, 90, 0.16)"
});

function drawFaceCanvas(canvas, strokes, showGuide = true) {
  if (!canvas) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  const width = canvas.width;
  const height = canvas.height;
  context.clearRect(0, 0, width, height);
  context.fillStyle = FACE_COLORS.bg;
  context.fillRect(0, 0, width, height);

  if (showGuide) {
    context.save();
    context.strokeStyle = FACE_COLORS.guide;
    context.lineWidth = 3;
    context.setLineDash([8, 6]);
    context.beginPath();
    context.arc(width / 2, height / 2, 108, 0, Math.PI * 2);
    context.stroke();
    context.restore();
  }

  (strokes || []).forEach((stroke) => {
    if (!stroke.points || stroke.points.length === 0) return;
    context.save();
    context.strokeStyle = FACE_COLORS[stroke.colorKey] || FACE_COLORS.navy;
    context.lineWidth = stroke.width || 6;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(stroke.points[0][0], stroke.points[0][1]);
    if (stroke.points.length === 1) {
      context.lineTo(stroke.points[0][0] + 0.1, stroke.points[0][1] + 0.1);
    } else {
      stroke.points.slice(1).forEach((point) => context.lineTo(point[0], point[1]));
    }
    context.stroke();
    context.restore();
  });
}

function answerIdentity(record) {
  if (state.identityMode === "anonymous") return anonymousCode(record.response.id, state.selectedActivity?.code);
  const identity = `${record.response.className || state.selectedActivity?.className || ""}－${String(record.response.seatNo || "?").padStart(2, "0")}`;
  return record.response.identityActive === false ? `${identity}（已解除）` : identity;
}

function answerUpdatedTime(record) {
  return record.response.updatedAtClient
    ? new Date(record.response.updatedAtClient).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" })
    : "—";
}

async function releaseIdentityBinding(response) {
  if (!state.selectedActivity || !response) return;
  const ownerUid = String(response.ownerUid || response.id || "");
  const seatNo = String(response.seatNo || "");
  const studentId = String(response.studentId || "");
  if (!ownerUid || !seatNo || !studentId) {
    setStatus(elements["activity-status"], "這份作答缺少完整身分資料，無法解除綁定。", true);
    return;
  }
  const identityLabel = `${response.className || state.selectedActivity.className}－${seatNo}`;
  if (!window.confirm(`確定解除 ${identityLabel} 的座號與學號綁定嗎？既有答案會完整保留。`)) return;

  try {
    const batch = writeBatch(db);
    const common = {
      ownerUid,
      activityCode: state.selectedActivity.code,
      active: false,
      updatedAt: serverTimestamp(),
      releasedAt: serverTimestamp(),
      releasedBy: state.user.uid
    };
    batch.set(doc(db, "activities", state.selectedActivity.code, "identityClaims", `seat_${seatNo}`), {
      ...common,
      claimType: "seat",
      claimValue: seatNo
    }, { merge: true });
    batch.set(doc(db, "activities", state.selectedActivity.code, "identityClaims", `student_${studentId}`), {
      ...common,
      claimType: "studentId",
      claimValue: studentId
    }, { merge: true });
    batch.update(doc(db, "activities", state.selectedActivity.code, "responses", response.id), {
      identityActive: false,
      identityReleasedAt: serverTimestamp(),
      identityReleasedBy: state.user.uid
    });
    await batch.commit();
    setStatus(elements["activity-status"], `已解除 ${identityLabel} 的身分綁定；原有答案未刪除。`);
  } catch (error) {
    setStatus(elements["activity-status"], "無法解除身分綁定，請確認教師權限與安全規則。", true);
  }
}

function openFaceDialog(record) {
  const faceState = record.response.state || {};
  elements["face-dialog-title"].textContent = `${answerIdentity(record)}｜表情畫`;
  drawFaceCanvas(elements["face-dialog-canvas"], faceState.faceStrokes, faceState.showFaceGuide !== false);
  elements["face-dialog"].showModal();
}

function renderFaceAnswerGrid(answerRecords) {
  const grid = elements["face-answer-grid"];
  grid.replaceChildren();
  answerRecords.forEach((record) => {
    const faceState = record.response.state || {};
    const hasAnswer = (faceState.faceStrokes || []).length > 0;
    const card = document.createElement("article");
    card.className = `face-answer-card${hasAnswer ? "" : " unanswered"}`;

    const header = document.createElement("div");
    header.className = "face-answer-meta";
    const identity = document.createElement("strong");
    identity.textContent = answerIdentity(record);
    const updated = document.createElement("span");
    updated.textContent = answerUpdatedTime(record);
    header.append(identity);
    if (state.identityMode === "seat") header.append(updated);
    card.append(header);

    if (hasAnswer) {
      const previewButton = document.createElement("button");
      previewButton.className = "face-preview-button";
      previewButton.type = "button";
      previewButton.setAttribute("aria-label", `放大查看${answerIdentity(record)}的表情畫`);
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 320;
      previewButton.append(canvas);
      previewButton.addEventListener("click", () => openFaceDialog(record));
      card.append(previewButton);
      drawFaceCanvas(canvas, faceState.faceStrokes, faceState.showFaceGuide !== false);
    } else {
      const empty = document.createElement("div");
      empty.className = "face-unanswered";
      empty.textContent = "未作答";
      card.append(empty);
    }
    if (state.identityMode === "seat") {
      const releaseButton = document.createElement("button");
      releaseButton.className = "button identity-release-button";
      releaseButton.type = "button";
      releaseButton.textContent = "解除身分綁定";
      releaseButton.addEventListener("click", () => releaseIdentityBinding(record.response));
      card.append(releaseButton);
    }
    grid.append(card);
  });
}

function renderResults() {
  const question = currentQuestion();
  const responses = sortedResponses();
  const answerRecords = responses.map((response, index) => {
    const answerState = response.state || {};
    return {
      response,
      index,
      values: question.values(answerState).filter(Boolean),
      detail: question.detail(answerState)
    };
  });
  const answered = answerRecords.filter((record) => record.values.length > 0 && record.detail !== "未作答");
  const counts = new Map();
  answered.forEach((record) => record.values.forEach((value) => counts.set(value, (counts.get(value) || 0) + 1)));
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), "zh-Hant"));

  elements["response-count"].textContent = String(responses.length);
  elements["answered-count"].textContent = String(answered.length);
  elements["question-number"].textContent = question.label;
  elements["question-title"].textContent = question.title;
  elements["question-total"].textContent = `${answered.length} 份`;

  const latest = responses.map((item) => item.updatedAtClient).filter(Boolean).sort().at(-1);
  elements["last-updated"].textContent = latest ? new Date(latest).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" }) : "—";

  if (ranked.length === 0) {
    elements["question-chart"].innerHTML = '<div class="chart-empty">等待學生完成這一題…</div>';
  } else {
    const max = Math.max(...ranked.map((item) => item[1]), 1);
    elements["question-chart"].innerHTML = ranked.map(([label, count]) => {
      const percent = answered.length > 0 ? Math.round((count / answered.length) * 100) : 0;
      return `<div class="bar-row"><strong>${escapeHtml(label)}</strong><div class="bar-track"><div class="bar-fill" style="width:${Math.round((count / max) * 100)}%"></div></div><span class="bar-value">${count}｜${percent}%</span></div>`;
    }).join("");
  }

  const isFaceQuestion = question.id === "face";
  elements["answer-table-wrap"].hidden = isFaceQuestion;
  elements["face-answer-grid"].hidden = !isFaceQuestion;
  if (isFaceQuestion) {
    renderFaceAnswerGrid(answerRecords);
  } else {
    elements["answer-rows"].innerHTML = answerRecords.map((record) => {
      const updated = state.identityMode === "seat" ? answerUpdatedTime(record) : "";
      const action = state.identityMode === "seat"
        ? `<button class="button identity-release-button" type="button" data-release-response="${escapeHtml(record.response.id)}">解除身分綁定</button>`
        : "";
      return `<tr><td class="identity">${escapeHtml(answerIdentity(record))}</td><td>${escapeHtml(record.detail)}</td><td>${updated}</td><td>${action}</td></tr>`;
    }).join("");
  }
  elements["answers-panel"].hidden = state.contentMode === "chart";
  elements["answers-panel"].classList.toggle("anonymous-mode", state.identityMode === "anonymous");
  elements["identity-caption"].textContent = state.identityMode === "seat" ? "目前顯示班級座號" : "目前以匿名顯示";
}

async function toggleActivityOpen() {
  if (!state.selectedActivity) return;
  try {
    await updateDoc(doc(db, "activities", state.selectedActivity.code), {
      isOpen: !state.selectedActivity.isOpen,
      updatedAt: serverTimestamp()
    });
  } catch (error) {
    setStatus(elements["activity-status"], "無法更新活動狀態。", true);
  }
}

async function deleteSelectedActivity() {
  if (!state.selectedActivity) return;
  const label = `${state.selectedActivity.className}｜${state.selectedActivity.title}`;
  if (!window.confirm(`確定刪除「${label}」及全部學生作答嗎？此動作無法復原。`)) return;
  try {
    const responsesSnapshot = await getDocs(collection(db, "activities", state.selectedActivity.code, "responses"));
    const batch = writeBatch(db);
    responsesSnapshot.docs.forEach((item) => batch.delete(item.ref));
    batch.delete(doc(db, "activities", state.selectedActivity.code));
    await batch.commit();
    state.selectedActivity = null;
    state.responses = [];
    elements["results-panel"].hidden = true;
    elements["empty-state"].hidden = false;
    setStatus(elements["activity-status"], `已刪除 ${label}`);
  } catch (error) {
    setStatus(elements["activity-status"], "刪除失敗，請稍後再試。", true);
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

elements["google-login"].addEventListener("click", loginWithGoogle);
elements["copy-uid"].addEventListener("click", async () => navigator.clipboard.writeText(elements["teacher-uid"].textContent));
elements["retry-teacher"].addEventListener("click", () => state.user && checkTeacherAccess(state.user));
elements["pending-signout"].addEventListener("click", () => signOut(auth));
elements.signout.addEventListener("click", () => signOut(auth));
elements["activity-form"].addEventListener("submit", createActivity);
elements["copy-activity-code"].addEventListener("click", async () => state.selectedActivity && navigator.clipboard.writeText(state.selectedActivity.code));
elements["toggle-activity"].addEventListener("click", toggleActivityOpen);
elements["delete-activity"].addEventListener("click", deleteSelectedActivity);
elements["face-dialog-close"].addEventListener("click", () => elements["face-dialog"].close());
elements["answers-panel"].addEventListener("click", (event) => {
  const button = event.target.closest("[data-release-response]");
  if (!button) return;
  releaseIdentityBinding(state.responses.find((response) => response.id === button.dataset.releaseResponse));
});
document.querySelectorAll("[data-content-mode]").forEach((button) => button.addEventListener("click", () => {
  state.contentMode = button.dataset.contentMode;
  document.querySelectorAll("[data-content-mode]").forEach((item) => {
    const active = item.dataset.contentMode === state.contentMode;
    item.classList.toggle("active", active);
    item.setAttribute("aria-pressed", String(active));
  });
  renderResults();
}));
document.querySelectorAll("[data-identity-mode]").forEach((button) => button.addEventListener("click", () => {
  state.identityMode = button.dataset.identityMode;
  document.querySelectorAll("[data-identity-mode]").forEach((item) => {
    const active = item.dataset.identityMode === state.identityMode;
    item.classList.toggle("active", active);
    item.setAttribute("aria-pressed", String(active));
  });
  renderResults();
}));

onAuthStateChanged(auth, async (user) => {
  stopSubscriptions();
  state.user = user;
  state.activities = [];
  state.selectedActivity = null;
  state.responses = [];
  if (!user) {
    state.teacherReady = false;
    showOnly("login");
    return;
  }
  await checkTeacherAccess(user);
});

