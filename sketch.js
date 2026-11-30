"use strict";
/* =========================================================
   ROOMAKE — 룸메이트가 함께 생활하는 공간을 만들어 가는 청소 기록 웹앱
   index.html(마크업·CSS) + sketch.js(로직) 두 파일로 동작합니다.

   목차
   1. 설정 (Supabase · 트래킹 민감도)   7. 화면: 사용자 선택 · 홈
   2. 서비스 데이터                      8. 화면: 도구 · 거치 · 청소 중
   3. 유틸리티                           9. 카메라 · 청소 도구 트래킹
   4. 앱 상태 · 재전송 보관함            10. 화면: 결과 · 완료 · 리포트
   5. 공유 서버 (Supabase)               11. 화면: 캘린더
   6. 화면 전환 · 새로고침               12. 앱 시작 · 전역 이벤트
   ========================================================= */

/* ── 1. 설정 ─────────────────────────────────────────────
   모든 기기가 이 Supabase 프로젝트의 공개 시연용(demo) 데이터를 함께 씁니다.
   ⚠ service_role 키, secret 키("sb_secret_…")는 절대 넣지 마세요. */
const SUPABASE_URL = "https://cfqcbzwspvndbzncwznb.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_Djx5rYy9KTjg5s4Nxvpm-w_nRcYI3pp";
const PHOTO_BUCKET = "cleaning-photos";
const DB_TABLE = "cleanings";
const GOAL_TABLE = "goal_photos";
const SPACE = "demo"; // 사진 경로도 demo/ 로 시작
const POLL_MS = 15000; // 기록을 기다리는 화면에서 서버의 새 기록을 확인하는 간격

/* 트래킹 설정 — 카메라 트래킹은 이곳 숫자만 바꾸면 됩니다. (px는 분석 이미지 기준)
   · 도구를 자주 놓치면: MATCH_OK ↓, SEARCH ↑   · 다른 물체로 옮겨 가면: MATCH_OK ↑
   · 작은 동작도 세려면: MIN_TRAVEL ↓            · 떨림까지 세면: MIN_TRAVEL ↑ */
const TRACK = {
  ANALYSIS_SIZE: 240, // 분석용으로 줄인 카메라 이미지의 긴 변(px). 영상 전체를 비율 그대로 줄여 분석
  ANALYSIS_MS: 66, // 분석 간격(ms) — 약 15fps
  PATCH: 9, // 터치한 곳에서 기억하는 도구 모양의 반지름(px) → 19×19
  SEARCH: 22, // 한 프레임 사이에 도구를 찾는 범위(px)
  MATCH_OK: 0.6, // 기억한 도구 모양과의 일치도(0~1)가 이 이상이어야 '도구를 찾음'
  MATCH_REACQUIRE: 0.7, // 놓친 뒤 다시 찾을 때는 더 엄격하게
  LOST_FRAMES: 5, // 일치하는 곳을 이만큼 연속으로 못 찾으면 '놓침' (약 0.3초)
  REACQUIRE_MS: 2000, // 놓친 뒤 이 시간 동안은 마지막 위치 주변에서 다시 찾아봄 → 그 뒤엔 다시 터치 안내
  UPDATE_SCORE: 0.85, // 일치도가 이 이상일 때만 도구 모양을 조금씩 갱신(멀어지며 작아지는 변화 반영)
  UPDATE_RATE: 0.1,
  SHAKE_PX: 4, // 배경이 한 프레임에 이 이상 움직이면 카메라 흔들림 → 그 순간은 세지 않음
  MIN_TRAVEL: 0.06, // 위 또는 아래로 최소 이만큼(분석 이미지 높이 대비) 움직여야 유효한 이동
  VERTICAL_RATIO: 1.2, // 세로 이동이 가로 이동의 이 배수 이상일 때만 위아래 이동으로 인정 (좌우 이동 제외)
  MIN_STROKE_MS: 150, // 한 번의 위/아래 이동이 이보다 빠르면 튐으로 보고 무시
  MAX_STROKE_MS: 3000, // 한 번의 위/아래 이동이 이보다 오래 걸리면 무효
  ACTIVE_MS: 3000, // 마지막 1회 이후 이 시간까지를 '청소 중'으로 보고 반복 동작 시간에 더함
  RECOGNIZE_MS: 10000, // 반복 동작이 누적 10초 이상이면 '청소 동작 인식됨'
  TRAIL_MS: 500, // 화면에 그리는 이동 경로 길이(ms)
};

/* ── 2. 서비스 데이터 ───────────────────────────────────── */
const USERS = ["seohyun", "yookyung"];
const PEOPLE = { seohyun: "서현", yookyung: "유경" };
// cx: 원본 이미지 속 인물의 가로 중심(카드 가운데 정렬용) / hx·hy: 프로필 원 안의 얼굴 중심
const PERSON = {
  seohyun: { color: "#E5895B", art: "short_hair", cx: 0.39, hx: 0.39, hy: 0.4 },
  yookyung: { color: "#5A8BDB", art: "long_hair", cx: 0.58, hx: 0.58, hy: 0.4 },
};
const ZONES = [
  { id: "drawer", name: "서랍 밑", photo: "assets/drawer.jpg" },
  { id: "door", name: "문 뒤", photo: "assets/door.jpg" },
  { id: "bathroom", name: "화장실", photo: "assets/bathroom.jpg" },
  { id: "desk", name: "책상 위", photo: "assets/desk.jpg" },
];
const TOOLS = [
  { id: "밀대", hint: "바닥 먼지·머리카락", art: "mop" },
  { id: "물기제거 스퀴지", hint: "타일 바닥의 물기", art: "squeegee" },
];
// 0=일 1=월 … 6=토 (한국 시간 기준)
const SCHEDULE = { 1: "seohyun", 2: "yookyung", 4: "yookyung", 6: "seohyun" };
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

/* ── 3. 유틸리티 ───────────────────────────────────────── */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const esc = (value = "") =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// 마지막으로 고른 사용자만 기억 (청소 기록은 서버에 저장)
const store = {
  get(key) { try { return localStorage.getItem(key) || ""; } catch { return ""; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* 사생활 보호 모드 */ } },
};

// 날짜는 모두 한국 시간 기준 "YYYY-MM-DD" 문자열로 다룹니다.
function todayKey() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function keyDate(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
}
function addDays(key, n) {
  const d = keyDate(key);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function addMonths(ym, n) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1, 12)).toISOString().slice(0, 7);
}
const weekdayOf = (key) => keyDate(key).getUTCDay();
const ownerOn = (key) => SCHEDULE[weekdayOf(key)] || "";
function longDate(key) {
  const d = keyDate(key);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${WEEK[d.getUTCDay()]}요일`;
}
function shortDate(key) {
  const d = keyDate(key);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${WEEK[d.getUTCDay()]})`;
}
function monthTitle(ym) {
  const [y, m] = ym.split("-").map(Number);
  return `${y}년 ${m}월`;
}
function clock(iso) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}
function fmtDur(sec = 0) {
  const s = Math.max(0, Math.round(sec || 0));
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60), r = s % 60;
  if (m < 60) return r ? `${m}분 ${r}초` : `${m}분`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분`;
}
function fmtClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
// fromKey 다음 날부터 7일 안에서 조건에 맞는 첫 청소일
function nextDay(fromKey, match) {
  for (let i = 1; i <= 7; i++) {
    const k = addDays(fromKey, i);
    if (match(ownerOn(k))) return k;
  }
  return "";
}
// 받침에 따라 조사 고르기 (서랍 밑은 / 문 뒤는)
function hasBatchim(word) {
  const c = word.charCodeAt(word.length - 1);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
}
const topic = (w) => w + (hasBatchim(w) ? "은" : "는");
const partnerOf = (user) => (user === "seohyun" ? "yookyung" : "seohyun");
const zoneById = (id) => ZONES.find((z) => z.id === id);
const userKey = (v) => (USERS.includes(v) ? v : USERS.find((k) => PEOPLE[k] === v) || v);

const ICON = {
  back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>`,
  left: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 6l-6 6 6 6"/></svg>`,
  right: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 6l6 6-6 6"/></svg>`,
  down: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10l5 5 5-5"/></svg>`,
  cal: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
  arrows: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/></svg>`,
  refresh: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 3.5h4M6.5 7l.9 12a2 2 0 0 0 2 1.8h5.2a2 2 0 0 0 2-1.8l.9-12M10 11v6M14 11v6"/></svg>`,
};
// 청소 도구 일러스트 — 캐릭터와 같은 2톤(회색/초록) 플랫 스타일
const TOOL_ART = {
  mop: `<svg viewBox="0 0 120 120" aria-hidden="true">
    <path class="s" d="M86 12 L58 84" stroke-width="6"/>
    <rect class="ms" x="80" y="8" width="13" height="28" rx="6.5" stroke-width="3" transform="rotate(21.3 86.5 22)"/>
    <rect class="d" x="51" y="80" width="14" height="11" rx="3"/>
    <rect class="ms" x="18" y="88" width="80" height="13" rx="6" stroke-width="3"/>
    <rect class="d" x="21" y="101" width="74" height="9" rx="4"/>
    <path class="w" d="M30 92.5 h22 a2 2 0 0 1 0 4 h-22 a2 2 0 0 1 0 -4z" opacity=".85"/>
  </svg>`,
  squeegee: `<svg viewBox="0 0 120 120" aria-hidden="true"><g transform="rotate(-14 60 62)">
    <path class="s" d="M60 16 V80" stroke-width="6"/>
    <rect class="ms" x="52.5" y="8" width="15" height="32" rx="7.5" stroke-width="3"/>
    <rect class="ms" x="20" y="76" width="80" height="15" rx="5" stroke-width="3"/>
    <rect class="d" x="16" y="92" width="88" height="8" rx="3"/>
    <path class="w" d="M30 81 h24 a2 2 0 0 1 0 4 h-24 a2 2 0 0 1 0 -4z" opacity=".85"/>
  </g>
  <path class="m" d="M96 104 q4 6 0 9 q-4 -3 0 -9z"/><path class="m" d="M106 96 q3 4.5 0 6.8 q-3 -2.3 0 -6.8z"/></svg>`,
};

/* ROOMAKE 워드마크 — 가운데 'OO'는 겹쳐진 두 고리: 두 룸메이트와, 겹친 부분(연한 초록)은 함께 쓰는 공간 */
let wordmarkId = 0;
function wordmark(size = "") {
  const id = `wm-${++wordmarkId}`;
  return `<span class="wordmark ${size}" role="img" aria-label="ROOMAKE"><span aria-hidden="true">R</span><svg class="wm-oo" viewBox="0 0 150 100" aria-hidden="true">
    <clipPath id="${id}"><circle cx="50" cy="50" r="43"/></clipPath>
    <circle cx="100" cy="50" r="43" fill="var(--green-tint)" clip-path="url(#${id})"/>
    <circle cx="50" cy="50" r="43" fill="none" stroke="currentColor" stroke-width="14"/>
    <circle cx="100" cy="50" r="43" fill="none" stroke="var(--green)" stroke-width="14"/>
  </svg><span aria-hidden="true">MAKE</span></span>`;
}

const stage = $("#stage");
const toastEl = $("#toast");
function toast(message, ms = 2800) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => toastEl.classList.remove("show"), ms);
}

/* ── 4. 앱 상태 · 재전송 보관함 ─────────────────────────── */
const app = {
  cloud: null, // Supabase 클라이언트
  conn: { state: "connecting", detail: "", hint: "" }, // connecting · online · error
  sig: "", // 마지막으로 불러온 서버 기록의 요약(변경 확인용)
  fullAt: 0, // 마지막 전체 조회 시각 (사진 링크 만료 전 다시 조회)
  checkedAt: 0, // 마지막 변경 확인 시각
  records: [], // 서버 기록 + 서버 저장에 실패해 재전송을 기다리는 기록
  goals: {}, // 구역별 목표 사진 (서명 URL)
  user: "",
  pendingUser: userKey(store.get("cleaning-user")),
  page: "", params: {}, back: null,
  selectedZone: null, zone: null, tool: "",
  stream: null, wakeLock: null, run: null, tracker: null, p5: null, resizeObs: null,
  calMonth: todayKey().slice(0, 7),
  selDay: todayKey(),
  compareMode: "before-after",
  lastProgress: 0,
  justDone: null,
};

// 서버 저장에 실패한 기록만 이 기기(IndexedDB)에 잠시 보관했다가 다시 보냅니다.
const pending = {
  db: null,
  open() {
    return new Promise((resolve) => {
      try {
        const request = indexedDB.open("hair-cleaning-v1", 2);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains("records")) db.createObjectStore("records", { keyPath: "id" });
          if (db.objectStoreNames.contains("goals")) db.deleteObjectStore("goals"); // 예전 로컬 저장 방식 정리
        };
        request.onsuccess = () => { this.db = request.result; resolve(); };
        request.onerror = () => resolve(); // 보관함을 못 열어도 서버 기능은 그대로 동작
      } catch { resolve(); }
    });
  },
  run(mode, action) {
    if (!this.db) return Promise.resolve(mode === "readonly" ? [] : undefined);
    return new Promise((resolve, reject) => {
      const request = action(this.db.transaction("records", mode).objectStore("records"));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },
  all() { return this.run("readonly", (s) => s.getAll()).then((list) => list.filter((r) => r.cloudId && r.syncError)); },
  put(record) { return this.run("readwrite", (s) => s.put(record)); },
  remove(id) { return this.run("readwrite", (s) => s.delete(id)); },
};

/* 기록 조회 도우미 — 보내기 전 기록은 본인 화면에서만, 보낸 기록은 상대방 화면에서도 보입니다. */
const sortRecords = (list) => list.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
const visibleRecords = () => app.records.filter((r) => r.endedAt && (r.user === app.user || r.shared));
function latestByZone(records) {
  const map = {};
  for (const r of records) if (!map[r.zoneId] || String(r.startedAt) > String(map[r.zoneId].startedAt)) map[r.zoneId] = r;
  return map;
}
function dayInfo(key) {
  const records = visibleRecords().filter((r) => r.date === key);
  const byZone = latestByZone(records);
  const latest = Object.values(byZone);
  return {
    key,
    owner: ownerOn(key),
    records,
    byZone,
    done: latest.length,
    sharedCount: latest.filter((r) => r.shared).length,
  };
}
function todayState() {
  const today = todayKey();
  const owner = ownerOn(today);
  const isCleaner = Boolean(owner) && owner === app.user;
  const recs = app.records.filter((r) => r.endedAt && r.date === today && r.user === owner && (isCleaner || r.shared));
  const byZone = latestByZone(recs);
  const latest = Object.values(byZone);
  const done = latest.length;
  const unshared = latest.filter((r) => !r.shared);
  return {
    today, owner, isCleaner, recs, byZone, done, unshared,
    complete: done === ZONES.length,
    partner: owner ? partnerOf(owner) : "",
    allShared: done > 0 && unshared.length === 0,
    anyShared: latest.some((r) => r.shared),
    canClean: isCleaner && isOnline(),
  };
}
function previousRecord(record) {
  return visibleRecords()
    .filter((r) => r.zoneId === record.zoneId && r.id !== record.id && String(r.startedAt) < String(record.startedAt))
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))[0];
}
const photo = (r, kind) => r[`${kind}Url`] || r[`${kind}DataUrl`] || "";
const goalFor = (zoneId) => app.goals[zoneId] || zoneById(zoneId)?.photo || "";

/* ── 5. 공유 서버 (Supabase) ──────────────────────────────
   연결 상태: connecting(연결 중) · online(연결 완료, 이때만 저장·공유) · error(실패 원인 안내)
   서버에 저장되지 않으면 성공한 것처럼 보이지 않습니다. */
const isOnline = () => Boolean(app.cloud && app.conn.state === "online");
function setConn(state, detail = "", hint = "") {
  app.conn = { state, detail, hint };
  if (state === "error") console.error("[공유 서버] 연결 실패:", detail, hint);
}
// 설정값 문제를 서버에 묻기 전에 확인 (비밀 키가 들어가면 연결 거부)
function configProblem() {
  const url = SUPABASE_URL.trim(), key = SUPABASE_ANON_KEY.trim();
  if (!url || !key) return ["Project URL 또는 공개 키가 비어 있어요.", "sketch.js 맨 위의 SUPABASE_URL과 SUPABASE_ANON_KEY를 채워 주세요."];
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/?$/i.test(url)) return [`Project URL 형식이 올바르지 않아요: ${url}`, "https://프로젝트ID.supabase.co 형태로 넣어 주세요."];
  let role = "";
  try { if (key.startsWith("eyJ")) role = JSON.parse(atob(key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role; } catch { /* 형식 확인은 서버가 */ }
  if (/^sb_secret_/i.test(key) || role === "service_role") return ["비밀 키가 들어 있어요.", "비밀 키는 웹페이지에 넣으면 안 돼요. Supabase에서 폐기하고 publishable 키를 넣어 주세요."];
  if (!window.supabase?.createClient) return ["Supabase 라이브러리를 불러오지 못했어요.", "인터넷 연결을 확인한 뒤 새로고침해 주세요."];
  return null;
}
// Supabase 오류를 원인과 해결 방법이 보이는 한국어 안내로 바꿉니다.
const ERROR_RULES = [
  [/invalid api key|no api key|invalid_api_key|unregistered api key/i, "공개 키가 올바르지 않아요.", "sketch.js의 SUPABASE_ANON_KEY를 확인해 주세요."],
  [/서버 응답 시간 초과|timeout/i, "서버 응답이 너무 늦어요.", "인터넷 연결을 확인하고 다시 시도해 주세요."],
  [/failed to fetch|networkerror|load failed|network request failed/i, "서버에 접속하지 못했어요.", "인터넷 연결과 Supabase 프로젝트 상태(일시 중지 여부)를 확인해 주세요."],
  [/could not find the (table|relation)|relation .* does not exist|PGRST205|42P01/i, "데이터베이스 테이블이 없어요.", "SQL Editor에서 supabase-schema.sql을 실행했는지 확인해 주세요."],
  [/could not find the function|PGRST202|42883/i, "서버 함수가 없어요.", "안내받은 추가 SQL을 SQL Editor에서 실행해 주세요."],
  [/column .* does not exist|PGRST204|42703/i, "데이터베이스 구조가 최신이 아니에요.", "supabase-schema.sql을 SQL Editor에서 다시 실행해 주세요."],
  [/bucket not found/i, "사진 저장소(cleaning-photos)가 없어요.", "supabase-schema.sql의 저장소 부분까지 실행됐는지 확인해 주세요."],
  [/row-level security|violates row-level|permission denied|42501|unauthorized|403/i, "서버 접근 권한 때문에 거절됐어요.", "supabase-schema.sql을 실행했는지 확인해 주세요."],
  [/already exists|duplicate|23505|409/i, "이미 같은 기록이나 파일이 있어요.", "새로고침한 뒤 다시 시도해 주세요."],
];
function explainError(error) {
  const msg = String(error?.message || error || "알 수 없는 오류");
  const code = String(error?.code || error?.error_code || "");
  const probe = `${code} ${msg} ${error?.status || error?.statusCode || ""}`;
  const hit = ERROR_RULES.find(([re]) => re.test(probe));
  return hit ? { detail: hit[1], hint: hit[2] } : { detail: msg, hint: "" };
}
const errText = (error) => {
  const e = explainError(error);
  return e.hint ? `${e.detail} ${e.hint}` : e.detail;
};
function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("서버 응답 시간 초과")), ms); }),
  ]).finally(() => clearTimeout(timer));
}

// 서버 연결 → 최신 기록 불러오기. 동시에 여러 번 불려도 한 번만 연결합니다.
function connectCloud() {
  if (!app.connecting) app.connecting = connectOnce().finally(() => { app.connecting = null; });
  return app.connecting;
}
async function connectOnce() {
  const problem = configProblem();
  if (problem) { setConn("error", ...problem); return; }
  setConn("connecting");
  try {
    app.cloud ||= window.supabase.createClient(SUPABASE_URL.trim(), SUPABASE_ANON_KEY.trim(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    await withTimeout(refreshCloud(), 25000); // 응답이 없으면 '연결 중'에 멈추지 않고 실패로 처리
    setConn("online");
  } catch (error) {
    const e = explainError(error);
    setConn("error", e.detail, e.hint);
  }
}
async function signedUrls(paths) {
  const list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return {};
  const { data, error } = await app.cloud.storage.from(PHOTO_BUCKET).createSignedUrls(list, 3600);
  if (error) throw error;
  return Object.fromEntries(data.filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
}
const recordFromRow = (row, urls) => ({
  id: row.id,
  cloudId: row.id,
  date: row.cleaning_day,
  user: userKey(row.cleaner_name),
  zoneId: row.zone_id,
  zoneName: row.zone_name,
  tool: row.tool,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  durationSec: row.duration_seconds,
  strokes: row.stroke_count,
  activeSec: row.active_seconds,
  trackingStatus: row.tracking_status,
  shared: row.shared,
  sharedAt: row.shared_at,
  beforeUrl: urls[row.before_path] || "",
  afterUrl: urls[row.after_path] || "",
});
const signature = (rows, goals) =>
  rows.map((r) => `${r.id}:${r.shared ? 1 : 0}`).sort().join(",") + "|" + goals.map((g) => `${g.zone_id}:${g.updated_at}`).sort().join(",");

// 서버의 최신 기록 전체 + 재전송 대기 기록을 불러옵니다.
async function refreshCloud() {
  const [rowsResult, goalsResult, waiting] = await Promise.all([
    app.cloud.from(DB_TABLE).select("*").not("ended_at", "is", null).order("started_at", { ascending: false }),
    app.cloud.from(GOAL_TABLE).select("zone_id,photo_path,updated_at"),
    pending.all(),
  ]);
  if (rowsResult.error) throw rowsResult.error;
  if (goalsResult.error) throw goalsResult.error;
  const rows = rowsResult.data, goals = goalsResult.data;
  const urls = await signedUrls([...rows.flatMap((r) => [r.before_path, r.after_path]), ...goals.map((g) => g.photo_path)]);
  const remote = rows.map((row) => recordFromRow(row, urls));
  const remoteIds = new Set(remote.map((r) => r.id));
  app.records = sortRecords([...remote, ...waiting.filter((r) => !remoteIds.has(r.id))]);
  app.goals = {};
  for (const g of goals) if (urls[g.photo_path]) app.goals[g.zone_id] = urls[g.photo_path];
  app.sig = signature(rows, goals);
  app.fullAt = app.checkedAt = Date.now();
}
// 가벼운 변경 확인: id·공유 여부만 받아 보고, 달라졌거나 사진 링크가 만료되기 전일 때만 전체를 다시 불러옵니다.
async function checkCloudChanges() {
  const [{ data, error }, { data: goals, error: goalError }] = await Promise.all([
    app.cloud.from(DB_TABLE).select("id,shared").not("ended_at", "is", null),
    app.cloud.from(GOAL_TABLE).select("zone_id,updated_at"),
  ]);
  if (error || goalError) throw error || goalError;
  app.checkedAt = Date.now();
  if (signature(data, goals) === app.sig && Date.now() - app.fullAt < 45 * 60 * 1000) return false;
  await refreshCloud();
  return true;
}
async function uploadPhoto(path, blob, upsert = false) {
  const { error } = await app.cloud.storage.from(PHOTO_BUCKET).upload(path, blob, { upsert, contentType: "image/jpeg" });
  // 재전송 중 이미 올라간 사진이면 그대로 사용
  if (error && !(!upsert && /already exists|duplicate|409/i.test(`${error.message} ${error.statusCode || ""}`))) throw error;
  return path;
}
async function saveGoal(zoneId, blob) {
  if (!isOnline()) throw new Error("공유 서버에 연결되어 있지 않아요.");
  const path = `${SPACE}/goals/${zoneId}.jpg`;
  await uploadPhoto(path, blob, true);
  const { error } = await app.cloud.from(GOAL_TABLE).upsert(
    { zone_id: zoneId, photo_path: path, updated_at: new Date().toISOString() },
    { onConflict: "space,zone_id" },
  );
  if (error) throw error;
  const urls = await signedUrls([path]);
  if (urls[path]) app.goals[zoneId] = urls[path];
}

/* 청소 기록 시작 → (청소) → 종료 저장. 시작 시각·날짜는 서버가 정합니다. */
async function beginRun(before) {
  if (!isOnline()) throw new Error("공유 서버에 연결되지 않아 청소를 시작할 수 없어요.");
  const run = {
    user: app.user, zoneId: app.zone.id, zoneName: app.zone.name, tool: app.tool,
    beforeDataUrl: before.dataUrl, afterDataUrl: "", strokes: 0, activeSec: 0, shared: false,
  };
  const { data, error } = await app.cloud
    .from(DB_TABLE)
    .insert({ zone_id: run.zoneId, zone_name: run.zoneName, tool: run.tool, cleaner_name: PEOPLE[run.user] })
    .select("id,cleaning_day")
    .single();
  if (error) throw error;
  Object.assign(run, { id: data.id, cloudId: data.id, date: data.cleaning_day });
  app.run = run; // 아래 단계가 실패해도 cancelRun이 서버의 임시 기록을 지울 수 있게
  run.beforePath = await uploadPhoto(`${SPACE}/${data.id}/before.jpg`, before.blob);
  const { data: startedAt, error: beginError } = await app.cloud.rpc("begin_cleaning", { p_id: run.id });
  if (beginError) throw beginError;
  run.startedAt = startedAt;
  run.startMono = performance.now();
}
// 끝나지 않은 청소를 취소하면 서버의 임시 기록과 사진을 지웁니다.
async function cancelRun() {
  const run = app.run;
  app.run = null;
  stopCamera();
  if (!run?.cloudId || !app.cloud) return;
  try {
    if (run.beforePath) await app.cloud.storage.from(PHOTO_BUCKET).remove([run.beforePath]);
    const { error } = await app.cloud.from(DB_TABLE).delete().eq("id", run.id);
    if (error) throw error;
  } catch (error) {
    console.warn("[공유 서버] 임시 기록 정리 실패", error);
  }
}
async function saveRun(run, after) {
  const tracker = app.tracker;
  stopCamera();
  run.afterDataUrl = after.dataUrl;
  run.endedAt = new Date().toISOString();
  run.durationSec = Math.max(0, Math.round((run.endMono - run.startMono) / 1000));
  run.strokes = tracker ? tracker.count : 0;
  run.activeSec = tracker ? Math.round(tracker.activeMs / 1000) : 0;
  run.trackingStatus = !tracker ? "트래킹을 실행하지 못함"
    : tracker.activeMs >= TRACK.RECOGNIZE_MS ? "청소 동작 인식됨"
      : run.strokes > 0 ? "청소 동작 일부 감지" : "위아래 왕복 동작이 감지되지 않음";
  const { startMono, endMono, finishing, ...record } = run;
  try {
    await finishOnServer(record, after.blob);
    toast("공유 서버에 청소 기록과 사진을 저장했어요.");
  } catch (error) {
    // 실패하면 이 기기에 보관해 두고 결과 화면에서 다시 보낼 수 있게 합니다.
    record.syncError = errText(error);
    console.error("[공유 서버] 청소 기록 저장 실패", error);
    toast("공유 서버 저장에 실패했어요. 결과 화면에서 다시 시도할 수 있어요.", 4200);
    await pending.put(record).catch(() => {});
  }
  app.records = sortRecords([record, ...app.records.filter((r) => r.id !== record.id)]);
  app.run = null;
  app.justDone = record.zoneId;
  app.selectedZone = null;
  return record;
}
// 청소 후 사진 업로드 + 서버 검증 함수(finish_cleaning). 둘 다 성공해야 '서버 저장 완료'입니다.
async function finishOnServer(record, afterBlob) {
  if (!isOnline()) throw new Error("공유 서버에 연결되어 있지 않아요.");
  const blob = afterBlob || (await (await fetch(record.afterDataUrl)).blob());
  const afterPath = await uploadPhoto(`${SPACE}/${record.id}/after.jpg`, blob);
  const { error } = await app.cloud.rpc("finish_cleaning", {
    p_id: record.id,
    p_after_path: afterPath,
    p_stroke_count: record.strokes,
    p_tracking_status: record.trackingStatus,
    p_elapsed_seconds: record.durationSec,
    p_active_seconds: record.activeSec,
  });
  if (error) throw error;
  delete record.syncError;
}
async function retrySync(record) {
  await finishOnServer(record);
  await pending.remove(record.id).catch(() => {});
  await refreshCloud();
}

/* 기록 보내기 — 서버에 공유 상태가 실제로 반영된 것을 다시 읽어 확인한 뒤에만 '공유 완료'
   한 구역: share_cleaning(기록 id) / 그날 남은 기록 모두: share_cleaning_day(날짜, 이름)
   기록을 새로 만들지 않고 공유 여부만 바꾸므로 여러 번 보내도 중복되지 않습니다. */
async function shareRecord(record) {
  if (!isOnline()) throw new Error("공유 서버에 연결되어 있지 않아요.");
  const { error } = await app.cloud.rpc("share_cleaning", { p_id: record.id });
  if (error) throw error;
  await refreshCloud();
  if (!app.records.find((r) => r.id === record.id)?.shared) throw new Error("서버에서 공유 상태를 확인하지 못했어요.");
}
/* 기록 삭제 — 오늘 이 사람이 이 구역에 남긴 기록(보낸 기록 포함)과 그 사진만 지웁니다.
   다른 구역·이전 날짜 기록·목표 사진은 지우지 않으며, 서버 함수(delete_cleaning)도 오늘 기록만 지우도록 막혀 있습니다.
   다른 기기는 자동 동기화(변경 확인)로 같은 결과를 받습니다. */
async function deleteRecord(record) {
  if (!isOnline()) throw new Error("공유 서버에 연결되어 있지 않아요.");
  const group = app.records.filter((x) => x.user === record.user && x.zoneId === record.zoneId && x.date === record.date);
  const paths = group.flatMap((x) => [`${SPACE}/${x.id}/before.jpg`, `${SPACE}/${x.id}/after.jpg`]);
  const { error: photoError } = await app.cloud.storage.from(PHOTO_BUCKET).remove(paths);
  if (photoError) console.warn("[공유 서버] 사진 삭제 실패", photoError); // 기록이 지워지면 사진도 앱에서 보이지 않음
  const { error } = await app.cloud.rpc("delete_cleaning", { p_id: record.id });
  if (error) throw error;
  await Promise.all(group.map((x) => pending.remove(x.id).catch(() => {})));
  await refreshCloud();
  if (app.records.some((x) => group.some((g) => g.id === x.id))) throw new Error("서버에서 삭제를 확인하지 못했어요.");
}
async function shareDay(day, user) {
  if (!isOnline()) throw new Error("공유 서버에 연결되어 있지 않아요.");
  const { error } = await app.cloud.rpc("share_cleaning_day", { p_day: day, p_name: PEOPLE[user] });
  if (error) throw error;
  await refreshCloud();
  if (todayState().unshared.length) throw new Error("서버에서 공유 상태를 확인하지 못했어요.");
}

/* ── 6. 화면 전환 · 새로고침 ──────────────────────────────
   go(페이지, 매개변수, 방향)  방향: 1=다음(오른쪽에서), -1=이전(왼쪽에서), 0=제자리 페이드, null=애니메이션 없음 */
const PAGES = {};
const LIVE_PAGES = ["home", "calendar", "report"]; // 상대방 기록을 기다리는 화면 → 자동으로 새 기록 확인
let navLock = false;
const NAV_MS = 300;
const currentPage = () => [...stage.children].find((c) => c.classList.contains("page") && !c.classList.contains("leaving"));
function pageMarkup(view) {
  return (view.bar || "") + `<div class="body">${view.html}</div>` + (view.foot ? `<footer class="foot">${view.foot}</footer>` : "");
}
function go(name, params = {}, dir = 1) {
  if (navLock) { setTimeout(() => go(name, params, dir), 60); return; }
  if (!["setup", "camera"].includes(name)) stopCamera();
  const view = PAGES[name](params);
  if (!view) return;
  const el = document.createElement("section");
  el.className = `page page-${name} ${view.cls || ""}`;
  el.innerHTML = pageMarkup(view);
  el.view = view;
  el.addEventListener("click", (event) => onAction(event, el));
  const old = currentPage();
  Object.assign(app, { page: name, params, back: view.back || null });
  if (dir === -1) el.classList.add("no-rise");
  stage.append(el);
  if (old && dir !== null) {
    const kind = dir > 0 ? "fwd" : dir < 0 ? "back" : "fade";
    navLock = true;
    old.classList.add("leaving", `out-${kind}`);
    el.classList.add(`in-${kind}`);
    setTimeout(() => { old.remove(); el.classList.remove(`in-${kind}`); navLock = false; }, kind === "fade" ? 240 : NAV_MS + 20);
  } else if (old) old.remove();
  view.mount?.(el);
  // 다른 화면에서 돌아왔을 때도 서버의 새 기록을 확인
  if (LIVE_PAGES.includes(name) && Date.now() - app.checkedAt > 5000) setTimeout(() => pollCloud(), NAV_MS + 80);
}
const rerender = () => go(app.page, app.params, 0);
// 같은 화면의 내용만 새 데이터로 바꿉니다 (깜빡임·처음 화면 이동·스크롤 초기화 없음)
function softRefresh() {
  const el = currentPage();
  if (!el || navLock || !PAGES[app.page]) return;
  const view = PAGES[app.page](app.params);
  if (!view) return;
  const scroll = el.scrollTop;
  el.classList.add("no-rise");
  el.innerHTML = pageMarkup(view);
  el.view = view;
  el.scrollTop = scroll;
  app.back = view.back || null;
  view.mount?.(el);
}
const COMMON = {
  back: () => app.back?.(),
  switch: () => { app.pendingUser = app.user; go("welcome", {}, -1); },
  calendar: () => go("calendar"),
  conn: async () => {
    if (app.conn.state === "online") toast("공유 서버에 연결되어 있어요. 이 링크의 기록과 사진은 링크를 아는 누구나 볼 수 있는 공개 시연용이에요.", 4200);
    else if (app.conn.state === "error") {
      toast("공유 서버에 다시 연결하는 중…");
      await connectCloud();
      softRefresh();
      toast(isOnline() ? "공유 서버에 연결했어요." : `연결 실패: ${app.conn.detail} ${app.conn.hint}`, 4200);
    }
  },
};
function onAction(event, el) {
  const target = event.target.closest("[data-act]");
  if (!target || !el.contains(target)) return;
  if (navLock || el.classList.contains("leaving") || target.disabled) return;
  const fn = el.view.actions?.[target.dataset.act] || COMMON[target.dataset.act];
  if (fn) fn(target, event, el);
}
// 터치 피드백: 누르는 동안 살짝 축소
let pressed = null;
const release = () => { pressed?.classList.remove("is-pressed"); pressed = null; };
document.addEventListener("pointerdown", (event) => {
  const t = event.target.closest(".tap");
  if (!t || t.disabled) return;
  pressed = t;
  t.classList.add("is-pressed");
}, { passive: true });
["pointerup", "pointercancel", "dragstart"].forEach((type) => document.addEventListener(type, release, { passive: true }));
document.addEventListener("pointermove", (event) => {
  if (pressed && !pressed.contains(document.elementFromPoint(event.clientX, event.clientY))) release();
}, { passive: true });

/* 화면 조각 */
function bar({ start = "", center = "", end = "" } = {}) {
  return `<header class="bar"><div class="bar-side">${start}</div><div class="bar-center">${center}</div><div class="bar-side end">${end}</div></header>`;
}
const backBtn = () => `<button class="icon-btn tap" data-act="back" aria-label="뒤로 가기">${ICON.back}</button>`;
const calBtn = () => `<button class="icon-btn tap" data-act="calendar" aria-label="청소 캘린더">${ICON.cal}</button>`;
// 간단한 확인 팝업 (새 화면 없이 현재 화면 위에 표시). 선택 결과를 true/false로 돌려줍니다.
function confirmDialog({ title, text, ok }) {
  return new Promise((resolve) => {
    const box = document.createElement("div");
    box.className = "dialog";
    box.innerHTML = `<div class="dialog-box" role="alertdialog" aria-modal="true" aria-label="${esc(title)}">
      <p class="dialog-title">${esc(title)}</p><p class="dialog-text">${esc(text)}</p>
      <div class="dialog-actions"><button class="btn soft tap" data-answer="no">취소</button><button class="btn danger tap" data-answer="yes">${esc(ok)}</button></div></div>`;
    const close = (answer) => {
      box.classList.add("out");
      setTimeout(() => box.remove(), 180);
      resolve(answer);
    };
    box.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-answer]");
      if (btn) close(btn.dataset.answer === "yes");
      else if (event.target === box) close(false);
    });
    $("#app").append(box);
    $('[data-answer="no"]', box).focus();
  });
}
const userChip = (compact = false) =>
  `<button class="user-chip tap ${compact ? "compact" : ""}" data-act="switch" aria-label="사용자 변경, 현재 ${PEOPLE[app.user]}님">${avatar(app.user, 32)}${compact ? "" : `<span>${PEOPLE[app.user]}님</span>${ICON.down}`}</button>`;
const steps = (n) =>
  `<div class="steps" role="img" aria-label="청소 준비 ${n}/3단계">${[1, 2, 3].map((i) => `<i class="${i <= n ? "on" : ""}"></i>`).join("")}</div>`;
function avatar(user, size = 40, gray = false) {
  const p = PERSON[user];
  if (!p) return "";
  return `<span class="avatar ${gray ? "gray" : ""}" style="--s:${size}px;--hx:${p.hx};--hy:${p.hy}"><img src="assets/${p.art}_${gray ? "gray" : "green"}.png" alt="" draggable="false"></span>`;
}
// 화면 아래 저장 상태 표시 — 실패 상태에서 누르면 다시 연결합니다.
function storeNote() {
  const st = app.conn.state;
  const [label, sub] = {
    online: ["공유 서버 연결 완료", "공개 시연용"],
    connecting: ["공유 서버 연결 중", ""],
    error: ["공유 서버 연결 실패", "눌러서 다시 연결"],
  }[st];
  return `<button class="store-note tap is-${st}" data-act="conn" aria-label="저장 상태: ${label}"><i></i><span><b>${label}</b>${sub ? ` · ${sub}` : ""}</span></button>`;
}
const updateStoreNotes = () => $$(".page:not(.leaving) .store-note").forEach((n) => { n.outerHTML = storeNote(); });
function recordRow(r) {
  const zone = zoneById(r.zoneId);
  return `<button class="row tap" data-act="record" data-id="${esc(r.id)}" aria-label="${esc(r.zoneName)} 청소 결과 보기">
    <span class="row-thumbs"><img src="${photo(r, "before") || zone?.photo || ""}" alt="" loading="lazy"><img src="${photo(r, "after") || zone?.photo || ""}" alt="" loading="lazy"></span>
    <span><span class="row-title">${esc(zone?.name || r.zoneName)}</span>
      <span class="row-sub">${clock(r.startedAt)} · ${esc(r.tool || "도구 미기록")} · ${fmtDur(r.durationSec)} · ${Number.isInteger(r.strokes) ? `${r.strokes}회` : "횟수 없음"}${r.user === app.user ? (r.shared ? " · 공유 완료" : " · 공유 전") : ""}</span></span>
    ${ICON.right}
  </button>`;
}

/* ── 7. 화면: 사용자 선택 ───────────────────────────────── */
PAGES.welcome = () => {
  const today = todayKey();
  const owner = ownerOn(today);
  const sel = app.pendingUser;
  const person = (u) => `
    <button class="choice tap" data-act="pick" data-user="${u}" aria-pressed="${sel === u}" style="--cx:${PERSON[u].cx}">
      <span class="choice-art">
        <img class="off" src="assets/${PERSON[u].art}_gray.png" alt="" draggable="false">
        <img class="on" src="assets/${PERSON[u].art}_green.png" alt="" draggable="false">
      </span>
      <span class="choice-name">${PEOPLE[u]}님</span>
      ${owner ? `<span class="choice-sub ${owner === u ? "accent" : ""}">${owner === u ? "오늘 청소 담당" : "기록 확인"}</span>` : ""}
    </button>`;
  return {
    html: `
      <header class="hello rise" style="--i:0">
        <p class="date">${longDate(today)}</p>
        <h1>${wordmark()}</h1>
        <p class="today">${owner ? `오늘은 <b>${PEOPLE[owner]}님</b>이 청소하는 날이에요!` : "오늘은 청소 일정이 없는 날이에요!"}</p>
      </header>
      <section class="who rise" style="--i:1">
        <h2 class="who-label">어떤 분이 접속하셨나요?</h2>
        <div class="choice-grid" role="group" aria-label="사용자 선택">${USERS.map(person).join("")}</div>
      </section>`,
    foot: `<button class="btn tap" data-act="next" ${sel ? "" : "disabled"}>다음</button>${storeNote()}`,
    actions: {
      pick: (t, e, el) => {
        app.pendingUser = t.dataset.user;
        $$(".choice", el).forEach((c) => c.setAttribute("aria-pressed", String(c === t)));
        $('[data-act="next"]', el).disabled = false;
      },
      next: (t) => enterAs(app.pendingUser, t),
    },
  };
};
// 사용자 선택 → (최신 기록 불러오기) → 바로 홈. 연결 실패는 알림과 저장 상태로 안내
async function enterAs(user, button) {
  if (!user) return;
  app.user = user;
  store.set("cleaning-user", user);
  app.selectedZone = null;
  button.disabled = true;
  button.innerHTML = `<span class="spinner"></span>공유 서버 연결 중…`;
  if (isOnline()) {
    try { await refreshCloud(); } catch (error) { toast(`최신 기록을 불러오지 못했어요: ${errText(error)}`, 4200); }
  } else await connectCloud();
  if (app.conn.state === "error") toast(`공유 서버 연결 실패: ${app.conn.detail} 아래 저장 상태를 눌러 다시 연결할 수 있어요.`, 5000);
  go("home");
}

/* ── 7-2. 화면: 홈 (담당자 / 비담당자 / 일정 없는 날) ───── */
PAGES.home = () => {
  if (!app.user) { setTimeout(() => go("welcome", {}, null)); return null; }
  const s = todayState();
  const base = { bar: bar({ start: userChip(), center: wordmark("small"), end: calBtn() }), back: () => COMMON.switch() };
  if (!s.owner) return { ...base, ...homeFree(s) };
  return { ...base, ...(s.isCleaner ? homeCleaner(s) : homeViewer(s)) };
};
// 구역 타일 — 상태: todo(청소 전) · done(청소 완료) · shared(공유 완료) · wait(상대방 기록 대기)
function zoneTile(zone, { state, label, selected = false, i = 0, pop = false }) {
  const finished = state === "done" || state === "shared";
  return `<button class="zone tap ${finished ? `done ${state}` : state} rise" data-act="zone" data-zone="${zone.id}" aria-pressed="${selected}" style="--i:${i}" aria-label="${zone.name}, ${label}">
    <span class="zone-photo"><img src="${zone.photo}" alt="" draggable="false">${finished ? `<span class="zone-check ${pop ? "pop" : ""}">${ICON.check}</span>` : ""}</span>
    <span class="zone-text"><span class="zone-name">${zone.name}</span><span class="zone-state">${label}</span></span>
  </button>`;
}
function homeCleaner(s) {
  const sel = app.selectedZone && !s.byZone[app.selectedZone] ? app.selectedZone : null;
  const pct = Math.round((s.done / ZONES.length) * 100);
  const from = app.lastProgress;
  app.lastProgress = pct;
  const pop = app.justDone;
  app.justDone = null;
  const startLabel = (id) => (id ? `${zoneById(id).name} 청소하기` : "청소할 구역을 선택해 주세요");
  let foot;
  if (!s.canClean) foot = `<button class="btn soft tap" data-act="calendar">청소 캘린더 보기</button>`;
  else if (s.complete)
    foot = s.allShared
      ? `<p class="foot-note sent">${ICON.check}${PEOPLE[s.partner]}님께 오늘의 기록을 모두 보냈어요</p><button class="btn soft tap" data-act="calendar">청소 캘린더 보기</button>`
      : `<button class="btn tap" data-act="complete">오늘의 청소 마무리하기</button>`;
  else foot = `<button class="btn tap" data-act="start" ${sel ? "" : "disabled"}>${startLabel(sel)}</button>`;
  return {
    html: `
      <p class="eyebrow rise">${longDate(s.today)}</p>
      <h1 class="display rise" style="--i:1">오늘의 청소</h1>
      <div class="progress-head rise" style="--i:2"><span>${ZONES.length}개 구역 중 <b>${s.done}개</b> 완료</span><span class="num muted">${s.done}/${ZONES.length}</span></div>
      <div class="progress rise" style="--i:2" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${from}%" data-to="${pct}"></i></div>
      <h2 class="section-label rise" style="--i:3">${s.complete ? "모든 구역을 청소했어요" : "청소할 구역을 선택해 주세요"}</h2>
      <div class="zone-grid">${ZONES.map((z, i) => {
        const r = s.byZone[z.id];
        return zoneTile(z, {
          state: !r ? "todo" : r.shared ? "shared" : "done",
          label: !r ? "청소 전" : `${r.shared ? "공유 완료" : "청소 완료"} · ${fmtDur(r.durationSec)}`,
          selected: sel === z.id,
          i: i + 3,
          pop: pop === z.id,
        });
      }).join("")}</div>
      ${!s.canClean ? `<p class="notice">공유 서버에 연결되지 않아 지금은 청소를 기록할 수 없어요. 아래 저장 상태를 눌러 다시 연결해 주세요.</p>` : ""}
      ${storeNote()}`,
    foot,
    mount: (el) => {
      const fill = $(".progress i", el);
      requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = `${fill.dataset.to}%`; }));
    },
    actions: {
      zone: (t, e, el) => {
        const id = t.dataset.zone;
        if (s.byZone[id]) { go("record", { id: s.byZone[id].id, from: "home" }); return; }
        if (!s.canClean) { toast("공유 서버에 연결된 뒤 청소를 기록할 수 있어요."); return; }
        app.selectedZone = app.selectedZone === id ? null : id;
        $$(".zone", el).forEach((z) => z.setAttribute("aria-pressed", String(z.dataset.zone === app.selectedZone)));
        const btn = $('[data-act="start"]', el);
        btn.disabled = !app.selectedZone;
        btn.textContent = startLabel(app.selectedZone);
      },
      start: () => { app.zone = zoneById(app.selectedZone); app.tool = ""; go("tool"); },
      complete: () => go("complete"),
    },
  };
}
function homeViewer(s) {
  const owner = PEOPLE[s.owner];
  const sharedAt = s.recs.filter((r) => r.shared).map((r) => r.sharedAt || r.endedAt).sort().pop();
  return {
    html: `
      <p class="eyebrow rise">${longDate(s.today)}</p>
      <h1 class="display rise" style="--i:1">오늘은 ${owner}님이<br>청소하는 날이에요</h1>
      <div class="share-state ${s.anyShared ? "on" : ""} rise" style="--i:2">
        ${avatar(s.owner, 48, !s.anyShared)}
        <div>
          <p class="ss-title">${s.anyShared ? `${owner}님이 오늘의 청소 기록을 보냈어요!` : "아직 공유된 청소 기록이 없어요."}</p>
          <p class="ss-sub">${s.anyShared ? `${clock(sharedAt)} · ${s.done}개 구역 공유됨` : `${owner}님이 구역을 청소하고 기록을 보내면 여기에서 볼 수 있어요.`}</p>
        </div>
      </div>
      <h2 class="section-label rise" style="--i:3">오늘의 청소 구역</h2>
      <div class="zone-grid">${ZONES.map((z, i) => {
        const r = s.byZone[z.id];
        return zoneTile(z, { state: r ? "shared" : "wait", label: r ? `공유 완료 · ${fmtDur(r.durationSec)}` : "공유 전", i: i + 3 });
      }).join("")}</div>
      ${storeNote()}`,
    foot: s.anyShared
      ? `<button class="btn tap" data-act="report">공유받은 기록 보기</button>`
      : `<button class="btn soft tap" data-act="calendar">청소 캘린더 보기</button>`,
    actions: {
      zone: (t) => {
        const r = s.byZone[t.dataset.zone];
        if (r) go("record", { id: r.id, from: "home" });
        else toast(`${owner}님이 이 구역의 기록을 보내면 확인할 수 있어요.`);
      },
      report: () => go("report", { day: s.today, from: "home" }),
    },
  };
}
function homeFree(s) {
  const nextKey = nextDay(s.today, Boolean);
  const nextOwner = ownerOn(nextKey);
  const lastDay = [...new Set(visibleRecords().map((r) => r.date))].filter((d) => d <= s.today).sort().pop();
  const last = lastDay ? dayInfo(lastDay) : null;
  return {
    html: `
      <p class="eyebrow rise">${longDate(s.today)}</p>
      <h1 class="display rise" style="--i:1">오늘은 청소 일정이<br>없는 날이에요!</h1>
      <p class="lead rise" style="--i:2">다음 청소는 <b>${shortDate(nextKey)}</b>, ${PEOPLE[nextOwner]}님 차례예요.</p>
      <div class="free-people rise" style="--i:3">${USERS.map((u) => `<div class="free-person ${u === nextOwner ? "next" : ""}" style="--cx:${PERSON[u].cx}">
          <span class="choice-art"><img src="assets/${PERSON[u].art}_${u === nextOwner ? "green" : "gray"}.png" alt="" draggable="false"></span>
          <p>${PEOPLE[u]}님<span>다음 청소 ${shortDate(nextDay(s.today, (o) => o === u))}</span></p></div>`).join("")}</div>
      <h2 class="section-label rise" style="--i:4">최근 청소 기록</h2>
      <div class="rise" style="--i:5">${last
        ? `<p class="caption">${longDate(last.key)} · ${PEOPLE[last.records[0].user]}님</p><div class="rows">${ZONES.map((z) => last.byZone[z.id]).filter(Boolean).map(recordRow).join("")}</div>`
        : `<p class="caption">아직 확인할 수 있는 청소 기록이 없어요. 첫 기록이 공유되면 여기에 표시돼요.</p>`}</div>
      ${storeNote()}`,
    foot: `<button class="btn soft tap" data-act="calendar">청소 캘린더 보기</button>`,
    actions: { record: (t) => go("record", { id: t.dataset.id, from: "home" }) },
  };
}

/* ── 8. 화면: 도구 선택 ─────────────────────────────────── */
PAGES.tool = () => {
  const zone = app.zone;
  if (!zone) { setTimeout(() => go("home", {}, -1)); return null; }
  const tool = (t) => `
    <button class="choice tap" data-act="pick" data-tool="${t.id}" aria-pressed="${app.tool === t.id}">
      <span class="choice-art tool">${TOOL_ART[t.art]}</span>
      <span class="choice-name">${t.id}</span>
      <span class="choice-sub">${t.hint}</span>
    </button>`;
  return {
    bar: bar({ start: backBtn(), center: steps(1) }),
    html: `
      <p class="eyebrow accent rise">${zone.name}</p>
      <h1 class="title rise" style="--i:1">어떤 도구로<br>청소할까요?</h1>
      <p class="lead rise" style="--i:2">선택한 도구는 청소 결과와 캘린더 기록에 함께 저장돼요.</p>
      <div class="choice-grid rise" style="--i:3;margin-top:28px" role="group" aria-label="청소 도구 선택">${TOOLS.map(tool).join("")}</div>
      <div class="goal-row zone-ctx rise" style="--i:4"><img src="${zone.photo}" alt="">
        <div><p>청소할 구역 · ${zone.name}</p><p class="caption">다음 단계에서 이 공간이 잘 보이도록 휴대폰을 거치해요</p></div></div>`,
    foot: `<button class="btn tap" data-act="next" ${app.tool ? "" : "disabled"}>다음</button>`,
    back: () => go("home", {}, -1),
    actions: {
      pick: (t, e, el) => {
        app.tool = t.dataset.tool;
        $$(".choice", el).forEach((c) => c.setAttribute("aria-pressed", String(c === t)));
        $('[data-act="next"]', el).disabled = false;
      },
      next: () => go("setup"),
    },
  };
};

/* ── 8-2. 화면: 휴대폰 거치 · 카메라 준비 ───────────────── */
PAGES.setup = () => {
  const zone = app.zone;
  if (!zone || !app.tool) { setTimeout(() => go("home", {}, -1)); return null; }
  const goal = goalFor(zone.id);
  return {
    bar: bar({ start: backBtn(), center: steps(2), end: `<span class="rec" id="rec-label" hidden>촬영 중</span>` }),
    html: `
      <p class="eyebrow accent rise">${zone.name} · ${esc(app.tool)}</p>
      <h1 class="title rise" style="--i:1">청소할 공간이 잘 보이도록<br>휴대폰을 거치해주세요.</h1>
      <div class="cam setup rise" style="--i:2" id="cam">
        <img class="ref" src="${goal}" alt="${zone.name} 목표 상태 사진">
        <video playsinline muted autoplay></video>
        <span class="cam-pill" id="cam-pill"><i class="dot"></i><span>목표 상태 사진</span></span>
        <p class="cam-guide" id="cam-guide">이 사진과 비슷한 구도로 맞춰주세요</p>
        <button class="ghost-toggle tap" data-act="ghost" hidden>기준 사진 끄기</button>
        <div class="countdown"></div><div class="flash"></div>
      </div>
      <div class="goal-row rise" style="--i:3">
        <img src="${goal}" alt="">
        <div><p>목표 상태 사진</p><p class="caption">${app.goals[zone.id] ? "직접 등록한 깨끗한 상태" : "등록된 실제 공간 사진"}</p></div>
        <label class="link tap">변경<input type="file" accept="image/*" hidden data-goal-input></label>
      </div>`,
    foot: `<button class="btn tap" data-act="camOn">카메라 켜기</button>
      <p class="foot-caption">청소 전 사진을 찍은 뒤 기록을 시작해요 · 영상은 저장하지 않아요</p>`,
    back: () => go("tool", {}, -1),
    mount: (el) => bindGoalInput(el, zone.id, rerender),
    actions: {
      camOn: async (t, e, el) => {
        const frame = $("#cam", el);
        t.disabled = true;
        t.innerHTML = `<span class="spinner"></span>카메라 연결 중…`;
        try {
          await openCamera();
          await attachVideo($("video", frame));
          frame.classList.add("on");
          $("#cam-pill span", el).textContent = "카메라 켜짐 · 기준 사진 겹침";
          $("#cam-pill", el).dataset.tone = "rec";
          $("#cam-guide", el).hidden = true;
          $('[data-act="ghost"]', el).hidden = false;
          $("#rec-label", el).hidden = false;
          t.dataset.act = "begin";
          t.disabled = false;
          t.textContent = "이 구도로 청소 시작";
        } catch (error) {
          stopCamera();
          t.disabled = false;
          t.textContent = "카메라 다시 켜기";
          toast(cameraErrorText(error), 4200);
        }
      },
      ghost: (t, e, el) => {
        const off = $("#cam", el).classList.toggle("no-ghost");
        t.textContent = off ? "기준 사진 겹쳐보기" : "기준 사진 끄기";
        $("#cam-pill span", el).textContent = off ? "카메라 켜짐" : "카메라 켜짐 · 기준 사진 겹침";
      },
      begin: async (t, e, el) => {
        const frame = $("#cam", el);
        t.disabled = true;
        $('[data-act="back"]', el).disabled = true;
        t.textContent = "청소 전 사진을 찍는 중";
        frame.classList.add("counting");
        const ok = await countdown(frame, "청소 전 사진을 찍을게요");
        if (!ok || !app.stream) return;
        try {
          const before = await captureFrame($("video", frame));
          flash(frame);
          await beginRun(before);
          go("camera");
        } catch (error) {
          await cancelRun();
          console.error("[청소 시작 실패]", error);
          toast(`청소를 시작하지 못했어요: ${errText(error)}`, 5000);
          rerender();
        }
      },
    },
  };
};
// 목표 상태 사진 '변경' 입력 (거치 화면 · 결과 화면 공용)
function bindGoalInput(el, zoneId, after) {
  const input = $("[data-goal-input]", el);
  input?.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      await saveGoal(zoneId, await compressImage(file));
      toast("목표 상태 사진을 바꿨어요.");
      after();
    } catch (error) {
      toast(`사진을 저장하지 못했어요: ${errText(error)}`, 4200);
    }
  });
}

/* ── 8-3. 화면: 청소 중 ──────────────────────────────────── */
PAGES.camera = () => {
  const run = app.run;
  if (!run) { setTimeout(() => go("home", {}, -1)); return null; }
  return {
    cls: "fit",
    bar: bar({ center: steps(3), end: `<span class="rec">촬영 중</span>` }),
    html: `
      <div class="cam-head">
        <h1 class="title">청소하는 모습을 보여주세요!</h1>
        <p class="caption">${esc(run.zoneName)} · 사용 도구 <b style="color:var(--ink);font-weight:600">${esc(run.tool)}</b></p>
      </div>
      <div class="cam live on" id="cam" data-act="target" aria-label="카메라 화면. 청소 도구를 터치하면 그 도구를 따라가요">
        <video playsinline muted autoplay></video>
        <span class="cam-pill" id="track-pill" data-tone="rec"><i class="dot"></i><span>카메라를 맞추는 중</span></span>
        <div class="countdown"></div><div class="flash"></div>
      </div>
      <div class="live-stats">
        <div><p class="stat-label">청소 시간</p><p class="stat-value num" id="t-time">00:00</p></div>
        <div><p class="stat-label">청소 횟수</p><p class="stat-value num"><span id="t-count">0</span><small>회</small></p></div>
      </div>
      <p class="live-hint" id="t-hint">화면에서 밀대·스퀴지의 헤드 부분을 한 번 터치하면 그 도구를 따라가요 · 위로 올렸다가 내리면 1회</p>`,
    foot: `<div class="btn-row"><button class="btn soft tap" data-act="cancel">취소</button><button class="btn tap" data-act="finish">청소 끝내기</button></div>`,
    back: () => toast("청소를 끝내거나 취소한 뒤 이동할 수 있어요."),
    mount: (el) => {
      const frame = $("#cam", el);
      const video = $("video", frame);
      attachVideo(video)
        .then(() => startTracker(video, frame, el))
        .catch((error) => {
          $("#track-pill span", el).textContent = "카메라 영상을 받을 수 없어요";
          toast(error.message);
        });
    },
    actions: {
      // 청소 도구 지정: 터치한 화면 위치를 실제 카메라 영상 좌표로 바꿔 그 모양을 추적
      target: (t, event, el) => {
        if (!app.tracker || app.run?.finishing) return;
        const r = t.getBoundingClientRect();
        const sx = event.clientX - r.left, sy = event.clientY - r.top;
        const { nx, ny } = app.tracker.screenToVideo(sx, sy);
        app.tracker.pick(nx, ny);
        const ring = document.createElement("span");
        ring.className = "tap-ring";
        ring.style.left = `${sx}px`;
        ring.style.top = `${sy}px`;
        t.append(ring);
        setTimeout(() => ring.remove(), 520);
        $("#t-hint", el).textContent = "청소 도구를 지정했어요. 위로 올렸다가 내리면 1회로 세요.";
      },
      cancel: async (t) => {
        if (t.dataset.confirm !== "1") {
          t.dataset.confirm = "1";
          t.textContent = "정말 취소?";
          setTimeout(() => { if (t.isConnected) { t.dataset.confirm = ""; t.textContent = "취소"; } }, 2600);
          return;
        }
        t.disabled = true;
        await cancelRun();
        toast("청소를 취소했어요. 이번 기록과 사진은 저장하지 않았어요.");
        go("home", {}, -1);
      },
      finish: async (t, e, el) => {
        const run = app.run;
        if (!run || run.finishing) return;
        run.finishing = true;
        run.endMono = performance.now();
        t.disabled = true;
        $('[data-act="cancel"]', el).disabled = true;
        t.textContent = "청소 후 사진을 찍는 중";
        const frame = $("#cam", el);
        const ok = await countdown(frame, "도구를 화면 밖으로 잠시 치워주세요");
        if (!ok || app.run !== run) return;
        let after;
        try {
          after = await captureFrame($("video", frame));
        } catch (error) {
          run.finishing = false;
          delete run.endMono;
          t.disabled = false;
          $('[data-act="cancel"]', el).disabled = false;
          t.textContent = "청소 끝내기";
          toast(error.message);
          return;
        }
        flash(frame);
        t.innerHTML = `<span class="spinner"></span>기록 저장 중…`;
        await sleep(280);
        const record = await saveRun(run, after);
        go("record", { id: record.id, from: "clean" });
      },
    },
  };
};

/* ── 9. 카메라 · 청소 도구 트래킹 ─────────────────────────── */
async function openCamera() {
  if (app.stream) return app.stream;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error("카메라는 HTTPS 주소(또는 localhost)에서만 쓸 수 있어요.");
  app.stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 960 } },
  });
  try { if ("wakeLock" in navigator) app.wakeLock = await navigator.wakeLock.request("screen"); } catch { /* 지원하지 않는 기기 */ }
  return app.stream;
}
async function attachVideo(video) {
  video.muted = true;
  video.playsInline = true;
  video.srcObject = app.stream;
  await video.play().catch(() => {});
  if (video.readyState < 2) {
    await Promise.race([
      new Promise((resolve) => video.addEventListener("loadeddata", resolve, { once: true })),
      sleep(5000).then(() => { throw new Error("카메라 영상을 받지 못했어요. 다시 시도해 주세요."); }),
    ]);
  }
}
function cameraErrorText(error) {
  if (error?.name === "NotAllowedError") return "카메라 권한이 거부됐어요. 브라우저 설정에서 카메라를 허용해 주세요.";
  if (error?.name === "NotFoundError" || error?.name === "OverconstrainedError") return "사용할 수 있는 카메라를 찾지 못했어요.";
  if (error?.name === "NotReadableError") return "다른 앱이 카메라를 쓰고 있어요. 다른 앱을 닫고 다시 시도해 주세요.";
  return error?.message || "카메라를 켜지 못했어요.";
}
function stopCamera() {
  app.resizeObs?.disconnect();
  app.resizeObs = null;
  app.p5?.remove();
  app.p5 = null;
  app.stream?.getTracks().forEach((track) => track.stop());
  app.stream = null;
  $$("video").forEach((v) => { v.srcObject = null; });
  app.wakeLock?.release().catch(() => {});
  app.wakeLock = null;
  app.tracker = null;
}
function countdown(frame, text, seconds = 3) {
  return new Promise((resolve) => {
    const box = $(".countdown", frame);
    let n = seconds;
    const paint = () => { box.innerHTML = `<p>${esc(text)}</p><b class="num">${n}</b>`; };
    paint();
    box.classList.add("show");
    const timer = setInterval(() => {
      n -= 1;
      if (!app.stream || n <= 0) {
        clearInterval(timer);
        box.classList.remove("show");
        resolve(Boolean(app.stream));
      } else paint();
    }, 1000);
  });
}
function flash(frame) {
  const f = $(".flash", frame);
  f.classList.remove("go");
  void f.offsetWidth;
  f.classList.add("go");
}
// 사진은 화면과 같은 3:4 세로 구도로 가운데를 잘라 저장합니다 → 전후·목표 사진을 같은 비율로 비교
function captureFrame(video) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return Promise.reject(new Error("카메라 영상이 아직 준비되지 않았어요."));
  let sw = vw, sh = vh;
  if (vw / vh > 3 / 4) sw = Math.round(vh * 0.75);
  else sh = Math.round(vw / 0.75);
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 960 / sh);
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  canvas.getContext("2d").drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (!blob) { reject(new Error("사진을 촬영하지 못했어요.")); return; }
      const reader = new FileReader();
      reader.onload = () => resolve({ blob, dataUrl: reader.result });
      reader.onerror = () => reject(new Error("사진을 읽지 못했어요."));
      reader.readAsDataURL(blob);
    }, "image/jpeg", 0.82),
  );
}
// 사진 파일(목표 상태 사진)을 1200px 이하 JPEG로 줄입니다.
async function compressImage(file) {
  const source = await createImageBitmap(file);
  const scale = Math.min(1, 1200 / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close?.();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("사진을 변환하지 못했어요."))), "image/jpeg", 0.82));
}

/* 청소 도구 트래커 — 터치한 도구 헤드의 '모양'을 기억했다가 매 프레임 그 모양을 다시 찾습니다.
   1) 터치한 위치의 작은 이미지(밝기 + 색 차이)를 도구 모양으로 저장
   2) 다음 프레임에서 직전 위치 주변(SEARCH)만 훑어 가장 비슷한 곳(정규화 상관계수)을 찾음
      → 서랍·침대·바닥처럼 모양이 다른 곳으로 옮겨 가지 않고, 밝기가 바뀌어도 비교값이 유지됨
   3) 배경의 몇 지점을 함께 추적해 카메라 자체의 움직임을 빼고, 크게 흔들린 순간은 세지 않음
   4) 일치하는 곳을 못 찾으면 '놓침' → 횟수 측정을 멈추고 진행 중이던 왕복은 버림, 다시 터치 안내
   5) 배경 기준 도구의 세로 위치로 '위로 이동 → 아래로 이동'을 확인하면 1회
   좌표는 모두 '분석 이미지(카메라 영상 전체를 줄인 것)'의 px 기준입니다. 화면 좌표와는 startTracker에서 변환합니다. */
class CleaningTracker {
  constructor() {
    this.w = 0;
    this.h = 0;
    this.status = "needtarget";
    this.count = 0;
    this.activeMs = 0;
    this.lastCountAt = -Infinity;
    this.lastAt = 0;
    this.template = null;
    this.pos = null; // 도구 위치 {x, y}
    this.trail = [];
    this.pendingPick = null;
    this.resetStroke();
  }
  // 터치한 위치(카메라 영상 비율 좌표 0~1)를 다음 프레임에서 도구로 지정
  pick(nx, ny) {
    this.pendingPick = { nx, ny };
  }
  resetStroke() {
    this.dir = 0; // 0: 아직 모름, -1: 위로 이동 중, 1: 아래로 이동 중
    this.pivot = null; // 마지막으로 방향이 바뀐 지점 {x, y, t}
    this.extreme = null; // 현재 방향에서 가장 멀리 간 지점 {x, y, t}
  }
  process(rgba, w, h, now) {
    const dt = this.lastAt ? Math.min(250, now - this.lastAt) : 0;
    this.lastAt = now;
    if (now - this.lastCountAt < TRACK.ACTIVE_MS) this.activeMs += dt;
    if (w !== this.w || h !== this.h) {
      // 영상 크기가 바뀌면 좌표가 달라지므로 다시 지정
      this.w = w;
      this.h = h;
      if (this.template) { this.template = null; this.pos = null; this.status = "needtarget"; }
    }
    // 밝기(Y)와 색 차이(R−B) 두 채널 — 회색 밀대와 나무 바닥처럼 밝기가 비슷해도 색으로 구분
    const n = w * h;
    const Y = new Float32Array(n), C = new Float32Array(n);
    let sum = 0;
    for (let i = 0, j = 0; j < n; i += 4, j++) {
      Y[j] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      C[j] = rgba[i] - rgba[i + 2];
      sum += Y[j];
    }
    this.Y = Y;
    this.C = C;
    if (sum / n < 14) { if (this.template) this.status = "dark"; return; }
    if (this.status === "dark") this.status = "tracking";
    if (this.pendingPick) { this.start(this.pendingPick); this.pendingPick = null; return; }
    if (!this.template || this.status === "lost" || this.status === "needtarget" || this.status === "flat") return;

    const shift = this.cameraShift(); // 이번 프레임의 카메라 이동(px)
    const shaking = Math.hypot(shift.x, shift.y) > TRACK.SHAKE_PX;
    this.cam.x += shift.x;
    this.cam.y += shift.y;
    if (this.misses >= TRACK.LOST_FRAMES) {
      // 놓친 뒤: 마지막 위치 주변을 넓게, 더 엄격한 기준으로 다시 찾기 → 시간이 지나면 다시 터치 안내
      if (now - this.lostAt > TRACK.REACQUIRE_MS) { this.status = "lost"; return; }
      const m = this.match(this.pos.x + shift.x, this.pos.y + shift.y, TRACK.SEARCH * 2);
      if (m.score >= TRACK.MATCH_REACQUIRE) this.found(m, shaking, now);
      return;
    }
    const m = this.match(this.pos.x + this.vel.x + shift.x, this.pos.y + this.vel.y + shift.y, TRACK.SEARCH);
    if (m.score >= TRACK.MATCH_OK) { this.found(m, shaking, now); return; }
    // 이번 프레임에 도구를 못 찾음 → 바로 '찾는 중'으로 표시하고 횟수 측정은 멈춤
    this.status = "searching";
    if (++this.misses >= TRACK.LOST_FRAMES) {
      this.lostAt = now;
      this.trail = [];
      this.resetStroke(); // 진행 중이던 왕복은 버림 (다시 찾으면 처음부터)
    }
  }
  // 터치한 곳의 모양을 도구로 저장
  start({ nx, ny }) {
    const r = TRACK.PATCH;
    const x = Math.round(clamp(nx * this.w, r, this.w - 1 - r));
    const y = Math.round(clamp(ny * this.h, r, this.h - 1 - r));
    const ty = this.patch(this.Y, x, y, r), tc = this.patch(this.C, x, y, r);
    const sy = spread(ty), sc = spread(tc);
    if (sy < 4 && sc < 3) { this.status = "flat"; this.template = null; this.pos = null; return; } // 무늬 없는 바닥 등
    this.template = { Y: ty, C: tc, useC: sc >= 3 };
    this.prepTemplate();
    this.original = { Y: ty.slice(), C: tc.slice(), useC: sc >= 3, pY: prep(ty), pC: prep(tc) }; // 처음 터치한 모양 (위치 기준)
    this.pos = { x, y };
    this.vel = { x: 0, y: 0 };
    this.misses = 0;
    this.cam = { x: 0, y: 0 };
    this.trail = [{ x, y, t: this.lastAt }];
    this.status = "tracking";
    this.resetStroke();
    this.pickAnchors();
  }
  found(m, shaking, now) {
    // 갱신된 모양은 가로로 긴 헤드를 따라 조금씩 미끄러질 수 있어, 처음 터치한 모양으로 위치를 다시 맞춤
    const o = this.match(m.x, m.y, 3, this.original);
    if (o.score >= TRACK.MATCH_OK && o.score >= m.score - 0.1) m = { x: o.x, y: o.y, score: m.score };
    this.vel = { x: (m.x - this.pos.x) * 0.5, y: (m.y - this.pos.y) * 0.5 };
    this.pos = { x: m.x, y: m.y };
    this.misses = 0;
    this.status = shaking ? "shake" : "tracking";
    if (m.score >= TRACK.UPDATE_SCORE) this.updateTemplate(m);
    this.trail.push({ x: m.x, y: m.y, t: now });
    while (this.trail.length && now - this.trail[0].t > TRACK.TRAIL_MS) this.trail.shift();
    // 카메라 이동을 뺀 '배경 기준' 위치로 왕복 판정 (흔들린 순간은 건너뜀)
    if (!shaking) this.step({ x: m.x - this.cam.x, y: m.y - this.cam.y, t: now });
  }
  // 도구 모양을 조금씩 갱신하되, 처음 터치한 모양과 너무 달라지면 처음 모양으로 되돌림
  updateTemplate(m) {
    const t = this.template, a = TRACK.UPDATE_RATE, r = TRACK.PATCH;
    const py = this.patch(this.Y, m.x, m.y, r), pc = this.patch(this.C, m.x, m.y, r);
    for (let i = 0; i < t.Y.length; i++) { t.Y[i] += (py[i] - t.Y[i]) * a; t.C[i] += (pc[i] - t.C[i]) * a; }
    if (ncc(t.Y, this.original.Y) < 0.5) { t.Y = this.original.Y.slice(); t.C = this.original.C.slice(); }
    this.prepTemplate();
  }
  prepTemplate() {
    this.template.pY = prep(this.template.Y);
    this.template.pC = prep(this.template.C);
  }
  // (cx, cy) 주변 radius 안에서 도구 모양과 가장 비슷한 위치 — 2px 간격으로 훑고 가장 좋은 곳 주변을 1px로 다듬음
  match(cx, cy, radius, tpl = this.template) {
    const r = TRACK.PATCH;
    const x0 = Math.max(r, Math.round(cx - radius)), x1 = Math.min(this.w - 1 - r, Math.round(cx + radius));
    const y0 = Math.max(r, Math.round(cy - radius)), y1 = Math.min(this.h - 1 - r, Math.round(cy + radius));
    let best = { x: Math.round(cx), y: Math.round(cy), score: -1 };
    for (let y = y0; y <= y1; y += 2) {
      for (let x = x0; x <= x1; x += 2) {
        const s = this.score(x, y, tpl);
        if (s > best.score) best = { x, y, score: s };
      }
    }
    const coarse = best;
    for (let y = coarse.y - 1; y <= coarse.y + 1; y++) {
      for (let x = coarse.x - 1; x <= coarse.x + 1; x++) {
        if (x < x0 || x > x1 || y < y0 || y > y1) continue;
        const s = this.score(x, y, tpl);
        if (s > best.score) best = { x, y, score: s };
      }
    }
    return best;
  }
  score(x, y, t) {
    const sy = nccAt(t.pY, this.Y, this.w, x, y, TRACK.PATCH);
    if (!t.useC) return sy;
    return (sy + 0.8 * nccAt(t.pC, this.C, this.w, x, y, TRACK.PATCH)) / 1.8;
  }
  patch(ch, cx, cy, r) {
    const size = 2 * r + 1, out = new Float32Array(size * size);
    for (let dy = -r, k = 0; dy <= r; dy++) {
      const row = (cy + dy) * this.w;
      for (let dx = -r; dx <= r; dx++) out[k++] = ch[row + cx + dx];
    }
    return out;
  }
  // 배경 기준점: 도구에서 떨어진, 무늬가 있는 지점 몇 개를 골라 카메라 이동을 잼
  pickAnchors() {
    const r = 6, list = [];
    for (let gy = 1; gy <= 5; gy++) {
      for (let gx = 1; gx <= 4; gx++) {
        const x = Math.round((gx / 5) * this.w), y = Math.round((gy / 6) * this.h);
        if (Math.hypot(x - this.pos.x, y - this.pos.y) < TRACK.PATCH * 4) continue;
        const p = this.patch(this.Y, x, y, r);
        if (spread(p) >= 6) list.push({ x, y, p: prep(p) });
      }
    }
    this.anchors = list;
    this.anchorAge = 0;
  }
  cameraShift() {
    const r = 6, R = 6, moves = [];
    for (const a of this.anchors) {
      if (Math.hypot(a.x - this.pos.x, a.y - this.pos.y) < TRACK.PATCH * 3) continue; // 도구가 지나가는 기준점 제외
      let best = { dx: 0, dy: 0, s: -1 };
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const x = a.x + dx, y = a.y + dy;
          if (x < r || y < r || x >= this.w - r || y >= this.h - r) continue;
          const s = nccAt(a.p, this.Y, this.w, x, y, r);
          if (s > best.s) best = { dx, dy, s };
        }
      }
      if (best.s > 0.8) moves.push(best);
    }
    if (++this.anchorAge > 45 || moves.length < 3) this.pickAnchors(); // 약 3초마다 또는 기준점이 부족하면 새로 고름
    if (moves.length < 3) return { x: 0, y: 0 };
    const mid = (v) => v.sort((p, q) => p - q)[Math.floor(v.length / 2)];
    const shift = { x: mid(moves.map((m) => m.dx)), y: mid(moves.map((m) => m.dy)) };
    for (const a of this.anchors) { a.x += shift.x; a.y += shift.y; }
    return shift;
  }
  // 위아래 왕복 판정: 위로 MIN_TRAVEL 이상 → 다시 아래로 MIN_TRAVEL 이상 = 1회
  step(p) {
    if (!this.pivot) { this.pivot = p; this.extreme = p; return; }
    const travel = TRACK.MIN_TRAVEL * this.h;
    if (this.dir === 0) {
      if (this.pivot.y - p.y >= travel) { this.dir = -1; this.extreme = p; } // 위로 출발
      else if (p.y - this.pivot.y >= travel) { this.dir = 1; this.extreme = p; } // 아래로 출발 (세지 않음)
      return;
    }
    if (this.dir === -1) {
      if (p.y < this.extreme.y) { this.extreme = p; return; } // 계속 올라가는 중
      if (p.y - this.extreme.y < travel) return; // 아직 충분히 내려오지 않음
      // 꼭대기에서 방향이 바뀌어 충분히 내려옴 → 올라간 구간과 내려온 구간이 모두 유효하면 1회
      if (this.leg(this.pivot, this.extreme) && this.leg(this.extreme, p, true)) {
        this.count++;
        this.lastCountAt = p.t;
      }
      this.pivot = this.extreme;
      this.extreme = p;
      this.dir = 1;
      return;
    }
    if (p.y > this.extreme.y) { this.extreme = p; return; } // 내려가는 중
    if (this.extreme.y - p.y < travel) return;
    this.pivot = this.extreme; // 바닥에서 다시 올라가기 시작
    this.extreme = p;
    this.dir = -1;
  }
  // 한 구간이 '세로 방향으로 충분히, 적당한 속도로' 움직였는지
  leg(a, b, partial = false) {
    const dy = Math.abs(b.y - a.y), dx = Math.abs(b.x - a.x), ms = b.t - a.t;
    if (dy < TRACK.MIN_TRAVEL * this.h || dy < dx * TRACK.VERTICAL_RATIO) return false;
    if (ms > TRACK.MAX_STROKE_MS) return false;
    return partial || ms >= TRACK.MIN_STROKE_MS;
  }
}
// 두 패치의 정규화 상관계수(-1~1): 밝기·대비가 달라도 모양이 같으면 1에 가까움
function ncc(a, b) {
  const n = a.length;
  let sa = 0, sb = 0;
  for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; }
  const ma = sa / n, mb = sb / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma, y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  return da > 1e-6 && db > 1e-6 ? num / Math.sqrt(da * db) : 0;
}
// 비교를 빠르게 하려고 패치를 평균 0으로 맞춰 두고, 영상 위 (x, y) 위치와 바로 비교 (메모리 할당 없음)
function prep(p) {
  let m = 0;
  for (const v of p) m += v;
  m /= p.length;
  const c = new Float32Array(p.length);
  let norm = 0;
  for (let i = 0; i < p.length; i++) { c[i] = p[i] - m; norm += c[i] * c[i]; }
  return { c, norm };
}
function nccAt(t, ch, w, cx, cy, r) {
  const n = t.c.length;
  let s = 0, s2 = 0, num = 0;
  for (let dy = -r, k = 0; dy <= r; dy++) {
    const row = (cy + dy) * w + cx;
    for (let dx = -r; dx <= r; dx++, k++) {
      const v = ch[row + dx];
      s += v;
      s2 += v * v;
      num += t.c[k] * v;
    }
  }
  const varSum = s2 - (s * s) / n;
  return t.norm > 1e-6 && varSum > 1e-6 ? num / Math.sqrt(t.norm * varSum) : 0;
}
// 패치의 표준편차 — 무늬(질감)가 얼마나 있는지
function spread(p) {
  let s = 0, s2 = 0;
  for (const v of p) { s += v; s2 += v * v; }
  const m = s / p.length;
  return Math.sqrt(Math.max(0, s2 / p.length - m * m));
}
/* 트래킹 끝 */

const TRACK_TEXT = {
  needtarget: ["밀대·스퀴지 헤드를 터치해 주세요", "rec"],
  flat: ["무늬가 없는 곳이에요 · 도구 헤드를 터치해 주세요", "warn"],
  tracking: ["청소 도구를 따라가는 중", "good"],
  recognized: ["청소 동작 인식됨 · 계속 기록 중", "good"],
  shake: ["카메라가 흔들려요 · 잠시 멈춤", "warn"],
  searching: ["도구를 찾는 중 · 횟수 측정 멈춤", "warn"],
  lost: ["도구를 놓쳤어요 · 헤드를 다시 터치해 주세요", "warn"],
  dark: ["화면이 너무 어두워요", "warn"],
  nosignal: ["카메라 영상을 받을 수 없어요", "warn"],
  finishing: ["청소 후 사진 준비 중", "rec"],
};
// 화면에 보이는 카메라(object-fit: cover)와 실제 영상 사이의 좌표 변환 — 매번 현재 크기로 계산
// (주소창이 숨거나 영상 해상도가 바뀌어도 터치 위치와 추적점이 어긋나지 않도록)
function coverMap(video, frame) {
  const fw = frame.clientWidth, fh = frame.clientHeight;
  const vw = video.videoWidth || 1, vh = video.videoHeight || 1;
  const s = Math.max(fw / vw, fh / vh);
  const dw = vw * s, dh = vh * s, ox = (fw - dw) / 2, oy = (fh - dh) / 2;
  return {
    toVideo: (sx, sy) => ({ nx: (sx - ox) / dw, ny: (sy - oy) / dh }),
    toScreen: (nx, ny) => ({ x: ox + nx * dw, y: oy + ny * dh }),
  };
}
// p5.js 오버레이: 초록색 추적점 하나와 짧은 이동 경로만 그리고, 시간·횟수·상태를 갱신합니다.
function startTracker(video, frame, el) {
  if (!app.run || app.tracker) return;
  const work = document.createElement("canvas");
  const ctx = work.getContext("2d", { willReadFrequently: true });
  const tracker = new CleaningTracker();
  tracker.screenToVideo = (sx, sy) => coverMap(video, frame).toVideo(sx, sy);
  app.tracker = tracker;
  const ui = { time: $("#t-time", el), count: $("#t-count", el), pill: $("#track-pill", el), pillText: $("#track-pill span", el) };
  let lastAnalysis = 0, lastSec = -1, lastCount = 0, lastStatus = "";
  app.p5 = new p5((p) => {
    p.setup = () => {
      p.pixelDensity(Math.min(2, window.devicePixelRatio || 1));
      p.createCanvas(frame.clientWidth, frame.clientHeight).parent(frame);
      p.frameRate(30);
    };
    p.draw = () => {
      const run = app.run;
      if (!run) return;
      const now = performance.now();
      if (!run.finishing && now - lastAnalysis >= TRACK.ANALYSIS_MS) {
        lastAnalysis = now;
        const vw = video.videoWidth, vh = video.videoHeight;
        if (video.readyState >= 2 && vw) {
          // 영상 전체를 비율 그대로 줄여 분석 (화면에 잘려 보이는 부분은 coverMap으로 맞춤)
          const k = TRACK.ANALYSIS_SIZE / Math.max(vw, vh);
          const w = Math.round(vw * k), h = Math.round(vh * k);
          if (work.width !== w || work.height !== h) { work.width = w; work.height = h; }
          ctx.drawImage(video, 0, 0, w, h);
          tracker.process(ctx.getImageData(0, 0, w, h).data, w, h, now);
        } else tracker.status = "nosignal";
      }
      // 추적점 + 짧은 경로 (도구를 찾았을 때만 초록색)
      p.clear();
      const map = coverMap(video, frame);
      const toScreen = (q) => map.toScreen(q.x / tracker.w, q.y / tracker.h);
      const live = tracker.status === "tracking" || tracker.status === "shake";
      if (tracker.pos && live) {
        const t = tracker.trail;
        p.noFill();
        p.strokeWeight(2);
        for (let i = 1; i < t.length; i++) {
          const a = toScreen(t[i - 1]), b = toScreen(t[i]);
          p.stroke(116, 224, 148, 200 * (1 - (now - t[i].t) / TRACK.TRAIL_MS));
          p.line(a.x, a.y, b.x, b.y);
        }
        const c = toScreen(tracker.pos);
        p.stroke(255);
        p.strokeWeight(2);
        p.fill(77, 160, 103);
        p.circle(c.x, c.y, 16);
      } else if (tracker.pos && tracker.status === "searching") {
        const c = toScreen(tracker.pos);
        p.noFill();
        p.stroke(255, 255, 255, 160);
        p.strokeWeight(2);
        p.circle(c.x, c.y, 22);
      }
      // 숫자는 바뀔 때만 DOM 갱신 (카메라 성능 보호)
      const sec = Math.floor(((run.endMono ?? now) - run.startMono) / 1000);
      if (sec !== lastSec) { lastSec = sec; ui.time.textContent = fmtClock(sec); }
      if (tracker.count !== lastCount) {
        lastCount = tracker.count;
        ui.count.textContent = String(lastCount);
        ui.count.classList.remove("bump");
        void ui.count.offsetWidth;
        ui.count.classList.add("bump");
      }
      const status = run.finishing ? "finishing"
        : tracker.status === "tracking" && tracker.activeMs >= TRACK.RECOGNIZE_MS ? "recognized" : tracker.status;
      if (status !== lastStatus) {
        lastStatus = status;
        const [text, tone] = TRACK_TEXT[status] || TRACK_TEXT.needtarget;
        ui.pillText.textContent = text;
        ui.pill.dataset.tone = tone;
      }
    };
  });
  app.resizeObs = new ResizeObserver(() => app.p5?.resizeCanvas(frame.clientWidth, frame.clientHeight));
  app.resizeObs.observe(frame);
}

/* ── 10. 화면: 청소 결과 · 사진 비교 ─────────────────────── */
PAGES.record = ({ id, from = "home", reportFrom = "home" }) => {
  const r = app.records.find((x) => String(x.id) === String(id));
  if (!r) { setTimeout(() => go("home", {}, -1)); return null; }
  const zone = zoneById(r.zoneId) || { id: r.zoneId, name: r.zoneName, photo: "" };
  const today = todayKey();
  const prev = previousRecord(r);
  const s = todayState();
  const mine = r.user === app.user;
  const ownToday = mine && r.date === today && s.isCleaner && s.canClean;
  const remaining = ZONES.filter((z) => !s.byZone[z.id]);
  const partner = PEOPLE[partnerOf(r.user)];
  const canDelete = mine && r.date === today && isOnline(); // 오늘 내가 남긴 기록만 삭제
  if (from === "clean" || !["before-after", "goal-current"].includes(app.compareMode)) app.compareMode = "before-after";
  let deltaMain, deltaSub = "";
  if (!prev) deltaMain = `${topic(zone.name)} 이번이 첫 번째 청소 기록이에요.`;
  else {
    const d = (r.durationSec || 0) - (prev.durationSec || 0);
    deltaMain = Math.abs(d) < 3 ? "지난 청소와 비슷한 시간 동안 청소했어요."
      : d > 0 ? `지난 청소보다 ${fmtDur(d)} 더 오래 청소했어요!` : `지난 청소보다 ${fmtDur(-d)} 짧게 청소했어요.`;
    deltaSub = `${shortDate(prev.date)} ${PEOPLE[prev.user] || ""}님 기록과 비교`;
  }
  const backTo = () => {
    if (from === "calendar") go("calendar", {}, -1);
    else if (from === "report") go("report", { day: r.date, from: reportFrom }, -1);
    else go("home", {}, -1);
  };
  // 하단 버튼: [이 구역 기록 보내기] + [다음 구역 청소하기 / 마무리 / 돌아가기]
  const shareReason = r.syncError ? "서버에 저장된 뒤 보낼 수 있어요." : !isOnline() ? "공유 서버에 연결되지 않아 보낼 수 없어요." : "";
  const shareBtn = !mine ? ""
    : r.shared ? `<button class="btn sent" disabled>${ICON.check}${partner}님께 보냈어요</button>`
      : `<button class="btn tap" data-act="share" ${shareReason ? "disabled" : ""}>청소 기록을 ${partner}님께 보내기</button>`;
  const backLabel = from === "calendar" ? "캘린더로 돌아가기" : from === "report" ? "리포트로 돌아가기" : "돌아가기";
  const nextBtn = ownToday && remaining.length ? `<button class="btn soft tap" data-act="nextZone">다음 구역 청소하기</button>`
    : ownToday ? `<button class="btn soft tap" data-act="complete">오늘의 청소 마무리하기</button>`
      : `<button class="btn soft tap" data-act="back">${backLabel}</button>`;
  return {
    bar: bar({
      start: backBtn(),
      center: from === "clean" ? "청소 결과" : "",
      end: canDelete ? `<button class="icon-btn small tap" data-act="remove" aria-label="${zone.name} 청소 기록 삭제">${ICON.trash}</button>` : "",
    }),
    html: `
      <p class="eyebrow rise">${r.date === today ? "오늘" : shortDate(r.date)} · ${PEOPLE[r.user] || ""}님의 청소</p>
      <h1 class="title rise" style="--i:1">${r.date === today ? "오늘 " : ""}${topic(zone.name)}<br>이렇게 청소했어요!</h1>
      <div class="seg rise" style="--i:2" data-i="${app.compareMode === "goal-current" ? 1 : 0}" role="group" aria-label="비교 방식">
        <span class="seg-ind"></span>
        <button class="tap" data-act="mode" data-mode="before-after" aria-pressed="${app.compareMode === "before-after"}">청소 전 / 청소 후</button>
        <button class="tap" data-act="mode" data-mode="goal-current" aria-pressed="${app.compareMode === "goal-current"}">목표 상태 / 현재 상태</button>
      </div>
      <div class="compare-holder rise" style="--i:3">${compareFor(r, app.compareMode)}</div>
      <div class="compare-hint rise" style="--i:3">${hintFor(r, app.compareMode)}</div>
      <dl class="meta rise" style="--i:4">
        <div><dt>사용 도구</dt><dd>${esc(r.tool || "기록 없음")}</dd></div>
        <div><dt>청소 시간</dt><dd class="num">${fmtDur(r.durationSec)}</dd></div>
        <div><dt>청소 횟수</dt><dd class="num">${Number.isInteger(r.strokes) ? `${r.strokes}회` : "기록 없음"}</dd></div>
      </dl>
      <p class="delta rise" style="--i:5">${deltaMain}</p>
      ${deltaSub ? `<p class="fine rise" style="--i:5">${deltaSub}</p>` : ""}
      <p class="fine rise" style="--i:6;margin-top:14px">${clock(r.startedAt)} – ${clock(r.endedAt)} · ${esc(r.trackingStatus || "트래킹 정보 없음")}${Number.isFinite(r.activeSec) ? ` (반복 동작 ${fmtDur(r.activeSec)})` : ""}<br>청소 시간과 횟수는 청소 상태를 평가하는 기준이 아니에요.</p>
      ${r.syncError ? `<div class="notice warn"><b>공유 서버에 저장되지 않았어요</b><br>${esc(r.syncError)}<br>이 기록은 지금 이 기기에만 있어요.<button class="link tap" data-act="retrySync" style="margin-top:6px">${ICON.refresh}서버에 다시 저장하기</button></div>` : ""}
      ${r.shared ? `<p class="fine" style="margin-top:6px">${mine ? `${clock(r.sharedAt)}에 ${partner}님께 보낸 기록이에요.` : `${clock(r.sharedAt)}에 공유받은 기록이에요.`}</p>` : ""}`,
    foot: `<div class="stack">${shareBtn}${nextBtn}</div>${mine && !r.shared && shareReason ? `<p class="foot-caption">${shareReason}</p>` : ""}`,
    back: backTo,
    mount: (el) => {
      bindCompare($(".compare", el));
      bindGoalInput(el, r.zoneId, () => swapCompare(el, r));
    },
    actions: {
      back: backTo,
      share: async (t) => {
        t.disabled = true; // 두 번 눌러도 한 번만 전송
        t.innerHTML = `<span class="spinner"></span>보내는 중…`;
        try {
          await shareRecord(r);
          toast(`공유 완료 · ${partner}님께 ${zone.name} 기록을 보냈어요.`, 3200);
          softRefresh();
        } catch (error) {
          console.error("[공유 실패]", error);
          t.disabled = false;
          t.textContent = "다시 보내기";
          toast(`보내지 못했어요: ${errText(error)}`, 5000);
        }
      },
      // 휴지통: 확인 팝업 → 서버에서 이 구역의 오늘 기록 삭제 → 구역을 '청소 전'으로 되돌림
      remove: async (t) => {
        const ok = await confirmDialog({
          title: `${zone.name} 기록을 삭제할까요?`,
          text: `${r.shared ? `${partner}님께 보낸 기록도 함께 사라지고, ` : ""}${topic(zone.name)} 청소 전 상태로 돌아가요. 다른 구역과 목표 사진은 그대로예요.`,
          ok: "삭제",
        });
        if (!ok) return;
        t.disabled = true;
        try {
          await deleteRecord(r);
          app.selectedZone = r.zoneId; // 바로 다시 청소할 수 있게 선택해 둠
          toast(`${zone.name} 기록을 삭제했어요. 다시 청소할 수 있어요.`, 3200);
          go("home", {}, -1);
        } catch (error) {
          console.error("[삭제 실패]", error);
          t.disabled = false;
          toast(`삭제하지 못했어요: ${errText(error)}`, 5000);
        }
      },
      retrySync: async (t) => {
        t.disabled = true;
        t.innerHTML = `<span class="spinner"></span>서버에 저장하는 중…`;
        try {
          await retrySync(r);
          toast("공유 서버에 저장했어요.");
          softRefresh();
        } catch (error) {
          r.syncError = errText(error);
          t.disabled = false;
          t.innerHTML = `${ICON.refresh}서버에 다시 저장하기`;
          toast(`다시 저장하지 못했어요: ${r.syncError}`, 5000);
        }
      },
      mode: (t, e, el) => {
        const mode = t.dataset.mode;
        if (mode === app.compareMode) return;
        app.compareMode = mode;
        $(".seg", el).dataset.i = mode === "goal-current" ? "1" : "0";
        $$(".seg button", el).forEach((b) => b.setAttribute("aria-pressed", String(b === t)));
        swapCompare(el, r);
      },
      goalFromRecord: async (t, e, el) => {
        const src = photo(r, "after");
        if (!src) return;
        t.disabled = true;
        try {
          await saveGoal(r.zoneId, await (await fetch(src)).blob());
          toast(`${zone.name}의 목표 상태 사진으로 등록했어요.`);
          swapCompare(el, r);
        } catch (error) {
          t.disabled = false;
          toast(`등록하지 못했어요: ${errText(error)}`, 4200);
        }
      },
      nextZone: () => go("home", {}, -1),
      complete: () => go("complete"),
    },
  };
};
function compareFor(r, mode) {
  const after = photo(r, "after");
  const [base, l, rt] = mode === "before-after" ? [photo(r, "before"), "청소 전", "청소 후"] : [goalFor(r.zoneId), "목표 상태", "현재 상태"];
  if (!base || !after)
    return `<div class="compare-empty"><b>비교할 사진이 없어요</b><span>${!after ? "청소 후 사진을 불러오지 못했어요." : "사진 한 장이 더 필요해요."}</span></div>`;
  return `<div class="compare" role="slider" tabindex="0" aria-label="${l}과 ${rt} 사진 비교" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50">
    <img class="base" src="${base}" alt="${l}" draggable="false"><img class="top" src="${after}" alt="${rt}" draggable="false">
    <span class="compare-tag l">${l}</span><span class="compare-tag r">${rt}</span>
    <span class="compare-line"></span><span class="compare-knob">${ICON.arrows}</span>
  </div>`;
}
function hintFor(r, mode) {
  if (mode === "before-after") return `<span class="caption">좌우로 밀어서 청소 전후를 비교해 보세요</span>`;
  return `<div class="goal-tools" style="width:100%">
    <span class="caption">${app.goals[r.zoneId] ? "직접 등록한 목표 사진" : "기본 목표 사진 (실제 공간)"}</span>
    <span class="goal-actions">${photo(r, "after") ? `<button class="link tap" data-act="goalFromRecord">이번 사진으로 등록</button>` : ""}<label class="link tap">사진 선택<input type="file" accept="image/*" hidden data-goal-input></label></span>
  </div>`;
}
function swapCompare(el, r) {
  const holder = $(".compare-holder", el);
  const pos = $(".compare", holder)?.style.getPropertyValue("--pos") || "50%";
  holder.classList.add("swap");
  setTimeout(() => {
    holder.innerHTML = compareFor(r, app.compareMode);
    $(".compare-hint", el).innerHTML = hintFor(r, app.compareMode);
    const box = $(".compare", holder);
    if (box) { box.style.setProperty("--pos", pos); bindCompare(box); }
    bindGoalInput(el, r.zoneId, () => swapCompare(el, r));
    requestAnimationFrame(() => holder.classList.remove("swap"));
  }, 160);
}
// 사진 비교 슬라이더: 손가락을 따라 즉시 움직이고, 탭하면 그 위치로 미끄러집니다.
// touch-action: pan-y 덕분에 세로 스크롤은 브라우저가, 가로 드래그는 슬라이더가 처리합니다.
function bindCompare(box) {
  if (!box) return;
  let pos = parseFloat(box.style.getPropertyValue("--pos")) || 50;
  let raf = 0, down = null, dragging = false;
  const apply = (value, glide) => {
    pos = clamp(value, 0, 100);
    box.classList.toggle("glide", Boolean(glide));
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      box.style.setProperty("--pos", `${pos}%`);
      box.setAttribute("aria-valuenow", String(Math.round(pos)));
    });
  };
  const at = (event) => {
    const rect = box.getBoundingClientRect();
    return ((event.clientX - rect.left) / rect.width) * 100;
  };
  box.addEventListener("pointerdown", (event) => {
    down = { x: event.clientX, id: event.pointerId };
    dragging = false;
    try { box.setPointerCapture(event.pointerId); } catch { /* 무시 */ }
  });
  box.addEventListener("pointermove", (event) => {
    if (!down || event.pointerId !== down.id) return;
    if (!dragging && Math.abs(event.clientX - down.x) > 3) { dragging = true; box.classList.add("dragging"); }
    if (dragging) apply(at(event), false);
  });
  const end = (event) => {
    if (!down) return;
    if (!dragging && event.type === "pointerup") apply(at(event), true);
    down = null;
    dragging = false;
    box.classList.remove("dragging");
  };
  box.addEventListener("pointerup", end);
  box.addEventListener("pointercancel", end);
  box.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      apply(pos + (event.key === "ArrowLeft" ? -5 : 5), true);
      event.preventDefault();
    }
  });
}

/* ── 10-2. 화면: 오늘의 청소 완료 ───────────────────────── */
PAGES.complete = () => {
  const s = todayState();
  if (!s.complete) { setTimeout(() => go("home", {}, -1)); return null; }
  const recs = ZONES.map((z) => s.byZone[z.id]);
  const total = recs.reduce((a, r) => a + (r.durationSec || 0), 0);
  const moves = recs.reduce((a, r) => a + (r.strokes || 0), 0);
  return {
    bar: bar({ start: backBtn() }),
    html: `
      <div class="done-wrap">
        <svg class="done-mark" viewBox="0 0 96 96" aria-hidden="true"><circle class="bg" cx="48" cy="48" r="47"/><circle class="ring" cx="48" cy="48" r="46"/><path class="tick" d="M30 49.5l12 12 24-26"/></svg>
        <h1 class="display rise" style="--i:6">오늘의 청소를<br>모두 마쳤어요!</h1>
        <p class="lead rise" style="--i:7">${ZONES.length}개 구역 · 총 ${fmtDur(total)} · 청소 ${moves}회</p>
        <div class="thumbs4">${recs.map((r, i) => `<figure style="--i:${i}"><img src="${photo(r, "after") || zoneById(r.zoneId).photo}" alt="${esc(r.zoneName)} 청소 후"><figcaption>${esc(zoneById(r.zoneId).name)}</figcaption></figure>`).join("")}</div>
      </div>`,
    foot: `<button class="btn tap" data-act="toCalendar">청소 캘린더로 가기</button>
      ${s.allShared ? "" : `<p class="foot-caption">아직 보내지 않은 구역 ${s.unshared.length}곳은 캘린더에서 ${PEOPLE[s.partner]}님께 보낼 수 있어요</p>`}`,
    back: () => go("home", {}, -1),
    actions: {
      toCalendar: () => {
        app.calMonth = s.today.slice(0, 7);
        app.selDay = s.today;
        go("calendar");
      },
    },
  };
};

/* ── 10-3. 화면: 공유된 청소 리포트 (보낸 기록만) ─────────── */
PAGES.report = ({ day, from = "home" }) => {
  const info = dayInfo(day);
  const recs = ZONES.map((z) => info.byZone[z.id]).filter((r) => r?.shared);
  if (!recs.length) { setTimeout(() => go("home", {}, -1)); return null; }
  const cleaner = recs[0].user;
  const total = recs.reduce((a, r) => a + (r.durationSec || 0), 0);
  const moves = recs.reduce((a, r) => a + (r.strokes || 0), 0);
  const start = recs.map((r) => r.startedAt).sort()[0];
  const end = recs.map((r) => r.endedAt).sort().pop();
  const back = () => (from === "calendar" ? go("calendar", {}, -1) : go("home", {}, -1));
  const missing = ZONES.filter((z) => !recs.some((r) => r.zoneId === z.id)).map((z) => z.name);
  return {
    bar: bar({ start: backBtn(), center: "청소 리포트" }),
    html: `
      <p class="eyebrow rise">${longDate(day)}</p>
      <h1 class="title rise" style="--i:1">${cleaner === app.user ? `${PEOPLE[partnerOf(cleaner)]}님께 보낸<br>청소 기록이에요` : `${PEOPLE[cleaner]}님이 ${day === todayKey() ? "오늘의 " : ""}청소 기록을<br>보냈어요!`}</h1>
      <div class="report-sum rise" style="--i:2">${avatar(cleaner, 44)}
        <div><p>${PEOPLE[cleaner]}님 · ${clock(start)} – ${clock(end)}</p><p class="caption">${recs.length}개 구역 · 총 ${fmtDur(total)} · 청소 ${moves}회</p></div></div>
      ${recs.map((r, i) => {
        const z = zoneById(r.zoneId);
        return `<button class="report-zone tap rise" style="--i:${i + 3}" data-act="record" data-id="${esc(r.id)}">
          <span class="rz-head"><b>${esc(z?.name || r.zoneName)}</b><span>${esc(r.tool)} · ${fmtDur(r.durationSec)} · ${r.strokes ?? 0}회</span></span>
          <span class="rz-pics">
            <figure><img src="${photo(r, "before") || z?.photo}" alt="${esc(r.zoneName)} 청소 전" loading="lazy"><figcaption>청소 전</figcaption></figure>
            <figure><img src="${photo(r, "after") || z?.photo}" alt="${esc(r.zoneName)} 청소 후" loading="lazy"><figcaption>청소 후</figcaption></figure>
          </span></button>`;
      }).join("")}
      ${missing.length ? `<p class="rz-missing">아직 공유되지 않은 구역: ${missing.join(", ")}</p>` : ""}`,
    foot: `<button class="btn soft tap" data-act="calendar">청소 캘린더 보기</button>`,
    back,
    actions: { record: (t) => go("record", { id: t.dataset.id, from: "report", reportFrom: from }) },
  };
};

/* ── 11. 화면: 청소 캘린더 ───────────────────────────────── */
function monthDays(ym) {
  const first = `${ym}-01`;
  const offset = (weekdayOf(first) + 6) % 7; // 월요일 시작
  return Array.from({ length: 42 }, (_, i) => addDays(first, i - offset));
}
function dayCell(key, ym) {
  const info = dayInfo(key);
  const today = todayKey();
  const who = info.records[0]?.user || info.owner;
  let marks = "";
  if (who) {
    const state = info.done === 0 ? "planned" : info.done >= ZONES.length ? "complete" : "partial";
    marks = `<i class="mk ${state}" style="--c:${PERSON[who].color}"></i>${info.sharedCount ? `<i class="mk shared"></i>` : ""}`;
  }
  const cls = [key.slice(0, 7) !== ym && "out", key === today && "today", key === app.selDay && "sel", key < today && "past"].filter(Boolean).join(" ");
  const label = `${longDate(key)}${info.owner ? `, ${PEOPLE[info.owner]}님 담당` : ""}${info.done ? `, ${info.done}개 구역 완료` : ""}${info.sharedCount ? `, ${info.sharedCount}개 구역 공유됨` : ""}`;
  return `<button class="day tap ${cls}" data-act="day" data-day="${key}" aria-pressed="${key === app.selDay}" aria-label="${label}" ${key === today ? 'aria-current="date"' : ""}>
    <span class="day-num num">${Number(key.slice(8))}</span><span class="day-marks">${marks}</span></button>`;
}
const gridHTML = (ym) => `<span class="sel-ind"></span>${monthDays(ym).map((k) => dayCell(k, ym)).join("")}`;
function dayDetail(key) {
  const info = dayInfo(key);
  const owner = info.owner;
  const today = todayKey();
  const head = `<div class="dd-head"><h2 class="dd-date">${longDate(key)}</h2>${owner ? `<span class="dd-owner" style="--c:${PERSON[owner].color}">${PEOPLE[owner]}님 담당</span>` : `<span class="dd-owner">청소 일정 없음</span>`}</div>`;
  if (info.records.length) {
    const recs = ZONES.map((z) => info.byZone[z.id]).filter(Boolean);
    const total = recs.reduce((a, r) => a + (r.durationSec || 0), 0);
    const start = recs.map((r) => r.startedAt).sort()[0];
    const end = recs.map((r) => r.endedAt).sort().pop();
    const shareText = info.sharedCount === info.done ? `<b>${info.done}개 구역 모두 공유</b>` : info.sharedCount ? `<b>${info.sharedCount}개 구역 공유</b>` : "아직 공유 전";
    const missing = ZONES.filter((z) => !info.byZone[z.id]).map((z) => z.name);
    return `${head}
      <p class="dd-status">${info.done === ZONES.length ? "모든 구역 완료" : `${ZONES.length}개 중 ${info.done}개 구역 완료`} · ${shareText}</p>
      <p class="caption" style="margin-top:2px">${clock(start)} – ${clock(end)} · 총 ${fmtDur(total)}</p>
      <div class="rows">${recs.map(recordRow).join("")}</div>
      ${missing.length ? `<p class="caption">남은 구역: ${missing.join(", ")}</p>` : ""}
      ${info.sharedCount ? `<button class="link tap" data-act="report" data-day="${key}">리포트로 보기 ${ICON.right}</button>` : ""}`;
  }
  let title, sub, art;
  if (!owner) {
    const n = nextDay(key, Boolean);
    title = "청소 일정이 없는 날이에요";
    sub = n ? `다음 청소는 ${shortDate(n)} · ${PEOPLE[ownerOn(n)]}님` : "";
    art = `<span class="avatar-pair">${avatar("seohyun", 48, true)}${avatar("yookyung", 48, true)}</span>`;
  } else {
    art = avatar(owner, 56, true);
    if (key > today) [title, sub] = [`${PEOPLE[owner]}님의 청소 예정일이에요`, "이날 청소하면 구역별 기록이 여기에 쌓여요."];
    else if (owner !== app.user) [title, sub] = ["아직 공유된 청소 기록이 없어요.", `${PEOPLE[owner]}님이 기록을 보내면 확인할 수 있어요.`];
    else if (key === today) [title, sub] = ["아직 오늘의 청소 기록이 없어요", "구역을 청소하면 기록이 여기에 쌓여요."];
    else [title, sub] = ["이날은 남은 청소 기록이 없어요", "청소를 하지 않은 날일 수 있어요."];
  }
  return `${head}<div class="empty">${art}<div><p class="empty-title">${title}</p><p class="caption">${sub}</p></div></div>`;
}
// 오늘 담당자: 아직 보내지 않은 구역이 있으면 한 번에 보내기 (네 구역을 모두 끝내지 않아도 됨)
function calendarFoot() {
  const s = todayState();
  const partner = PEOPLE[s.partner];
  const home = `<button class="btn soft tap" data-act="home">오늘의 화면으로</button>`;
  if (!s.isCleaner || !s.done) return home;
  if (s.allShared) return `<p class="foot-note sent">${ICON.check}${partner}님께 오늘의 기록을 보냈어요</p>${home}`;
  const reason = !isOnline() ? "공유 서버에 연결되지 않아 보낼 수 없어요."
    : s.unshared.some((r) => r.syncError) ? "서버에 저장되지 않은 기록이 있어요. 해당 구역 결과 화면에서 다시 저장해 주세요." : "";
  return `<button class="btn tap" data-act="share" ${reason ? "disabled" : ""}>남은 기록 ${s.unshared.length}개 ${partner}님께 보내기</button>
    ${reason ? `<p class="foot-caption">${reason}</p>` : ""}`;
}
PAGES.calendar = () => {
  const legendGray = "#9AA19C";
  return {
    bar: bar({ start: backBtn(), center: "청소 캘린더", end: userChip(true) }),
    html: `
      <div class="cal-head rise"><h1 class="cal-month" id="cal-month">${monthTitle(app.calMonth)}</h1>
        <div class="cal-nav"><button class="icon-btn tap" data-act="month" data-dir="-1" aria-label="이전 달">${ICON.left}</button><button class="icon-btn tap" data-act="month" data-dir="1" aria-label="다음 달">${ICON.right}</button></div></div>
      <div class="week rise">${["월", "화", "수", "목", "금", "토", "일"].map((d) => `<span>${d}</span>`).join("")}</div>
      <div class="cal-clip rise"><div class="cal-grid">${gridHTML(app.calMonth)}</div></div>
      <div class="legend rise" style="--i:1">
        <span><i class="mk complete" style="--c:${PERSON.seohyun.color}"></i>서현님</span>
        <span><i class="mk complete" style="--c:${PERSON.yookyung.color}"></i>유경님</span>
        <span><i class="mk planned" style="--c:${legendGray}"></i>예정</span>
        <span><i class="mk partial" style="--c:${legendGray}"></i>일부 완료</span>
        <span><i class="mk complete" style="--c:${legendGray}"></i>완료</span>
        <span><i class="mk shared"></i>공유됨</span>
      </div>
      <section class="day-detail rise" style="--i:2" id="day-detail" aria-live="polite">${dayDetail(app.selDay)}</section>`,
    foot: calendarFoot(),
    back: () => go("home", {}, -1),
    mount: (el) => requestAnimationFrame(() => placeIndicator(el, false)),
    actions: {
      day: (t, e, el) => {
        const key = t.dataset.day;
        if (key.slice(0, 7) !== app.calMonth) {
          app.selDay = key;
          changeMonth(el, key > `${app.calMonth}-31` ? 1 : -1);
          return;
        }
        if (key === app.selDay) return;
        app.selDay = key;
        $$(".cal-grid .day", el).forEach((d) => {
          const on = d.dataset.day === key;
          d.classList.toggle("sel", on);
          d.setAttribute("aria-pressed", String(on));
        });
        placeIndicator(el, true);
        showDetail(el);
      },
      month: (t, e, el) => changeMonth(el, Number(t.dataset.dir)),
      record: (t) => go("record", { id: t.dataset.id, from: "calendar" }),
      report: (t) => go("report", { day: t.dataset.day, from: "calendar" }),
      share: async (t) => {
        const s = todayState();
        t.disabled = true;
        t.innerHTML = `<span class="spinner"></span>보내는 중…`;
        try {
          await shareDay(s.today, app.user);
          toast(`공유 완료 · ${PEOPLE[s.partner]}님께 오늘의 청소 기록을 보냈어요.`, 4200);
          softRefresh();
        } catch (error) {
          console.error("[공유 실패]", error);
          t.disabled = false;
          t.textContent = "다시 보내기";
          toast(`보내지 못했어요: ${errText(error)}`, 5000);
        }
      },
      home: () => go("home", {}, -1),
    },
  };
};
// 선택한 날짜 위로 초록 원이 미끄러져 이동
function placeIndicator(el, animate) {
  const grid = $(".cal-grid:not(.leaving)", el);
  if (!grid) return;
  const ind = $(".sel-ind", grid);
  const cell = $(`.day[data-day="${app.selDay}"]`, grid);
  if (!cell) { ind.style.opacity = "0"; return; }
  const num = $(".day-num", cell);
  if (!animate) ind.style.transition = "none";
  ind.style.transform = `translate(${cell.offsetLeft + (cell.offsetWidth - num.offsetWidth) / 2}px, ${cell.offsetTop + num.offsetTop}px)`;
  ind.style.opacity = "1";
  if (!animate) { void ind.offsetWidth; ind.style.transition = ""; }
}
function showDetail(el) {
  const box = $("#day-detail", el);
  box.innerHTML = dayDetail(app.selDay);
  box.classList.remove("fade-up", "rise");
  void box.offsetWidth;
  box.classList.add("fade-up");
}
let monthBusy = false;
function changeMonth(el, dir) {
  if (monthBusy) return;
  monthBusy = true;
  app.calMonth = addMonths(app.calMonth, dir);
  const side = dir > 0 ? "next" : "prev";
  const clip = $(".cal-clip", el);
  const old = $(".cal-grid", clip);
  const grid = document.createElement("div");
  grid.className = `cal-grid in-${side}`;
  grid.innerHTML = gridHTML(app.calMonth);
  old.classList.add("leaving", `out-${side}`);
  clip.append(grid);
  const title = $("#cal-month", el);
  title.style.opacity = "0";
  setTimeout(() => { title.textContent = monthTitle(app.calMonth); title.style.opacity = "1"; }, 140);
  placeIndicator(el, false);
  showDetail(el);
  setTimeout(() => { old.remove(); grid.classList.remove(`in-${side}`); monthBusy = false; }, 310);
}

/* ── 12. 앱 시작 · 전역 이벤트 ─────────────────────────────── */
async function init() {
  await pending.open();
  stage.innerHTML = "";
  go("welcome", {}, null);
  // 첫 화면은 바로 보여 주고, 서버 연결은 뒤에서 진행하며 저장 상태 표시를 갱신
  await connectCloud();
  updateStoreNotes();
}
// 서버의 새 기록 확인: 변경이 있을 때만 화면 내용을 바꿉니다 (Realtime 대신 가벼운 주기 확인)
let polling = false;
async function pollCloud(force = false) {
  if (polling || !isOnline() || document.hidden || app.run || !LIVE_PAGES.includes(app.page)) return;
  polling = true;
  try {
    const sharedBefore = todayState().anyShared;
    if (await checkCloudChanges()) {
      const s = todayState();
      if (app.page === "home" && !s.isCleaner && s.anyShared && !sharedBefore) toast(`${PEOPLE[s.owner]}님이 보낸 새 청소 기록을 받았어요.`);
      softRefresh();
    }
  } catch (error) {
    console.warn("[공유 서버] 새 기록 확인 실패", error);
    if (force) toast(`공유 기록을 확인하지 못했어요: ${errText(error)}`, 4200);
  } finally {
    polling = false;
  }
}
setInterval(() => pollCloud(), POLL_MS);
window.addEventListener("focus", () => pollCloud());
window.addEventListener("online", () => {
  if (app.conn.state === "error") connectCloud().then(softRefresh);
  else pollCloud(true);
});
// 휴대폰의 뒤로 가기 버튼 → 앱 안의 이전 화면으로
history.replaceState({ app: 0 }, "");
history.pushState({ app: 1 }, "");
window.addEventListener("popstate", () => {
  if (app.back) { app.back(); history.pushState({ app: 1 }, ""); } else history.back();
});
// 화면을 벗어나면 카메라를 끕니다 (진행 중인 청소는 저장하지 않고 정리). 돌아오면 새 기록 확인
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (app.run) { app.interrupted = true; void cancelRun(); }
    else if (app.stream) { app.cameraPaused = true; stopCamera(); }
    return;
  }
  if (app.interrupted) {
    app.interrupted = false;
    go("home", {}, 0);
    toast("화면을 벗어나서 카메라를 껐어요. 진행 중이던 청소는 저장하지 않았어요.", 4200);
  } else if (app.cameraPaused) {
    app.cameraPaused = false;
    if (app.page === "setup") rerender();
  } else pollCloud(true);
});
window.addEventListener("pagehide", () => { if (app.run) void cancelRun(); else stopCamera(); });

init();
