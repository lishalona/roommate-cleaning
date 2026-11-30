"use strict";
/* =========================================================
   머리카락을 치우자! — 룸메이트 청소 기록 웹앱
   index.html(마크업·CSS) + sketch.js(로직) 두 파일로 동작합니다.

   목차
   1. 설정            7. 화면: 사용자 선택 · 홈
   2. 서비스 데이터    8. 화면: 도구 · 거치 · 청소 중
   3. 유틸리티         9. 움직임 트래킹 (MotionTracker + p5 오버레이)
   4. 저장소(IndexedDB) 10. 화면: 결과 · 완료 · 리포트
   5. Supabase 공유    11. 화면: 캘린더 · 공유
   6. 화면 전환(라우터) 12. 앱 시작 · 전역 이벤트
   ========================================================= */

/* ── 1. 설정 ─────────────────────────────────────────────
   Supabase 프로젝트 URL과 공개 키를 넣으면 두 휴대폰 간 공유가 켜집니다.
   - SUPABASE_URL: Project Settings → Data API(또는 API)의 Project URL  예) "https://abcdefgh.supabase.co"
   - SUPABASE_ANON_KEY: API Keys의 publishable 키("sb_publishable_…") 또는 legacy anon 키("eyJ…")
   ⚠ service_role 키, secret 키("sb_secret_…")는 절대 넣지 마세요. 넣으면 앱이 연결을 거부합니다.
   비워 두면 이 기기 안에서만 저장·공유(테스트 모드)됩니다. README.md 참고. */
const SUPABASE_URL = "https://cfqcbzwspvndbzncwznb.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_Djx5rYy9KTjg5s4Nxvpm-w_nRcYI3pp";
const PHOTO_BUCKET = "cleaning-photos";

/* ── 2. 서비스 데이터 ───────────────────────────────────── */
const DB_NAME = "hair-cleaning-v1";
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
const RECOGNIZE_MS = 10000; // 반복 청소 동작이 누적 10초 이상이면 '청소 동작 인식됨'

// 테스트용 날짜: index.html?date=2026-12-01 (공유 서버 미연결 상태에서만 동작)
const TEST_DATE = (() => {
  const value = new URLSearchParams(location.search).get("date") || "";
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !SUPABASE_URL.trim() ? value : "";
})();

/* ── 3. 유틸리티 ───────────────────────────────────────── */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const esc = (value = "") =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const uid = () =>
  crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const store = {
  get(key) {
    try {
      return localStorage.getItem(key) || "";
    } catch {
      return "";
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* 사생활 보호 모드 */
    }
  },
};

function realTodayKey() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
function todayKey() {
  return TEST_DATE || realTodayKey();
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
  const d = new Date(Date.UTC(y, m - 1 + n, 1, 12));
  return d.toISOString().slice(0, 7);
}
function weekdayOf(key) {
  return keyDate(key).getUTCDay();
}
function ownerOn(key) {
  return SCHEDULE[weekdayOf(key)] || "";
}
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
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}
function fmtDur(sec = 0) {
  const s = Math.max(0, Math.round(sec || 0));
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60),
    r = s % 60;
  if (m < 60) return r ? `${m}분 ${r}초` : `${m}분`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분`;
}
function fmtClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
function nextDayFor(user, fromKey) {
  for (let i = 1; i <= 7; i++) {
    const k = addDays(fromKey, i);
    if (ownerOn(k) === user) return k;
  }
  return "";
}
function nextAnyDay(fromKey) {
  for (let i = 1; i <= 7; i++) {
    const k = addDays(fromKey, i);
    if (ownerOn(k)) return k;
  }
  return "";
}
// 받침에 따라 조사 고르기 (서랍 밑은 / 문 뒤는)
function hasBatchim(word) {
  const c = word.charCodeAt(word.length - 1);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
}
const topic = (w) => w + (hasBatchim(w) ? "은" : "는");
const objectOf = (w) => w + (hasBatchim(w) ? "을" : "를");
const partnerOf = (user) => (user === "seohyun" ? "yookyung" : "seohyun");
const zoneById = (id) => ZONES.find((z) => z.id === id);
const userKey = (v) =>
  USERS.includes(v) ? v : USERS.find((k) => PEOPLE[k] === v) || v;

const ICON = {
  back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>`,
  left: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 6l-6 6 6 6"/></svg>`,
  right: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 6l6 6-6 6"/></svg>`,
  down: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10l5 5 5-5"/></svg>`,
  cal: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
  arrows: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/></svg>`,
  refresh: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/></svg>`,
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

const stage = $("#stage");
const toastEl = $("#toast");
function toast(message, ms = 2800) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => toastEl.classList.remove("show"), ms);
}

const app = {
  db: null,
  cloud: null,
  member: null,
  householdId: "",
  // 공유 서버 상태: connecting · online · error · local(서버 설정이 없을 때만)
  conn: { state: "local", detail: "", hint: "", at: "", syncAt: "" },
  sig: "",
  records: [],
  goals: {},
  user: "",
  pendingUser: userKey(store.get("cleaning-user")),
  page: "",
  params: {},
  view: null,
  back: null,
  selectedZone: null,
  zone: null,
  tool: "",
  stream: null,
  wakeLock: null,
  run: null,
  tracker: null,
  p5: null,
  resizeObs: null,
  calMonth: todayKey().slice(0, 7),
  selDay: todayKey(),
  compareMode: "before-after",
  lastProgress: 0,
  justDone: null,
};

/* ── 4. 저장소 (IndexedDB) ─────────────────────────────── */
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("records"))
        db.createObjectStore("records", { keyPath: "id" });
      if (!db.objectStoreNames.contains("goals"))
        db.createObjectStore("goals", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function idb(storeName, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = app.db.transaction(storeName, mode);
    const request = action(tx.objectStore(storeName));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    tx.onabort = () =>
      reject(tx.error || new Error("기기 저장소에 접근할 수 없어요."));
  });
}
const sortRecords = (list) =>
  list.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
async function loadLocalData() {
  const [records, goals] = await Promise.all([
    idb("records", "readonly", (s) => s.getAll()),
    idb("goals", "readonly", (s) => s.getAll()),
  ]);
  app.records = sortRecords(
    records.map((r) => ({ ...r, user: userKey(r.user) })),
  );
  app.goals = Object.fromEntries(goals.map((g) => [g.id, g.dataUrl]));
}
async function saveLocalRecord(record) {
  const { beforeBlob, afterBlob, ...plain } = record;
  await idb("records", "readwrite", (s) => s.put(plain));
}

/* ── 기록 조회 도우미 ── */
function visibleRecords() {
  return app.records.filter(
    (r) => r.endedAt && (r.user === app.user || r.shared),
  );
}
function latestByZone(records) {
  const map = {};
  for (const r of records)
    if (!map[r.zoneId] || String(r.startedAt) > String(map[r.zoneId].startedAt))
      map[r.zoneId] = r;
  return map;
}
function dayInfo(key) {
  const records = visibleRecords().filter((r) => r.date === key);
  const byZone = latestByZone(records);
  const done = ZONES.filter((z) => byZone[z.id]).length;
  return {
    key,
    owner: ownerOn(key),
    records,
    byZone,
    done,
    shared: records.some((r) => r.shared),
  };
}
function todayState() {
  const today = todayKey();
  const owner = ownerOn(today);
  const isCleaner = Boolean(owner) && owner === app.user;
  const recs = app.records.filter(
    (r) =>
      r.endedAt &&
      r.date === today &&
      r.user === owner &&
      (isCleaner || r.shared),
  );
  const byZone = latestByZone(recs);
  const done = ZONES.filter((z) => byZone[z.id]).length;
  const complete = done === ZONES.length;
  return {
    today,
    owner,
    isCleaner,
    recs,
    byZone,
    done,
    complete,
    partner: owner ? partnerOf(owner) : "",
    shared: complete && ZONES.every((z) => byZone[z.id].shared),
    anyShared: recs.some((r) => r.shared),
    // 서버 모드에서는 서버에 연결됐을 때만 청소를 기록할 수 있어요.
    canClean: isCleaner && (app.conn.state === "local" || isOnline()),
  };
}
function previousRecord(record) {
  return visibleRecords()
    .filter(
      (r) =>
        r.zoneId === record.zoneId &&
        r.id !== record.id &&
        String(r.startedAt) < String(record.startedAt),
    )
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))[0];
}
const photo = (r, kind) => r[`${kind}Url`] || r[`${kind}DataUrl`] || "";
const goalFor = (zoneId) => app.goals[zoneId] || zoneById(zoneId)?.photo || "";
/* ── 5. Supabase 공유 ─────────────────────────────────────
   이 링크로 접속한 모든 기기가 하나의 Supabase 데이터베이스(공개 시연용 'demo' 공간)를 함께 씁니다.
   로그인·등록·공유 공간 만들기는 없습니다. 첫 화면에서 서현/유경을 고르면 그 이름으로 기록합니다.
   ⚠ 이 링크의 기록과 사진은 링크를 아는 누구나 볼 수 있는 공개 시연용입니다.
     실제 개인 기록은 Supabase에서 space를 'private'로 바꾸면 링크에서 보이지 않게 됩니다(README 참고).
   연결 상태(app.conn.state)
   - connecting : 서버에 연결하는 중
   - online     : 서버 연결 완료 (이때만 저장·공유)
   - error      : 연결 실패 → 원인을 보여 주고, 로컬에 저장하고 성공한 것처럼 보이지 않음
   - local      : sketch.js에 서버 설정이 없을 때만 (개발용) */
const DB_TABLE = "cleanings";
const GOAL_TABLE = "goal_photos";
const SPACE = "demo"; // 사진 경로 앞부분도 demo/ 로 시작
const hasCloudConfig = () =>
  Boolean(SUPABASE_URL.trim() || SUPABASE_ANON_KEY.trim());
const isOnline = () => Boolean(app.cloud && app.conn.state === "online");
function setConn(state, detail = "", hint = "") {
  app.conn = { ...app.conn, state, detail, hint, at: new Date().toISOString() };
  if (state === "error")
    console.error("[공유 서버] 연결 실패:", detail, hint ? `\n→ ${hint}` : "");
  else console.info(`[공유 서버] ${state}${detail ? ` · ${detail}` : ""}`);
}
// 설정값 자체의 문제를 서버에 묻기 전에 확인합니다.
function configProblem() {
  const url = SUPABASE_URL.trim();
  const key = SUPABASE_ANON_KEY.trim();
  if (!url || !key)
    return {
      detail: "Project URL 또는 공개 키 중 하나가 비어 있어요.",
      hint: "sketch.js 맨 위의 SUPABASE_URL과 SUPABASE_ANON_KEY를 둘 다 채워 주세요.",
    };
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/?$/i.test(url))
    return {
      detail: `Project URL 형식이 올바르지 않아요: ${url}`,
      hint: "https://프로젝트ID.supabase.co 형태로, 뒤에 /rest/v1 등을 붙이지 말고 넣어 주세요.",
    };
  if (/^sb_secret_/i.test(key))
    return {
      detail: "secret 키가 들어 있어요.",
      hint: "secret 키는 모든 권한을 가진 키라서 웹페이지에 넣으면 안 돼요. Supabase에서 이 키를 즉시 폐기(roll)하고 publishable 키를 넣어 주세요.",
    };
  if (key.startsWith("eyJ")) {
    try {
      const payload = JSON.parse(
        atob(key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
      );
      if (payload.role === "service_role")
        return {
          detail: "service_role 키가 들어 있어요.",
          hint: "service_role 키는 RLS를 무시하는 관리자 키예요. Supabase에서 JWT secret을 교체하고 anon(공개) 키를 넣어 주세요.",
        };
      const ref = url.match(/^https:\/\/([a-z0-9-]+)\./i)?.[1];
      if (payload.ref && ref && payload.ref !== ref)
        return {
          detail: `공개 키가 다른 프로젝트(${payload.ref})의 키예요.`,
          hint: `Project URL(${ref})과 같은 프로젝트의 anon 키를 넣어 주세요.`,
        };
    } catch {
      return {
        detail: "공개 키 형식을 읽을 수 없어요.",
        hint: "키를 복사할 때 앞뒤가 잘리지 않았는지 확인해 주세요.",
      };
    }
  } else if (!/^sb_publishable_/i.test(key))
    return {
      detail: "공개 키 형식이 올바르지 않아요.",
      hint: "sb_publishable_로 시작하는 키나 eyJ로 시작하는 legacy anon 키를 넣어 주세요.",
    };
  if (!window.supabase?.createClient)
    return {
      detail: "Supabase 라이브러리(CDN)를 불러오지 못했어요.",
      hint: "인터넷 연결이나 광고 차단 확장 프로그램이 cdn.jsdelivr.net을 막고 있지 않은지 확인한 뒤 새로고침해 주세요.",
    };
  return null;
}
// Supabase 오류를 원인과 해결 방법이 보이는 한국어 안내로 바꿉니다.
function explainError(error) {
  const msg = String(error?.message || error || "알 수 없는 오류");
  const code = String(error?.code || error?.error_code || "");
  const status = Number(error?.status || error?.statusCode || 0);
  const raw = `${code ? `[${code}] ` : ""}${msg}`;
  const rules = [
    [
      /anonymous sign-?ins are disabled|anonymous_provider_disabled/i,
      "Supabase에서 익명 로그인이 꺼져 있어요.",
      "Authentication → Sign In / Providers → 'Allow anonymous sign-ins'를 켜고 저장해 주세요.",
    ],
    [
      /invalid api key|no api key|apikey|jwt|invalid_api_key|unregistered api key/i,
      "공개 키가 올바르지 않아요.",
      "sketch.js의 SUPABASE_ANON_KEY가 이 프로젝트의 publishable(또는 anon) 키인지 확인해 주세요.",
    ],
    [
      /서버 응답 시간 초과|timeout/i,
      "서버 응답이 너무 늦어요.",
      "인터넷 연결을 확인하고 '다시 연결하기'를 눌러 주세요. 계속되면 Supabase 프로젝트가 일시 중지(Paused)되지 않았는지 확인해 주세요.",
    ],
    [
      /failed to fetch|networkerror|load failed|network request failed/i,
      "서버에 접속하지 못했어요.",
      "Project URL이 맞는지, 인터넷에 연결되어 있는지, 프로젝트가 일시 중지(Paused)되지 않았는지 확인해 주세요.",
    ],
    [
      /rate limit|too many requests|over_request_rate_limit/i,
      "짧은 시간에 너무 많이 요청했어요.",
      "잠시 뒤 다시 시도해 주세요. (익명 로그인은 IP당 시간 제한이 있어요)",
    ],
    [
      /could not find the (table|relation)|relation .* does not exist|PGRST205|42P01/i,
      "데이터베이스 테이블이 없어요.",
      "SQL Editor에서 supabase-schema.sql 전체를 실행했는지 확인해 주세요.",
    ],
    [
      /could not find the function|PGRST202|42883/i,
      "서버 함수가 최신이 아니에요.",
      "SQL Editor에서 최신 supabase-schema.sql(또는 안내된 추가 SQL)을 다시 실행해 주세요.",
    ],
    [
      /column .* does not exist|PGRST204|42703/i,
      "데이터베이스 구조가 최신이 아니에요.",
      "최신 supabase-schema.sql을 SQL Editor에서 다시 실행해 주세요.",
    ],
    [
      /bucket not found/i,
      "사진 저장소(cleaning-photos)가 없어요.",
      "supabase-schema.sql의 storage 부분까지 실행됐는지 확인해 주세요.",
    ],
    [
      /row-level security|violates row-level|permission denied|42501|unauthorized|403/i,
      "서버 접근 권한 때문에 거절됐어요.",
      "최신 supabase-schema.sql을 SQL Editor에서 실행했는지 확인해 주세요. (RLS를 끄지 마세요)",
    ],
    [
      /already exists|duplicate|23505|409/i,
      "이미 같은 기록이나 파일이 있어요.",
      "화면을 새로고침한 뒤 다시 시도해 주세요.",
    ],
  ];
  const probe = `${raw} ${status || ""}`;
  const hit = rules.find(([re]) => re.test(probe));
  return hit
    ? { detail: hit[1], hint: hit[2], raw }
    : { detail: msg, hint: "", raw };
}
const errText = (error) => {
  const e = explainError(error);
  return e.hint ? `${e.detail} ${e.hint}` : e.detail;
};

// 서버 연결 → 최신 기록 불러오기. 실패하면 error 상태로 남깁니다.
function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("서버 응답 시간 초과"), { code: "timeout" })), ms); }),
  ]).finally(() => clearTimeout(timer));
}
// 동시에 여러 번 불려도 한 번만 연결합니다.
function connectCloud() {
  if (!app.connecting)
    app.connecting = connectOnce().finally(() => {
      app.connecting = null;
    });
  return app.connecting;
}
async function connectOnce() {
  if (!hasCloudConfig()) {
    app.cloud = null;
    setConn("local");
    return false;
  }
  const problem = configProblem();
  if (problem) {
    app.cloud = null;
    setConn("error", problem.detail, problem.hint);
    return false;
  }
  setConn("connecting");
  try {
    app.cloud =
      app.cloud ||
      window.supabase.createClient(
        SUPABASE_URL.trim(),
        SUPABASE_ANON_KEY.trim(),
        {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        },
      );
    // 서버가 응답하지 않으면 '연결 중'에 멈춰 있지 않도록 시간 제한 뒤 실패로 처리합니다.
    await withTimeout(refreshCloud(), 25000);
    setConn("online", "공개 시연용 데이터");
    return true;
  } catch (error) {
    app.records = [];
    app.goals = {};
    const e = explainError(error);
    setConn(
      "error",
      e.detail,
      [e.hint, `서버 응답: ${e.raw}`].filter(Boolean).join("\n"),
    );
    return false;
  }
}
async function signedUrls(paths) {
  const list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return {};
  const { data, error } = await app.cloud.storage
    .from(PHOTO_BUCKET)
    .createSignedUrls(list, 3600);
  if (error) throw error;
  return Object.fromEntries(
    data.filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]),
  );
}
const recordFromRow = (row, urls) => ({
  id: row.id,
  cloudId: row.id,
  date: row.cleaning_day,
  user: userKey(row.cleaner_name),
  cleanerId: row.cleaner_id,
  zoneId: row.zone_id,
  zoneName: row.zone_name,
  tool: row.tool,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  durationSec: row.duration_seconds,
  strokes: row.stroke_count,
  activeSec: row.active_seconds,
  axis: row.motion_axis,
  trackingStatus: row.tracking_status,
  shared: row.shared,
  sharedAt: row.shared_at,
  shareScope: row.shared ? "cloud" : "",
  beforePath: row.before_path,
  afterPath: row.after_path,
  beforeUrl: urls[row.before_path] || "",
  afterUrl: urls[row.after_path] || "",
});
// 서버의 최신 기록으로 화면 데이터를 바꿉니다. 서버 연결 중에는 이 기기의 테스트 기록을 섞지 않습니다.
async function refreshCloud() {
  if (!app.cloud) {
    await loadLocalData();
    return;
  }
  // 서버 저장에 실패해 재시도를 기다리는 기록만 이 기기 저장소에서 가져옵니다.
  await loadLocalData();
  const pending = app.records.filter((r) => r.cloudId && r.syncError);
  const { data, error } = await app.cloud
    .from(DB_TABLE)
    .select("*")
    .not("ended_at", "is", null)
    .order("started_at", { ascending: false });
  if (error) throw error;
  const urls = await signedUrls(
    data.flatMap((row) => [row.before_path, row.after_path]),
  );
  const remote = data.map((row) => recordFromRow(row, urls));
  const remoteIds = new Set(remote.map((r) => r.id));
  app.records = sortRecords([
    ...remote,
    ...pending.filter((r) => !remoteIds.has(r.id)),
  ]);
  const { data: goals, error: goalError } = await app.cloud
    .from(GOAL_TABLE)
    .select("zone_id,photo_path,updated_at");
  if (goalError) throw goalError;
  const goalUrls = await signedUrls(goals.map((g) => g.photo_path));
  app.goals = {};
  for (const g of goals)
    if (goalUrls[g.photo_path]) app.goals[g.zone_id] = goalUrls[g.photo_path];
  app.sig = signature(data, goals);
  app.conn.syncAt = new Date().toISOString();
  app.fullAt = Date.now();
}
const signature = (rows, goals) =>
  rows
    .map((r) => `${r.id}:${r.shared ? 1 : 0}`)
    .sort()
    .join(",") +
  "|" +
  goals
    .map((g) => `${g.zone_id}:${g.updated_at}`)
    .sort()
    .join(",");
// 가벼운 변경 확인: id·공유 여부만 받아 보고, 달라졌거나 사진 링크가 만료될 때만 전체를 다시 불러옵니다.
async function checkCloudChanges() {
  if (!isOnline()) return false;
  const [{ data, error }, { data: goals, error: goalError }] =
    await Promise.all([
      app.cloud
        .from(DB_TABLE)
        .select("id,shared")
        .not("ended_at", "is", null),
      app.cloud.from(GOAL_TABLE).select("zone_id,updated_at"),
    ]);
  if (error || goalError) throw error || goalError;
  app.conn.syncAt = new Date().toISOString();
  if (
    signature(data, goals) === app.sig &&
    Date.now() - (app.fullAt || 0) < 45 * 60 * 1000
  )
    return false;
  await refreshCloud();
  return true;
}
async function uploadPhoto(path, blob, upsert = false) {
  const { error } = await app.cloud.storage
    .from(PHOTO_BUCKET)
    .upload(path, blob, { upsert, contentType: "image/jpeg" });
  if (error) {
    // 재시도 중 이미 올라간 사진이면 그대로 사용
    if (
      !upsert &&
      /already exists|duplicate|409/i.test(
        `${error.message} ${error.statusCode || ""}`,
      )
    )
      return path;
    throw error;
  }
  return path;
}

/* ── 6. 화면 전환(라우터) ─────────────────────────────────
   go(페이지, 매개변수, 방향)  방향: 1=다음(오른쪽에서), -1=이전(왼쪽에서), 0=제자리 페이드, null=애니메이션 없음 */
const PAGES = {};
let navLock = false;
const NAV_MS = 300;
function go(name, params = {}, dir = 1) {
  if (navLock) {
    setTimeout(() => go(name, params, dir), 60);
    return;
  }
  if (!["setup", "camera"].includes(name)) stopCamera();
  const view = PAGES[name](params);
  if (!view) return;
  const el = document.createElement("section");
  el.className = `page page-${name} ${view.cls || ""}`;
  el.innerHTML =
    (view.bar || "") +
    `<div class="body">${view.html}</div>` +
    (view.foot ? `<footer class="foot">${view.foot}</footer>` : "");
  const old = [...stage.children].find((c) => !c.classList.contains("leaving"));
  app.page = name;
  app.params = params;
  app.view = view;
  app.back = view.back || null;
  el.addEventListener("click", (event) => onAction(event, view, el));
  if (dir === -1) el.classList.add("no-rise");
  stage.append(el);
  if (old && dir !== null && old.classList.contains("page")) {
    const kind = dir > 0 ? "fwd" : dir < 0 ? "back" : "fade";
    navLock = true;
    old.classList.add("leaving", `out-${kind}`);
    el.classList.add(`in-${kind}`);
    setTimeout(
      () => {
        old.remove();
        el.classList.remove(`in-${kind}`);
        navLock = false;
      },
      kind === "fade" ? 240 : NAV_MS + 20,
    );
  } else if (old) old.remove();
  view.mount?.(el);
}
function rerender() {
  go(app.page, app.params, 0);
}
const COMMON = {
  back: () => app.back?.(),
  switch: () => {
    app.pendingUser = app.user;
    go("welcome", {}, -1);
  },
  calendar: () => openCalendar(),
  server: () => go("server", { from: app.page, fromParams: app.params }),
};
function onAction(event, view, el) {
  const target = event.target.closest("[data-act]");
  if (!target || !el.contains(target)) return;
  if (navLock || el.classList.contains("leaving") || target.disabled) return;
  const fn = view.actions?.[target.dataset.act] || COMMON[target.dataset.act];
  if (fn) fn(target, event, el);
}
// 터치 피드백: 누르는 동안 살짝 축소
let pressed = null;
document.addEventListener(
  "pointerdown",
  (event) => {
    const t = event.target.closest(".tap");
    if (!t || t.disabled) return;
    pressed = t;
    t.classList.add("is-pressed");
  },
  { passive: true },
);
const release = () => {
  if (pressed) {
    pressed.classList.remove("is-pressed");
    pressed = null;
  }
};
["pointerup", "pointercancel", "dragstart"].forEach((type) =>
  document.addEventListener(type, release, { passive: true }),
);
document.addEventListener(
  "pointermove",
  (event) => {
    if (
      pressed &&
      !pressed.contains(document.elementFromPoint(event.clientX, event.clientY))
    )
      release();
  },
  { passive: true },
);

/* ── 화면 조각 ── */
function bar({ start = "", center = "", end = "" } = {}) {
  return `<header class="bar"><div class="bar-side">${start}</div><div class="bar-center">${center}</div><div class="bar-side end">${end}</div></header>`;
}
const backBtn = () =>
  `<button class="icon-btn tap" data-act="back" aria-label="뒤로 가기">${ICON.back}</button>`;
const calBtn = () =>
  `<button class="icon-btn tap" data-act="calendar" aria-label="청소 캘린더">${ICON.cal}</button>`;
const userChip = (compact = false) =>
  `<button class="user-chip tap ${compact ? "compact" : ""}" data-act="switch" aria-label="사용자 변경, 현재 ${PEOPLE[app.user]}님">${avatar(app.user, 32)}${compact ? "" : `<span>${PEOPLE[app.user]}님</span>${ICON.down}`}</button>`;
const steps = (n) =>
  `<div class="steps" role="img" aria-label="청소 준비 ${n}/3단계">${[1, 2, 3].map((i) => `<i class="${i <= n ? "on" : ""}"></i>`).join("")}</div>`;
function avatar(user, size = 40, gray = false) {
  const p = PERSON[user];
  if (!p) return "";
  return `<span class="avatar ${gray ? "gray" : ""}" style="--s:${size}px;--hx:${p.hx};--hy:${p.hy}"><img src="assets/${p.art}_${gray ? "gray" : "green"}.png" alt="" draggable="false"></span>`;
}
// 지금 어떤 저장 방식으로 동작 중인지 항상 보여 줍니다. 누르면 연결 상태 화면으로 이동해요.
const CONN_LABEL = {
  online: "공유 서버 연결 완료",
  connecting: "공유 서버 연결 중",
  error: "공유 서버 연결 실패",
  local: "이 기기에만 저장됨",
};
function storeNote() {
  const st = app.conn.state;
  const sub = {
    online: "공개 시연용",
    error: "눌러서 원인 보기",
    local: "다른 기기로 전송 안 됨",
    connecting: "",
  }[st];
  return `<button class="store-note tap is-${st}" data-act="server" aria-label="저장 상태: ${CONN_LABEL[st]}. 자세히 보기"><i></i><span><b>${CONN_LABEL[st]}</b>${sub ? ` · ${sub}` : ""}</span></button>`;
}
function recordRow(r) {
  const zone = zoneById(r.zoneId);
  const before = photo(r, "before") || zone?.photo || "";
  const after = photo(r, "after") || zone?.photo || "";
  return `<button class="row tap" data-act="record" data-id="${esc(r.id)}" aria-label="${esc(r.zoneName)} 청소 결과 보기">
    <span class="row-thumbs"><img src="${before}" alt="" loading="lazy"><img src="${after}" alt="" loading="lazy"></span>
    <span><span class="row-title">${esc(zone?.name || r.zoneName)}</span>
      <span class="row-sub">${clock(r.startedAt)} · ${esc(r.tool || "도구 미기록")} · ${fmtDur(r.durationSec)} · ${Number.isInteger(r.strokes) ? `${r.strokes}회` : "횟수 없음"}</span></span>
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
      ${TEST_DATE ? `<p class="test-chip rise">테스트 날짜로 보는 중</p>` : ""}
      <header class="hello rise" style="--i:0">
        <p class="date">${longDate(today)}</p>
        <h1>머리카락을 치우자!</h1>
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
        $$(".choice", el).forEach((c) =>
          c.setAttribute("aria-pressed", String(c === t)),
        );
        $('[data-act="next"]', el).disabled = false;
      },
      next: (t) => enterAs(app.pendingUser, t),
    },
  };
};
async function enterAs(user, button) {
  if (!user) return;
  app.user = user;
  store.set("cleaning-user", user);
  app.selectedZone = null;
  if (app.conn.state !== "local") {
    button.disabled = true;
    button.innerHTML = `<span class="spinner"></span>공유 서버 연결 중…`;
    if (app.conn.state === "online") {
      try {
        await refreshCloud();
      } catch (error) {
        toast(`최신 기록을 불러오지 못했어요: ${errText(error)}`, 4200);
      }
    } else await connectCloud();
    button.disabled = false;
    button.textContent = "다음";
    // 연결 화면 없이 바로 이동하되, 서버에 연결되지 않았으면 로컬로 넘어가지 않고 알려 줍니다.
    if (app.conn.state === "error")
      toast(`공유 서버 연결 실패: ${app.conn.detail} 아래 저장 상태를 눌러 원인을 확인해 주세요.`, 5000);
  }
  go("home");
}

/* ── 7-2. 화면: 홈 (담당자 / 비담당자 / 일정 없는 날) ───── */
PAGES.home = () => {
  if (!app.user) {
    setTimeout(() => go("welcome", {}, null));
    return null;
  }
  const s = todayState();
  const base = {
    bar: bar({ start: userChip(), end: calBtn() }),
    back: () => COMMON.switch(),
  };
  if (!s.owner) return { ...base, ...homeFree(s) };
  return { ...base, ...(s.isCleaner ? homeCleaner(s) : homeViewer(s)) };
};
function zoneTile(
  zone,
  { state, label, selected = false, i = 0, pop = false },
) {
  return `<button class="zone tap ${state} rise" data-act="zone" data-zone="${zone.id}" aria-pressed="${selected}" style="--i:${i}" aria-label="${zone.name}, ${label}">
    <span class="zone-photo"><img src="${zone.photo}" alt="" draggable="false">${state === "done" ? `<span class="zone-check ${pop ? "pop" : ""}">${ICON.check}</span>` : ""}</span>
    <span class="zone-text"><span class="zone-name">${zone.name}</span><span class="zone-state">${label}</span></span>
  </button>`;
}
function homeCleaner(s) {
  const sel =
    app.selectedZone && !s.byZone[app.selectedZone] ? app.selectedZone : null;
  const pct = Math.round((s.done / ZONES.length) * 100);
  const from = app.lastProgress;
  app.lastProgress = pct;
  const pop = app.justDone;
  app.justDone = null;
  const startLabel = (id) =>
    id ? `${zoneById(id).name} 청소하기` : "청소할 구역을 선택해 주세요";
  let foot;
  if (!s.canClean)
    foot = `<button class="btn soft tap" data-act="calendar">청소 캘린더 보기</button>`;
  else if (s.complete)
    foot = s.shared
      ? `<p class="foot-note sent">${ICON.check}${PEOPLE[s.partner]}님께 오늘의 기록을 보냈어요</p><button class="btn soft tap" data-act="calendar">청소 캘린더 보기</button>`
      : `<button class="btn tap" data-act="complete">오늘의 청소 마무리하기</button>`;
  else
    foot = `<button class="btn tap" data-act="start" ${sel ? "" : "disabled"}>${startLabel(sel)}</button>`;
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
          state: r ? "done" : "todo",
          label: r ? `청소 완료 · ${fmtDur(r.durationSec)}` : "청소 전",
          selected: sel === z.id,
          i: i + 3,
          pop: pop === z.id,
        });
      }).join("")}</div>
      ${!s.canClean ? `<p class="notice">공유 서버에 연결되지 않아 지금은 청소를 기록할 수 없어요. 아래 저장 상태를 눌러 확인해 주세요.</p>` : ""}
      ${storeNote()}`,
    foot,
    mount: (el) => {
      const fill = $(".progress i", el);
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          fill.style.width = `${fill.dataset.to}%`;
        }),
      );
    },
    actions: {
      zone: (t, e, el) => {
        const id = t.dataset.zone;
        if (s.byZone[id]) {
          go("record", { id: s.byZone[id].id, from: "home" });
          return;
        }
        if (!s.canClean) {
          toast(`${PEOPLE[app.user]}님 휴대폰에서 청소를 기록할 수 있어요.`);
          return;
        }
        app.selectedZone = app.selectedZone === id ? null : id;
        $$(".zone", el).forEach((z) =>
          z.setAttribute(
            "aria-pressed",
            String(z.dataset.zone === app.selectedZone),
          ),
        );
        const btn = $('[data-act="start"]', el);
        btn.disabled = !app.selectedZone;
        btn.textContent = startLabel(app.selectedZone);
      },
      start: () => {
        app.zone = zoneById(app.selectedZone);
        app.tool = "";
        go("tool");
      },
      complete: () => go("complete"),
    },
  };
}
function homeViewer(s) {
  const owner = PEOPLE[s.owner];
  const sharedAt = s.recs
    .filter((r) => r.shared)
    .map((r) => r.sharedAt || r.endedAt)
    .sort()
    .pop();
  return {
    html: `
      <p class="eyebrow rise">${longDate(s.today)}</p>
      <h1 class="display rise" style="--i:1">오늘은 ${owner}님이<br>청소하는 날이에요</h1>
      <div class="share-state ${s.anyShared ? "on" : ""} rise" style="--i:2">
        ${avatar(s.owner, 48, !s.anyShared)}
        <div>
          <p class="ss-title">${s.anyShared ? `${owner}님이 오늘의 청소 기록을 보냈어요!` : "아직 공유된 청소 기록이 없어요."}</p>
          <p class="ss-sub">${s.anyShared ? `${clock(sharedAt)} · ${s.done}개 구역 · ${s.recs.find((r) => r.shared)?.shareScope === "cloud" ? "공유 서버로 받음" : "이 기기에서 공유됨 · 테스트"}` : `${owner}님이 청소를 마치고 기록을 보내면 여기에서 볼 수 있어요.`}</p>
        </div>
      </div>
      <h2 class="section-label rise" style="--i:3">오늘의 청소 구역</h2>
      <div class="zone-grid">${ZONES.map((z, i) =>
        zoneTile(z, {
          state: s.byZone[z.id] ? "done" : "wait",
          label: s.byZone[z.id]
            ? `청소 완료 · ${fmtDur(s.byZone[z.id].durationSec)}`
            : s.anyShared
              ? "기록 없음"
              : "공유 전",
          i: i + 3,
        }),
      ).join("")}</div>
      ${isOnline() ? `<button class="link tap" data-act="refresh" style="align-self:center;margin-top:14px">${ICON.refresh}공유 기록 새로고침</button>` : ""}
      ${storeNote()}`,
    foot: s.anyShared
      ? `<button class="btn tap" data-act="report">공유받은 기록 보기</button>`
      : `<button class="btn soft tap" data-act="calendar">청소 캘린더 보기</button>`,
    actions: {
      zone: (t) => {
        const r = s.byZone[t.dataset.zone];
        if (r) go("record", { id: r.id, from: "home" });
        else
          toast(
            s.anyShared
              ? "이 구역은 공유된 기록이 없어요."
              : `${owner}님이 기록을 보내면 확인할 수 있어요.`,
          );
      },
      report: () => go("report", { day: s.today, from: "home" }),
      refresh: async (t) => {
        t.disabled = true;
        try {
          await refreshCloud();
          rerender();
          toast("공유 서버에서 최신 기록을 불러왔어요.");
        } catch (error) {
          t.disabled = false;
          toast(`새로고침하지 못했어요: ${errText(error)}`, 4200);
        }
      },
    },
  };
}
function homeFree(s) {
  const nextKey = nextAnyDay(s.today);
  const nextOwner = ownerOn(nextKey);
  const days = [...new Set(visibleRecords().map((r) => r.date))]
    .filter((d) => d <= s.today)
    .sort()
    .reverse();
  const last = days[0] ? dayInfo(days[0]) : null;
  return {
    html: `
      <p class="eyebrow rise">${longDate(s.today)}</p>
      <h1 class="display rise" style="--i:1">오늘은 청소 일정이<br>없는 날이에요!</h1>
      <p class="lead rise" style="--i:2">다음 청소는 <b>${shortDate(nextKey)}</b>, ${PEOPLE[nextOwner]}님 차례예요.</p>
      <div class="free-people rise" style="--i:3">${USERS.map((u) => {
        const k = nextDayFor(u, s.today);
        return `<div class="free-person ${u === nextOwner ? "next" : ""}" style="--cx:${PERSON[u].cx}">
          <span class="choice-art"><img src="assets/${PERSON[u].art}_${u === nextOwner ? "green" : "gray"}.png" alt="" draggable="false"></span>
          <p>${PEOPLE[u]}님<span>다음 청소 ${shortDate(k)}</span></p></div>`;
      }).join("")}</div>
      <h2 class="section-label rise" style="--i:4">최근 청소 기록</h2>
      <div class="rise" style="--i:5">${
        last
          ? `<p class="caption">${longDate(last.key)} · ${PEOPLE[last.records[0].user]}님</p><div class="rows">${ZONES.map(
              (z) => last.byZone[z.id],
            )
              .filter(Boolean)
              .map(recordRow)
              .join("")}</div>`
          : `<p class="caption">아직 확인할 수 있는 청소 기록이 없어요. 첫 기록이 공유되면 여기에 표시돼요.</p>`
      }</div>
      ${storeNote()}`,
    foot: `<button class="btn soft tap" data-act="calendar">청소 캘린더 보기</button>`,
    actions: {
      record: (t) => go("record", { id: t.dataset.id, from: "home" }),
    },
  };
}

/* ── 8. 화면: 도구 선택 ─────────────────────────────────── */
PAGES.tool = () => {
  const zone = app.zone;
  if (!zone) {
    setTimeout(() => go("home", {}, -1));
    return null;
  }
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
        $$(".choice", el).forEach((c) =>
          c.setAttribute("aria-pressed", String(c === t)),
        );
        $('[data-act="next"]', el).disabled = false;
      },
      next: () => go("setup"),
    },
  };
};

/* ── 8-2. 화면: 휴대폰 거치 · 카메라 준비 ───────────────── */
PAGES.setup = () => {
  const zone = app.zone;
  if (!zone || !app.tool) {
    setTimeout(() => go("home", {}, -1));
    return null;
  }
  const goal = goalFor(zone.id);
  const custom = Boolean(app.goals[zone.id]);
  return {
    bar: bar({
      start: backBtn(),
      center: steps(2),
      end: `<span class="rec" id="rec-label" hidden>촬영 중</span>`,
    }),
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
        <div><p>목표 상태 사진</p><p class="caption">${custom ? "직접 등록한 깨끗한 상태" : "등록된 실제 공간 사진"}</p></div>
        <label class="link tap">변경<input type="file" accept="image/*" hidden></label>
      </div>`,
    foot: `<button class="btn tap" data-act="camOn">카메라 켜기</button>
      <p class="foot-caption">청소 전 사진을 찍은 뒤 기록을 시작해요 · 영상은 저장하지 않아요</p>`,
    back: () => go("tool", {}, -1),
    mount: (el) => {
      $('input[type="file"]', el).addEventListener("change", async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        try {
          await saveGoal(zone.id, await compressImage(file));
          toast("목표 상태 사진을 바꿨어요.");
          rerender();
        } catch (error) {
          toast(`사진을 저장하지 못했어요: ${error.message}`);
        }
      });
    },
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
        const frame = $("#cam", el);
        const off = frame.classList.toggle("no-ghost");
        t.textContent = off ? "기준 사진 겹쳐보기" : "기준 사진 끄기";
        $("#cam-pill span", el).textContent = off
          ? "카메라 켜짐"
          : "카메라 켜짐 · 기준 사진 겹침";
      },
      begin: async (t, e, el) => {
        const frame = $("#cam", el);
        const video = $("video", frame);
        t.disabled = true;
        $('[data-act="back"]', el).disabled = true;
        t.textContent = "청소 전 사진을 찍는 중";
        frame.classList.add("counting");
        const ok = await countdown(frame, "청소 전 사진을 찍을게요");
        if (!ok || !app.stream) return;
        try {
          const before = await captureFrame(video);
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

/* ── 카메라 제어 ── */
async function openCamera() {
  if (app.stream) return app.stream;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("카메라는 HTTPS 주소(또는 localhost)에서만 쓸 수 있어요.");
  }
  app.stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: "environment" },
      width: { ideal: 1280 },
      height: { ideal: 960 },
    },
  });
  requestWakeLock();
  return app.stream;
}
async function attachVideo(video) {
  video.muted = true;
  video.playsInline = true;
  video.srcObject = app.stream;
  await video.play().catch(() => {});
  if (video.readyState < 2) {
    await Promise.race([
      new Promise((resolve) =>
        video.addEventListener("loadeddata", resolve, { once: true }),
      ),
      sleep(5000).then(() => {
        throw new Error("카메라 영상을 받지 못했어요. 다시 시도해 주세요.");
      }),
    ]);
  }
}
function cameraErrorText(error) {
  if (error?.name === "NotAllowedError")
    return "카메라 권한이 거부됐어요. 브라우저 설정에서 카메라를 허용해 주세요.";
  if (error?.name === "NotFoundError" || error?.name === "OverconstrainedError")
    return "사용할 수 있는 카메라를 찾지 못했어요.";
  if (error?.name === "NotReadableError")
    return "다른 앱이 카메라를 쓰고 있어요. 다른 앱을 닫고 다시 시도해 주세요.";
  return error?.message || "카메라를 켜지 못했어요.";
}
async function requestWakeLock() {
  try {
    if ("wakeLock" in navigator)
      app.wakeLock = await navigator.wakeLock.request("screen");
  } catch {
    /* 지원하지 않는 기기 */
  }
}
function stopCamera() {
  if (app.resizeObs) {
    app.resizeObs.disconnect();
    app.resizeObs = null;
  }
  if (app.p5) {
    app.p5.remove();
    app.p5 = null;
  }
  if (app.stream) {
    app.stream.getTracks().forEach((track) => track.stop());
    app.stream = null;
  }
  $$("video").forEach((v) => {
    v.srcObject = null;
  });
  if (app.wakeLock) {
    app.wakeLock.release().catch(() => {});
    app.wakeLock = null;
  }
  app.tracker = null;
}
function countdown(frame, text, seconds = 3) {
  return new Promise((resolve) => {
    const box = $(".countdown", frame);
    let n = seconds;
    const paint = () => {
      box.innerHTML = `<p>${esc(text)}</p><b class="num">${n}</b>`;
    };
    paint();
    box.classList.add("show");
    const timer = setInterval(() => {
      if (!app.stream) {
        clearInterval(timer);
        box.classList.remove("show");
        resolve(false);
        return;
      }
      n -= 1;
      if (n <= 0) {
        clearInterval(timer);
        box.classList.remove("show");
        resolve(true);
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
  const vw = video.videoWidth,
    vh = video.videoHeight;
  if (!vw || !vh)
    return Promise.reject(new Error("카메라 영상이 아직 준비되지 않았어요."));
  const target = 3 / 4;
  let sw = vw,
    sh = vh;
  if (vw / vh > target) sw = Math.round(vh * target);
  else sh = Math.round(vw / target);
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 960 / sh);
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  canvas
    .getContext("2d")
    .drawImage(
      video,
      (vw - sw) / 2,
      (vh - sh) / 2,
      sw,
      sh,
      0,
      0,
      canvas.width,
      canvas.height,
    );
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("사진을 촬영하지 못했어요."));
          return;
        }
        const reader = new FileReader();
        reader.onload = () => resolve({ blob, dataUrl: reader.result });
        reader.onerror = () => reject(new Error("사진을 읽지 못했어요."));
        reader.readAsDataURL(blob);
      },
      "image/jpeg",
      0.82,
    ),
  );
}
async function compressImage(file) {
  const source = await createImageBitmap(file);
  const scale = Math.min(1, 1200 / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close?.();
  return canvas.toDataURL("image/jpeg", 0.82);
}
async function saveGoal(zoneId, dataUrl) {
  if (isOnline()) {
    const path = `${SPACE}/goals/${zoneId}.jpg`;
    await uploadPhoto(path, await (await fetch(dataUrl)).blob(), true);
    const { error } = await app.cloud.from(GOAL_TABLE).upsert(
      { zone_id: zoneId, photo_path: path, updated_at: new Date().toISOString() },
      { onConflict: "space,zone_id" },
    );
    if (error) throw error;
    const urls = await signedUrls([path]);
    app.goals[zoneId] = urls[path] || dataUrl;
  } else {
    await idb("goals", "readwrite", (s) => s.put({ id: zoneId, dataUrl }));
    app.goals[zoneId] = dataUrl;
  }
}

/* ── 청소 기록 시작 / 취소 / 저장 ── */
async function beginRun(before) {
  const run = {
    id: uid(),
    user: app.user,
    zoneId: app.zone.id,
    zoneName: app.zone.name,
    tool: app.tool,
    date: todayKey(),
    startedAt: new Date().toISOString(),
    startMono: performance.now(),
    beforeDataUrl: before.dataUrl,
    beforeBlob: before.blob,
    afterDataUrl: "",
    strokes: 0,
    activeSec: 0,
    shared: false,
    cloudId: "",
  };
  if (app.conn.state !== "local" && !isOnline())
    throw new Error(
      "공유 서버에 연결되지 않아 청소를 시작할 수 없어요. 아래 저장 상태를 눌러 원인을 확인해 주세요.",
    );
  if (isOnline()) {
    const { data, error } = await app.cloud
      .from(DB_TABLE)
      .insert({
        zone_id: run.zoneId,
        zone_name: run.zoneName,
        tool: run.tool,
        cleaner_name: PEOPLE[run.user],
      })
      .select("id,cleaning_day")
      .single();
    if (error) throw error;
    Object.assign(run, {
      id: data.id,
      cloudId: data.id,
      date: data.cleaning_day,
    });
    app.run = run;
    run.beforePath = await uploadPhoto(`${SPACE}/${data.id}/before.jpg`, before.blob);
    const { data: startedAt, error: beginError } = await app.cloud.rpc(
      "begin_cleaning",
      { p_id: run.id },
    );
    if (beginError) throw beginError;
    run.startedAt = startedAt;
    run.startMono = performance.now();
  }
  app.run = run;
}
async function cancelRun() {
  const run = app.run;
  app.run = null;
  stopCamera();
  if (run?.cloudId && app.cloud) {
    try {
      if (run.beforePath)
        await app.cloud.storage.from(PHOTO_BUCKET).remove([run.beforePath]);
      const { error } = await app.cloud
        .from(DB_TABLE)
        .delete()
        .eq("id", run.id);
      if (error) throw error;
    } catch (error) {
      console.warn("[공유 서버] 임시 기록 정리 실패", error);
    }
  }
}
async function saveRun(run, after) {
  const tracker = app.tracker;
  stopCamera();
  run.afterDataUrl = after.dataUrl;
  run.endedAt = run.endedAt || new Date().toISOString();
  run.durationSec = Math.max(
    0,
    Math.round((run.endMono - run.startMono) / 1000),
  );
  run.strokes = tracker ? tracker.cycles : 0;
  run.activeSec = tracker ? Math.round(tracker.activeMs / 1000) : 0;
  const votes = tracker?.axisVotes || { h: 0, v: 0 };
  run.axis = votes.h > votes.v ? "h" : votes.v > votes.h ? "v" : "";
  run.trackingStatus = !tracker
    ? "트래킹을 실행하지 못함"
    : run.activeSec * 1000 >= RECOGNIZE_MS
      ? "청소 동작 인식됨"
      : run.strokes > 0
        ? "청소 동작 일부 감지"
        : "반복 청소 동작이 감지되지 않음";
  const { startMono, endMono, finishing, beforeBlob, ...record } = run;
  if (run.cloudId) {
    try {
      await finishOnServer(record, after.blob);
      record.shareScope = "";
      toast("공유 서버에 청소 기록과 사진을 저장했어요.");
    } catch (error) {
      // 실패하면 이 기기에 보관해 두고 결과 화면에서 다시 보낼 수 있게 합니다.
      record.syncError = errText(error);
      console.error("[공유 서버] 청소 기록 저장 실패", error);
      toast(
        `공유 서버 저장에 실패했어요. 결과 화면에서 다시 시도할 수 있어요.`,
        4200,
      );
      await saveLocalRecord(record);
    }
  } else await saveLocalRecord(record);
  app.records = sortRecords([
    record,
    ...app.records.filter((r) => r.id !== record.id),
  ]);
  app.run = null;
  app.justDone = record.zoneId;
  app.selectedZone = null;
  return record;
}
// 종료 사진 업로드 + 서버 검증 함수(finish_cleaning) 호출. 둘 다 성공해야 '서버 저장 완료'입니다.
async function finishOnServer(record, afterBlob) {
  if (!isOnline()) throw new Error("공유 서버에 연결되어 있지 않아요.");
  const blob = afterBlob || (await (await fetch(record.afterDataUrl)).blob());
  record.afterPath = await uploadPhoto(`${SPACE}/${record.id}/after.jpg`, blob);
  const { error } = await app.cloud.rpc("finish_cleaning", {
    p_id: record.id,
    p_after_path: record.afterPath,
    p_stroke_count: record.strokes,
    p_tracking_status: record.trackingStatus,
    p_elapsed_seconds: record.durationSec,
    p_active_seconds: record.activeSec,
    p_motion_axis: record.axis || null,
  });
  if (error) throw error;
  delete record.syncError;
}
async function retrySync(record) {
  await finishOnServer(record);
  await idb("records", "readwrite", (st) => st.delete(record.id));
  await refreshCloud();
}

/* ── 8-3. 화면: 청소 중 ──────────────────────────────────── */
PAGES.camera = () => {
  const run = app.run;
  if (!run) {
    setTimeout(() => go("home", {}, -1));
    return null;
  }
  return {
    cls: "fit",
    bar: bar({ center: steps(3), end: `<span class="rec">촬영 중</span>` }),
    html: `
      <div class="cam-head">
        <h1 class="title">청소하는 모습을 보여주세요!</h1>
        <p class="caption">${esc(run.zoneName)} · 사용 도구 <b style="color:var(--ink);font-weight:600">${esc(run.tool)}</b></p>
      </div>
      <div class="cam live on" id="cam" data-act="roi" aria-label="카메라 화면. 탭하면 그 위치를 중심으로 움직임을 추적해요">
        <video playsinline muted autoplay></video>
        <span class="cam-pill" id="track-pill" data-tone="rec"><i class="dot"></i><span>카메라를 맞추는 중</span></span>
        <div class="countdown"></div><div class="flash"></div>
      </div>
      <div class="live-stats">
        <div><p class="stat-label">청소 시간</p><p class="stat-value num" id="t-time">00:00</p></div>
        <div><p class="stat-label">청소 움직임</p><p class="stat-value num"><span id="t-count">0</span><small>회</small></p></div>
      </div>
      <p class="live-hint" id="t-hint">화면을 탭하면 그 위치를 중심으로 움직임을 추적해요</p>`,
    foot: `<div class="btn-row"><button class="btn soft tap" data-act="cancel">취소</button><button class="btn tap" data-act="finish">청소 끝내기</button></div>`,
    back: () => toast("청소를 끝내거나 취소한 뒤 이동할 수 있어요."),
    mount: (el) => {
      const frame = $("#cam", el);
      const video = $("video", frame);
      attachVideo(video)
        .then(() => startTracker(video, frame, el))
        .catch((error) => {
          $("#track-pill span", el).textContent =
            "카메라 영상을 받을 수 없어요";
          toast(error.message);
        });
    },
    actions: {
      roi: (t, event, el) => {
        if (!app.tracker || app.run?.finishing) return;
        const r = t.getBoundingClientRect();
        const x = (event.clientX - r.left) / r.width,
          y = (event.clientY - r.top) / r.height;
        app.tracker.setRoi(x, y);
        const ring = document.createElement("span");
        ring.className = "tap-ring";
        ring.style.left = `${x * 100}%`;
        ring.style.top = `${y * 100}%`;
        t.append(ring);
        setTimeout(() => ring.remove(), 520);
        $("#t-hint", el).textContent =
          "추적 영역을 옮겼어요. 그 주변의 반복 움직임을 세요.";
      },
      cancel: async (t) => {
        if (t.dataset.confirm !== "1") {
          t.dataset.confirm = "1";
          t.textContent = "정말 취소?";
          setTimeout(() => {
            if (t.isConnected) {
              t.dataset.confirm = "";
              t.textContent = "취소";
            }
          }, 2600);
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
        run.endedAt = new Date().toISOString();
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
          delete run.endedAt;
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

/* ── 9. 움직임 트래킹 ─────────────────────────────────────
   카메라 프레임을 작은 회색조 이미지로 줄여 이전 프레임과 비교합니다.
   ① 전체 밝기 변화를 빼서 조명·자동노출 변화를 보정
   ② 화면 대부분이 동시에 바뀌면 '카메라 흔들림'으로 보고 제외
   ③ 추적 영역 안에서 가장 큰 '연결된 움직임 덩어리'만 추적 (자잘한 변화 무시)
   ④ 덩어리가 너무 크면 사람이 화면을 가린 것으로 보고 제외
   ⑤ 최근 1.8초 궤적의 주된 축(좌우/앞뒤)을 정하고, 그 축에서 일정 거리 이상
      움직였다가 방향을 바꾼 것만 '스윙'으로 인정
   ⑥ 반대 방향 스윙 두 번(밀고 → 당기기)이 3.2초 안에 이어질 때만 1회로 셈
      → 한 방향으로 지나가는 사람, 미세한 떨림은 횟수에 들어가지 않습니다.
   임의의 숫자를 만들지 않으며, 감지되지 않으면 0회로 남습니다. */
// #tracker-start
class MotionTracker {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.tile = 6;
    this.tx = Math.floor(w / this.tile);
    this.ty = Math.floor(h / this.tile);
    this.roi = { x: 0.04, y: 0.1, w: 0.92, h: 0.86 };
    this.prev = null;
    this.prevMean = 0;
    this.noise = 4;
    this.frames = 0;
    this.cycles = 0;
    this.swings = 0;
    this.activeMs = 0;
    this.axisVotes = { h: 0, v: 0 };
    this.lastT = 0;
    this.lastSwingAt = -1e9;
    this.lastCycleAt = -1e9;
    this.lastMotionAt = -1e9;
    this.point = null;
    this.trail = [];
    this.passing = false;
    this.status = "warmup";
    this.resetSwing();
  }
  resetSwing() {
    this.hist = [];
    this.sw = null;
    this.pending = null;
    this.smooth = null;
    this.axis = null;
    this.passing = false;
  }
  setRoi(cx, cy) {
    const w = 0.8,
      h = 0.66;
    this.roi = {
      x: Math.min(1 - w, Math.max(0, cx - w / 2)),
      y: Math.min(1 - h, Math.max(0, cy - h / 2)),
      w,
      h,
    };
    this.resetSwing();
  }
  process(gray, now) {
    const dt = this.lastT ? Math.min(250, now - this.lastT) : 0;
    this.lastT = now;
    this.frames++;
    let sum = 0;
    for (let i = 0; i < gray.length; i++) sum += gray[i];
    const mean = sum / gray.length;
    const prev = this.prev,
      prevMean = this.prevMean;
    this.prev = gray;
    this.prevMean = mean;
    if (!prev || this.frames < 4) return this.finish("warmup", now, dt);
    if (mean < 14) {
      this.resetSwing();
      return this.finish("dark", now, dt);
    }
    const dMean = mean - prevMean;
    if (Math.abs(dMean) > 12) {
      this.resetSwing();
      return this.finish("light", now, dt);
    }

    const { w, tile, tx, ty } = this;
    const thr = Math.max(16, this.noise * 3.5);
    const count = new Uint16Array(tx * ty),
      energy = new Float32Array(tx * ty);
    let absSum = 0;
    for (let y = 0; y < ty * tile; y++) {
      const row = y * w,
        trow = ((y / tile) | 0) * tx;
      for (let x = 0; x < tx * tile; x++) {
        const d = Math.abs(gray[row + x] - prev[row + x] - dMean);
        absSum += d;
        if (d > thr) {
          const t = trow + ((x / tile) | 0);
          count[t]++;
          energy[t] += d;
        }
      }
    }
    const need = tile * tile * 0.2;
    const active = new Uint8Array(tx * ty);
    let activeAll = 0;
    for (let t = 0; t < active.length; t++)
      if (count[t] >= need) {
        active[t] = 1;
        activeAll++;
      }
    const fracAll = activeAll / active.length;
    if (fracAll < 0.004)
      this.noise =
        this.noise * 0.95 + (absSum / (tx * ty * tile * tile)) * 0.05;
    if (fracAll > 0.45) {
      this.resetSwing();
      return this.finish("shake", now, dt);
    }

    const rx0 = Math.floor(this.roi.x * tx),
      rx1 = Math.ceil((this.roi.x + this.roi.w) * tx);
    const ry0 = Math.floor(this.roi.y * ty),
      ry1 = Math.ceil((this.roi.y + this.roi.h) * ty);
    const roiTiles = (rx1 - rx0) * (ry1 - ry0);
    // 한 물체의 앞·뒤 가장자리처럼 1칸 떨어진 조각은 같은 덩어리로 묶습니다(연결 판정만 1칸 팽창).
    const link = new Uint8Array(tx * ty);
    for (let y = ry0; y < ry1; y++)
      for (let x = rx0; x < rx1; x++) {
        if (!active[y * tx + x]) continue;
        for (
          let yy = Math.max(ry0, y - 1);
          yy <= Math.min(ry1 - 1, y + 1);
          yy++
        )
          for (
            let xx = Math.max(rx0, x - 1);
            xx <= Math.min(rx1 - 1, x + 1);
            xx++
          )
            link[yy * tx + xx] = 1;
      }
    const seen = new Uint8Array(tx * ty);
    const blobs = [];
    for (let y = ry0; y < ry1; y++)
      for (let x = rx0; x < rx1; x++) {
        const start = y * tx + x;
        if (!active[start] || seen[start]) continue;
        const blob = { tiles: 0, e: 0, sx: 0, sy: 0 };
        const queue = [start];
        seen[start] = 1;
        while (queue.length) {
          const t = queue.pop();
          const cx = t % tx,
            cy = (t / tx) | 0;
          if (active[t]) {
            blob.tiles++;
            blob.e += energy[t];
            blob.sx += (cx + 0.5) * energy[t];
            blob.sy += (cy + 0.5) * energy[t];
          }
          const around = [
            [cx - 1, cy],
            [cx + 1, cy],
            [cx, cy - 1],
            [cx, cy + 1],
          ];
          for (const [nx, ny] of around) {
            if (nx < rx0 || nx >= rx1 || ny < ry0 || ny >= ry1) continue;
            const n = ny * tx + nx;
            if (link[n] && !seen[n]) {
              seen[n] = 1;
              queue.push(n);
            }
          }
        }
        if (blob.tiles >= 2) {
          blob.x = blob.sx / blob.e / tx;
          blob.y = blob.sy / blob.e / ty;
          blobs.push(blob);
        }
      }
    if (!blobs.length) {
      this.noMotion(now);
      return this.finish(null, now, dt);
    }
    // 직전 위치 + 속도로 예측한 지점과 가까운 덩어리를 우선 → 다른 곳에서 생긴 움직임으로 튀지 않음
    const recent = this.smooth && now - this.lastMotionAt < 400;
    const v = this.vel || { x: 0, y: 0 };
    const pred = recent
      ? { x: this.raw.x + v.x * dt, y: this.raw.y + v.y * dt }
      : null;
    const score = (b) =>
      pred
        ? b.e * Math.exp(-Math.hypot(b.x - pred.x, b.y - pred.y) / 0.2)
        : b.e;
    const best = blobs.reduce((a, b) => (score(b) > score(a) ? b : a));
    if (best.tiles / roiTiles > 0.33) {
      this.resetSwing();
      return this.finish("occluded", now, dt);
    }

    const p = { x: best.x, y: best.y };
    if (pred && Math.hypot(p.x - pred.x, p.y - pred.y) > 0.45)
      this.resetSwing();
    if (recent && dt > 0)
      this.vel = { x: (p.x - this.raw.x) / dt, y: (p.y - this.raw.y) / dt };
    else this.vel = { x: 0, y: 0 };
    this.raw = p;
    this.lastMotionAt = now;
    this.smooth = this.smooth
      ? {
          x: this.smooth.x * 0.3 + p.x * 0.7,
          y: this.smooth.y * 0.3 + p.y * 0.7,
        }
      : p;
    this.point = this.smooth;
    this.trail.push({ x: this.point.x, y: this.point.y, t: now });
    while (this.trail.length && this.trail[0].t < now - 1200)
      this.trail.shift();
    this.hist.push({ x: this.point.x, y: this.point.y, t: now });
    while (this.hist.length && this.hist[0].t < now - 1800) this.hist.shift();
    this.trackSwing(now);
    return this.finish(null, now, dt);
  }
  noMotion(now) {
    if (now - this.lastMotionAt > 1200) {
      this.hist = [];
      this.sw = null;
      this.smooth = null;
      this.passing = false;
    }
  }
  trackSwing(now) {
    const h = this.hist;
    if (h.length < 4) return;
    let mx = 0,
      my = 0;
    for (const q of h) {
      mx += q.x;
      my += q.y;
    }
    mx /= h.length;
    my /= h.length;
    let vx = 0,
      vy = 0;
    for (const q of h) {
      vx += (q.x - mx) ** 2;
      vy += (q.y - my) ** 2;
    }
    let axis = vx >= vy ? "h" : "v";
    if (this.axis && axis !== this.axis) {
      const ratio = axis === "h" ? vx / (vy || 1e-9) : vy / (vx || 1e-9);
      if (ratio < 1.8) axis = this.axis;
      else {
        this.sw = null;
        this.pending = null;
      }
    }
    this.axis = axis;
    const pos = (q) => (axis === "h" ? q.x : q.y);
    // 한 방향으로만 크게 이동 → 지나가는 움직임
    let path = 0;
    for (let i = 1; i < h.length; i++)
      path += Math.abs(pos(h[i]) - pos(h[i - 1]));
    const net = Math.abs(pos(h[h.length - 1]) - pos(h[0]));
    this.passing = net > 0.45 && net / (path || 1) > 0.85;

    const s = pos(this.point);
    const H = 0.03,
      AMIN = 0.08,
      AMAX = 0.8;
    const sw = this.sw;
    if (!sw) {
      this.sw = { start: s, startT: now, ext: s, extT: now, dir: 0 };
      return;
    }
    if (sw.dir === 0) {
      if (Math.abs(s - sw.start) > H) {
        sw.dir = Math.sign(s - sw.start);
        sw.ext = s;
        sw.extT = now;
      } else if (now - sw.startT > 1500) {
        sw.start = s;
        sw.startT = now;
      }
      return;
    }
    if ((s - sw.ext) * sw.dir > 0) {
      sw.ext = s;
      sw.extT = now;
      return;
    }
    if (Math.abs(s - sw.ext) > H) {
      const amp = Math.abs(sw.ext - sw.start),
        dur = sw.extT - sw.startT;
      if (
        amp >= AMIN &&
        amp <= AMAX &&
        dur >= 150 &&
        dur <= 3000 &&
        !this.passing
      )
        this.onSwing(sw.dir, amp, sw.extT, axis);
      this.sw = {
        start: sw.ext,
        startT: sw.extT,
        ext: s,
        extT: now,
        dir: -sw.dir,
      };
    } else if (now - sw.extT > 2500) {
      this.sw = { start: s, startT: now, ext: s, extT: now, dir: 0 };
      this.pending = null;
    }
  }
  onSwing(dir, amp, t, axis) {
    this.swings++;
    this.lastSwingAt = t;
    const p = this.pending;
    // 밀기와 당기기가 비슷한 크기로 이어질 때만 왕복 1회
    if (
      p &&
      p.dir === -dir &&
      t - p.t <= 3200 &&
      Math.min(amp, p.amp) / Math.max(amp, p.amp) >= 0.35
    ) {
      this.cycles++;
      this.axisVotes[axis]++;
      this.lastCycleAt = t;
      this.pending = null;
    } else this.pending = { dir, amp, t };
  }
  finish(warn, now, dt) {
    const rhythmic = now - this.lastCycleAt < 2600;
    if (!warn && rhythmic) this.activeMs += dt;
    let status;
    if (warn) status = warn;
    else if (rhythmic)
      status = this.activeMs >= 10000 ? "recognized" : "cleaning";
    else if (now - this.lastMotionAt < 800)
      status = this.passing ? "passing" : "moving";
    else status = "idle";
    this.status = status;
    return {
      status,
      cycles: this.cycles,
      activeMs: this.activeMs,
      point: now - this.lastMotionAt < 600 ? this.point : null,
    };
  }
}
// #tracker-end

const TRACK_TEXT = {
  warmup: ["카메라를 맞추는 중", "rec"],
  idle: ["움직임을 기다리는 중", "rec"],
  moving: ["움직임 확인 중 · 반복 동작을 기다려요", "rec"],
  cleaning: ["청소 동작 감지 중", "good"],
  recognized: ["청소 동작 인식됨 · 계속 기록 중", "good"],
  passing: ["지나가는 움직임은 세지 않아요", "warn"],
  occluded: ["화면이 가려졌어요 · 잠시 제외", "warn"],
  shake: ["카메라가 흔들려요 · 잠시 제외", "warn"],
  light: ["조명이 바뀌었어요 · 잠시 제외", "warn"],
  dark: ["화면이 너무 어두워요", "warn"],
  nosignal: ["카메라 영상을 받을 수 없어요", "warn"],
};
// p5.js: 카메라 위에 추적 영역 모서리와 움직임 궤적만 가볍게 그립니다.
function startTracker(video, frame, el) {
  if (!app.run || app.tracker) return;
  const W = 96;
  const H = Math.max(
    48,
    Math.round((W * frame.clientHeight) / Math.max(1, frame.clientWidth)),
  );
  const work = document.createElement("canvas");
  work.width = W;
  work.height = H;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  const tracker = new MotionTracker(W, H);
  app.tracker = tracker;
  const ui = {
    time: $("#t-time", el),
    count: $("#t-count", el),
    pill: $("#track-pill", el),
    pillText: $("#track-pill span", el),
  };
  let lastAnalysis = 0,
    lastSec = -1,
    lastCount = 0,
    lastStatus = "";
  let gray = new Uint8Array(W * H);
  const crop = () => {
    const vw = video.videoWidth,
      vh = video.videoHeight,
      target = W / H;
    let sw = vw,
      sh = vh;
    if (vw / vh > target) sw = vh * target;
    else sh = vw / target;
    return [(vw - sw) / 2, (vh - sh) / 2, sw, sh];
  };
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
      if (!run.finishing && now - lastAnalysis >= 80) {
        lastAnalysis = now;
        if (video.readyState >= 2 && video.videoWidth) {
          const [sx, sy, sw, sh] = crop();
          ctx.drawImage(video, sx, sy, sw, sh, 0, 0, W, H);
          const rgba = ctx.getImageData(0, 0, W, H).data;
          gray = new Uint8Array(W * H);
          for (let i = 0, j = 0; j < gray.length; i += 4, j++)
            gray[j] =
              (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
          tracker.process(gray, now);
        } else tracker.status = "nosignal";
      }
      // 오버레이
      p.clear();
      const w = p.width,
        h = p.height,
        r = tracker.roi;
      const x0 = r.x * w,
        y0 = r.y * h,
        x1 = (r.x + r.w) * w,
        y1 = (r.y + r.h) * h,
        c = 18;
      p.noFill();
      p.stroke(255, 255, 255, 150);
      p.strokeWeight(2.5);
      p.strokeCap(p.ROUND);
      p.line(x0, y0, x0 + c, y0);
      p.line(x0, y0, x0, y0 + c);
      p.line(x1, y0, x1 - c, y0);
      p.line(x1, y0, x1, y0 + c);
      p.line(x0, y1, x0 + c, y1);
      p.line(x0, y1, x0, y1 - c);
      p.line(x1, y1, x1 - c, y1);
      p.line(x1, y1, x1, y1 - c);
      const trail = tracker.trail;
      const good =
        tracker.status === "cleaning" || tracker.status === "recognized";
      for (let i = 1; i < trail.length; i++) {
        const a = 1 - (now - trail[i].t) / 1200;
        if (good) p.stroke(116, 224, 148, 220 * a);
        else p.stroke(255, 255, 255, 150 * a);
        p.strokeWeight(4);
        p.line(
          trail[i - 1].x * w,
          trail[i - 1].y * h,
          trail[i].x * w,
          trail[i].y * h,
        );
      }
      if (tracker.point && now - tracker.lastMotionAt < 600) {
        p.noStroke();
        p.fill(good ? p.color(116, 224, 148) : p.color(255, 255, 255, 210));
        p.circle(tracker.point.x * w, tracker.point.y * h, 12);
      }
      // 숫자는 바뀔 때만 DOM 갱신 (카메라 성능 보호)
      const sec = Math.floor(((run.endMono ?? now) - run.startMono) / 1000);
      if (sec !== lastSec) {
        lastSec = sec;
        ui.time.textContent = fmtClock(sec);
      }
      if (tracker.cycles !== lastCount) {
        lastCount = tracker.cycles;
        ui.count.textContent = String(lastCount);
        ui.count.classList.remove("bump");
        void ui.count.offsetWidth;
        ui.count.classList.add("bump");
      }
      const status = run.finishing ? "finishing" : tracker.status;
      if (status !== lastStatus) {
        lastStatus = status;
        const [text, tone] =
          status === "finishing"
            ? ["청소 후 사진 준비 중", "rec"]
            : TRACK_TEXT[status] || TRACK_TEXT.idle;
        ui.pillText.textContent = text;
        ui.pill.dataset.tone = tone;
      }
    };
  });
  app.resizeObs = new ResizeObserver(() =>
    app.p5?.resizeCanvas(frame.clientWidth, frame.clientHeight),
  );
  app.resizeObs.observe(frame);
}

/* ── 10. 화면: 청소 결과 · 사진 비교 ─────────────────────── */
PAGES.record = ({ id, from = "home" }) => {
  const r = app.records.find((x) => String(x.id) === String(id));
  if (!r) {
    setTimeout(() => go("home", {}, -1));
    return null;
  }
  const zone = zoneById(r.zoneId) || {
    id: r.zoneId,
    name: r.zoneName,
    photo: "",
  };
  const today = todayKey();
  const prev = previousRecord(r);
  const s = todayState();
  const ownToday =
    r.date === today && s.isCleaner && s.canClean && r.user === app.user;
  const remaining = ZONES.filter((z) => !s.byZone[z.id]);
  if (!["before-after", "goal-current"].includes(app.compareMode))
    app.compareMode = "before-after";
  if (from === "clean") app.compareMode = "before-after";
  let deltaMain,
    deltaSub = "";
  if (!prev) deltaMain = `${topic(zone.name)} 이번이 첫 번째 청소 기록이에요.`;
  else {
    const d = (r.durationSec || 0) - (prev.durationSec || 0);
    deltaMain =
      Math.abs(d) < 3
        ? "지난 청소와 비슷한 시간 동안 청소했어요."
        : d > 0
          ? `지난 청소보다 ${fmtDur(d)} 더 오래 청소했어요!`
          : `지난 청소보다 ${fmtDur(-d)} 짧게 청소했어요.`;
    deltaSub = `${shortDate(prev.date)} ${PEOPLE[prev.user] || ""}님 기록과 비교`;
  }
  const axisText =
    r.axis === "h"
      ? " · 주로 좌우 왕복"
      : r.axis === "v"
        ? " · 주로 앞뒤 왕복"
        : "";
  const backTo = () => {
    if (from === "calendar") go("calendar", {}, -1);
    else if (from === "report")
      go("report", { day: r.date, from: app.params.reportFrom || "home" }, -1);
    else go("home", {}, -1);
  };
  let foot;
  if (ownToday && remaining.length)
    foot = `<p class="foot-note">다음 구역 청소하러 가볼까요?</p><button class="btn tap" data-act="nextZone">다음 구역 청소하기</button>`;
  else if (ownToday && !s.shared)
    foot = `<button class="btn tap" data-act="complete">오늘의 청소 마무리하기</button>`;
  else
    foot = `<button class="btn soft tap" data-act="back">${from === "calendar" ? "캘린더로 돌아가기" : from === "report" ? "리포트로 돌아가기" : "돌아가기"}</button>`;
  return {
    bar: bar({ start: backBtn(), center: from === "clean" ? "청소 결과" : "" }),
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
        <div><dt>움직임 횟수</dt><dd class="num">${Number.isInteger(r.strokes) ? `${r.strokes}회` : "기록 없음"}</dd></div>
      </dl>
      <p class="delta rise" style="--i:5">${deltaMain}</p>
      ${deltaSub ? `<p class="fine rise" style="--i:5">${deltaSub}</p>` : ""}
      <p class="fine rise" style="--i:6;margin-top:14px">${clock(r.startedAt)} – ${clock(r.endedAt)} · ${esc(r.trackingStatus || "트래킹 정보 없음")}${Number.isFinite(r.activeSec) ? ` (반복 동작 ${fmtDur(r.activeSec)})` : ""}${axisText}<br>청소 시간과 횟수는 청소 상태를 평가하는 기준이 아니에요.</p>
      ${r.syncError ? `<div class="notice warn"><b>공유 서버에 저장되지 않았어요</b><br>${esc(r.syncError)}<br>이 기록은 지금 이 기기에만 있어요.<button class="link tap" data-act="retrySync" style="margin-top:6px">${ICON.refresh}서버에 다시 저장하기</button></div>` : ""}
      ${r.shared ? `<p class="fine" style="margin-top:6px">${r.shareScope === "cloud" ? "공유 서버로 보낸 기록이에요." : "이 기기 안에서 공유된 기록이에요 (테스트)."}</p>` : ""}`,
    foot,
    back: backTo,
    mount: (el) => {
      bindCompare($(".compare", el));
      bindGoalInput(el, r);
    },
    actions: {
      back: backTo,
      retrySync: async (t) => {
        t.disabled = true;
        t.innerHTML = `<span class="spinner"></span>서버에 저장하는 중…`;
        try {
          await retrySync(r);
          toast("공유 서버에 저장했어요.");
          rerender();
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
        $$(".seg button", el).forEach((b) =>
          b.setAttribute("aria-pressed", String(b === t)),
        );
        swapCompare(el, r);
      },
      goalFromRecord: async (t, e, el) => {
        const src = photo(r, "after");
        if (!src) return;
        t.disabled = true;
        try {
          const dataUrl = src.startsWith("data:")
            ? src
            : await blobToDataUrl(await (await fetch(src)).blob());
          await saveGoal(r.zoneId, dataUrl);
          toast(`${zone.name}의 목표 상태 사진으로 등록했어요.`);
          swapCompare(el, r);
        } catch (error) {
          t.disabled = false;
          toast(`등록하지 못했어요: ${error.message}`);
        }
      },
      nextZone: () => go("home", {}, -1),
      complete: () => go("complete"),
    },
  };
};
function compareFor(r, mode) {
  const after = photo(r, "after");
  const [base, top, l, rt] =
    mode === "before-after"
      ? [photo(r, "before"), after, "청소 전", "청소 후"]
      : [goalFor(r.zoneId), after, "목표 상태", "현재 상태"];
  if (!base || !top)
    return `<div class="compare-empty"><b>비교할 사진이 없어요</b><span>${!top ? "청소 후 사진을 불러오지 못했어요." : "사진 한 장이 더 필요해요."}</span></div>`;
  return `<div class="compare" role="slider" tabindex="0" aria-label="${l}과 ${rt} 사진 비교" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50">
    <img class="base" src="${base}" alt="${l}" draggable="false"><img class="top" src="${top}" alt="${rt}" draggable="false">
    <span class="compare-tag l">${l}</span><span class="compare-tag r">${rt}</span>
    <span class="compare-line"></span><span class="compare-knob">${ICON.arrows}</span>
  </div>`;
}
function hintFor(r, mode) {
  if (mode === "before-after")
    return `<span class="caption">좌우로 밀어서 청소 전후를 비교해 보세요</span>`;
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
    if (box) {
      box.style.setProperty("--pos", pos);
      bindCompare(box);
    }
    bindGoalInput(el, r);
    requestAnimationFrame(() => holder.classList.remove("swap"));
  }, 160);
}
function bindGoalInput(el, r) {
  const input = $("[data-goal-input]", el);
  if (!input) return;
  input.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      await saveGoal(r.zoneId, await compressImage(file));
      toast("목표 상태 사진을 바꿨어요.");
      swapCompare(el, r);
    } catch (error) {
      toast(`사진을 저장하지 못했어요: ${error.message}`);
    }
  });
}
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}
// 사진 비교 슬라이더: 손가락을 따라 즉시 움직이고, 탭하면 그 위치로 미끄러집니다.
// touch-action: pan-y 덕분에 세로 스크롤은 브라우저가, 가로 드래그는 슬라이더가 처리합니다.
function bindCompare(box) {
  if (!box) return;
  let pos = parseFloat(box.style.getPropertyValue("--pos")) || 50;
  let raf = 0,
    down = null,
    dragging = false;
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
    down = { x: event.clientX, y: event.clientY, id: event.pointerId };
    dragging = false;
    try {
      box.setPointerCapture(event.pointerId);
    } catch {
      /* 무시 */
    }
  });
  box.addEventListener("pointermove", (event) => {
    if (!down || event.pointerId !== down.id) return;
    if (!dragging && Math.abs(event.clientX - down.x) > 3) {
      dragging = true;
      box.classList.add("dragging");
    }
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
    if (event.key === "ArrowLeft") {
      apply(pos - 5, true);
      event.preventDefault();
    }
    if (event.key === "ArrowRight") {
      apply(pos + 5, true);
      event.preventDefault();
    }
  });
}

/* ── 10-2. 화면: 오늘의 청소 완료 ───────────────────────── */
PAGES.complete = () => {
  const s = todayState();
  if (!s.complete) {
    setTimeout(() => go("home", {}, -1));
    return null;
  }
  const recs = ZONES.map((z) => s.byZone[z.id]);
  const total = recs.reduce((a, r) => a + (r.durationSec || 0), 0);
  const moves = recs.reduce((a, r) => a + (r.strokes || 0), 0);
  return {
    bar: bar({ start: backBtn() }),
    html: `
      <div class="done-wrap">
        <svg class="done-mark" viewBox="0 0 96 96" aria-hidden="true"><circle class="bg" cx="48" cy="48" r="47"/><circle class="ring" cx="48" cy="48" r="46"/><path class="tick" d="M30 49.5l12 12 24-26"/></svg>
        <h1 class="display rise" style="--i:6">오늘의 청소를<br>모두 마쳤어요!</h1>
        <p class="lead rise" style="--i:7">${ZONES.length}개 구역 · 총 ${fmtDur(total)} · 움직임 ${moves}회</p>
        <div class="thumbs4">${recs.map((r, i) => `<figure style="--i:${i}"><img src="${photo(r, "after") || zoneById(r.zoneId).photo}" alt="${esc(r.zoneName)} 청소 후"><figcaption>${esc(zoneById(r.zoneId).name)}</figcaption></figure>`).join("")}</div>
      </div>`,
    foot: `<button class="btn tap" data-act="toCalendar">청소 캘린더로 가기</button>
      ${s.shared ? "" : `<p class="foot-caption">캘린더에서 ${PEOPLE[s.partner]}님께 오늘의 기록을 보낼 수 있어요</p>`}`,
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

/* ── 10-3. 화면: 공유받은 청소 리포트 ────────────────────── */
PAGES.report = ({ day, from = "home" }) => {
  const info = dayInfo(day);
  const recs = ZONES.map((z) => info.byZone[z.id]).filter(Boolean);
  if (!recs.length) {
    setTimeout(() => go("home", {}, -1));
    return null;
  }
  const cleaner = recs[0].user;
  const total = recs.reduce((a, r) => a + (r.durationSec || 0), 0);
  const moves = recs.reduce((a, r) => a + (r.strokes || 0), 0);
  const start = recs.map((r) => r.startedAt).sort()[0],
    end = recs
      .map((r) => r.endedAt)
      .sort()
      .pop();
  const isToday = day === todayKey();
  const back = () =>
    from === "calendar" ? go("calendar", {}, -1) : go("home", {}, -1);
  const missing = ZONES.filter((z) => !info.byZone[z.id]).map((z) => z.name);
  return {
    bar: bar({ start: backBtn(), center: "청소 리포트" }),
    html: `
      <p class="eyebrow rise">${longDate(day)}</p>
      <h1 class="title rise" style="--i:1">${cleaner === app.user ? `${PEOPLE[partnerOf(cleaner)]}님께 보낸<br>청소 기록이에요` : `${PEOPLE[cleaner]}님이 ${isToday ? "오늘의 " : ""}청소 기록을<br>보냈어요!`}</h1>
      <div class="report-sum rise" style="--i:2">${avatar(cleaner, 44)}
        <div><p>${PEOPLE[cleaner]}님 · ${clock(start)} – ${clock(end)}</p><p class="caption">${recs.length}개 구역 · 총 ${fmtDur(total)} · 움직임 ${moves}회</p></div></div>
      ${recs
        .map((r, i) => {
          const z = zoneById(r.zoneId);
          return `<button class="report-zone tap rise" style="--i:${i + 3}" data-act="record" data-id="${esc(r.id)}">
          <span class="rz-head"><b>${esc(z?.name || r.zoneName)}</b><span>${esc(r.tool)} · ${fmtDur(r.durationSec)} · ${r.strokes ?? 0}회</span></span>
          <span class="rz-pics">
            <figure><img src="${photo(r, "before") || z?.photo}" alt="${esc(r.zoneName)} 청소 전" loading="lazy"><figcaption>청소 전</figcaption></figure>
            <figure><img src="${photo(r, "after") || z?.photo}" alt="${esc(r.zoneName)} 청소 후" loading="lazy"><figcaption>청소 후</figcaption></figure>
          </span></button>`;
        })
        .join("")}
      ${missing.length ? `<p class="rz-missing">기록이 없는 구역: ${missing.join(", ")}</p>` : ""}`,
    foot: `<button class="btn soft tap" data-act="calendar">청소 캘린더 보기</button>`,
    back,
    actions: {
      record: (t) =>
        go("record", { id: t.dataset.id, from: "report", reportFrom: from }),
    },
  };
};

/* ── 11. 화면: 청소 캘린더 ───────────────────────────────── */
async function openCalendar() {
  if (isOnline()) {
    try {
      await refreshCloud();
    } catch (error) {
      toast(`기록을 새로고침하지 못했어요: ${errText(error)}`, 4200);
    }
  }
  go("calendar");
}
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
    const state =
      info.done === 0
        ? "planned"
        : info.done >= ZONES.length
          ? "complete"
          : "partial";
    marks = `<i class="mk ${state}" style="--c:${PERSON[who].color}"></i>${info.shared ? `<i class="mk shared"></i>` : ""}`;
  }
  const cls = [
    key.slice(0, 7) !== ym && "out",
    key === today && "today",
    key === app.selDay && "sel",
    key < today && "past",
  ]
    .filter(Boolean)
    .join(" ");
  const label = `${longDate(key)}${info.owner ? `, ${PEOPLE[info.owner]}님 담당` : ""}${info.done ? `, ${info.done}개 구역 완료` : ""}${info.shared ? ", 공유됨" : ""}`;
  return `<button class="day tap ${cls}" data-act="day" data-day="${key}" aria-pressed="${key === app.selDay}" aria-label="${label}" ${key === today ? 'aria-current="date"' : ""}>
    <span class="day-num num">${Number(key.slice(8))}</span><span class="day-marks">${marks}</span></button>`;
}
function gridHTML(ym) {
  return `<span class="sel-ind"></span>${monthDays(ym)
    .map((k) => dayCell(k, ym))
    .join("")}`;
}
function dayDetail(key) {
  const info = dayInfo(key);
  const owner = info.owner;
  const today = todayKey();
  const head = `<div class="dd-head"><h2 class="dd-date">${longDate(key)}</h2>${owner ? `<span class="dd-owner" style="--c:${PERSON[owner].color}">${PEOPLE[owner]}님 담당</span>` : `<span class="dd-owner">청소 일정 없음</span>`}</div>`;
  if (info.records.length) {
    const recs = ZONES.map((z) => info.byZone[z.id]).filter(Boolean);
    const total = recs.reduce((a, r) => a + (r.durationSec || 0), 0);
    const start = recs.map((r) => r.startedAt).sort()[0],
      end = recs
        .map((r) => r.endedAt)
        .sort()
        .pop();
    const shareText = info.shared
      ? `<b>${recs.find((r) => r.shared)?.shareScope === "cloud" ? "공유 서버로 보냄" : "이 기기에서 공유됨 · 테스트"}</b>`
      : "아직 공유 전";
    const missing = ZONES.filter((z) => !info.byZone[z.id]).map((z) => z.name);
    return `${head}
      <p class="dd-status">${info.done === ZONES.length ? "모든 구역 완료" : `${ZONES.length}개 중 ${info.done}개 구역 완료`} · ${shareText}</p>
      <p class="caption" style="margin-top:2px">${clock(start)} – ${clock(end)} · 총 ${fmtDur(total)}</p>
      <div class="rows">${recs.map(recordRow).join("")}</div>
      ${missing.length ? `<p class="caption">남은 구역: ${missing.join(", ")}</p>` : ""}
      ${info.shared ? `<button class="link tap" data-act="report" data-day="${key}">리포트로 보기 ${ICON.right}</button>` : ""}`;
  }
  let title, sub, art;
  if (!owner) {
    const n = nextAnyDay(key);
    title = "청소 일정이 없는 날이에요";
    sub = n ? `다음 청소는 ${shortDate(n)} · ${PEOPLE[ownerOn(n)]}님` : "";
    art = `<span class="avatar-pair">${avatar("seohyun", 48, true)}${avatar("yookyung", 48, true)}</span>`;
  } else {
    art = avatar(owner, 56, true);
    if (key > today) {
      title = `${PEOPLE[owner]}님의 청소 예정일이에요`;
      sub = "이날 청소하면 구역별 기록이 여기에 쌓여요.";
    } else if (owner !== app.user) {
      title = "아직 공유된 청소 기록이 없어요.";
      sub = `${PEOPLE[owner]}님이 기록을 보내면 확인할 수 있어요.`;
    } else if (key === today) {
      title = "아직 오늘의 청소 기록이 없어요";
      sub = "구역을 청소하면 기록이 여기에 쌓여요.";
    } else {
      title = "이날은 남은 청소 기록이 없어요";
      sub = "청소를 하지 않았거나 다른 기기에서 기록했을 수 있어요.";
    }
  }
  return `${head}<div class="empty">${art}<div><p class="empty-title">${title}</p><p class="caption">${sub}</p></div></div>`;
}
function calendarFoot() {
  const s = todayState();
  const partner = PEOPLE[s.partner];
  if (s.isCleaner && s.complete && !s.shared) {
    const local = app.conn.state === "local";
    const reason = local
      ? ""
      : !isOnline()
        ? "공유 서버에 연결되지 않아 보낼 수 없어요."
        : s.recs.some((r) => !r.cloudId || r.syncError)
            ? "공유 서버에 저장되지 않은 기록이 있어요. 해당 구역 결과 화면에서 다시 저장해 주세요."
            : "";
    return `${local ? `<p class="foot-caption top">이 기기에만 저장됨 · 이 기기 안의 ${partner}님 화면으로만 전달돼요</p>` : ""}
      <button class="btn tap" data-act="share" ${reason ? "disabled" : ""}>청소 기록을 ${partner}님께 보내기</button>
      ${reason ? `<p class="foot-caption">${reason}</p>` : ""}`;
  }
  if (s.isCleaner && s.shared)
    return `<p class="foot-note sent">${ICON.check}${partner}님께 오늘의 기록을 보냈어요</p><button class="btn soft tap" data-act="home">오늘의 화면으로</button>`;
  return `<button class="btn soft tap" data-act="home">오늘의 화면으로</button>`;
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
      share: (t, e, el) => shareToday(t, el),
      home: () => go("home", {}, -1),
    },
  };
};
function placeIndicator(el, animate) {
  const grid = $(".cal-grid:not(.leaving)", el);
  if (!grid) return;
  const ind = $(".sel-ind", grid);
  const cell = $(`.day[data-day="${app.selDay}"]`, grid);
  if (!cell) {
    ind.style.opacity = "0";
    return;
  }
  const num = $(".day-num", cell);
  const x = cell.offsetLeft + (cell.offsetWidth - num.offsetWidth) / 2;
  const y = cell.offsetTop + num.offsetTop;
  if (!animate) ind.style.transition = "none";
  ind.style.transform = `translate(${x}px, ${y}px)`;
  ind.style.opacity = "1";
  if (!animate) {
    void ind.offsetWidth;
    ind.style.transition = "";
  }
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
  const clip = $(".cal-clip", el);
  const old = $(".cal-grid", clip);
  const grid = document.createElement("div");
  grid.className = `cal-grid in-${dir > 0 ? "next" : "prev"}`;
  grid.innerHTML = gridHTML(app.calMonth);
  old.classList.add("leaving", `out-${dir > 0 ? "next" : "prev"}`);
  clip.append(grid);
  const title = $("#cal-month", el);
  title.style.opacity = "0";
  setTimeout(() => {
    title.textContent = monthTitle(app.calMonth);
    title.style.opacity = "1";
  }, 140);
  placeIndicator(el, false);
  showDetail(el);
  setTimeout(() => {
    old.remove();
    grid.classList.remove("in-next", "in-prev");
    monthBusy = false;
  }, 310);
}
async function shareToday(btn, el) {
  const s = todayState();
  if (!s.isCleaner || !s.complete || s.shared) return;
  const partner = PEOPLE[s.partner];
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span>보내는 중…`;
  try {
    if (app.conn.state !== "local") {
      if (!isOnline()) throw new Error("공유 서버에 연결되어 있지 않아요.");
      const { data, error } = await app.cloud.rpc("share_cleaning_day", {
        p_day: s.today,
        p_name: PEOPLE[app.user],
      });
      if (error) throw error;
      const zones = new Set(
        (data || []).map((row) =>
          typeof row === "string" ? row : row.share_cleaning_day || row.zone_id,
        ),
      );
      if (!ZONES.every((z) => zones.has(z.id)))
        throw new Error("서버에서 네 구역 기록을 모두 확인하지 못했어요.");
      // 서버에 실제로 공유 상태가 반영됐는지 다시 읽어서 확인합니다.
      await refreshCloud();
      if (!todayState().shared)
        throw new Error("서버에서 공유 상태를 확인하지 못했어요.");
    } else {
      const sharedAt = new Date().toISOString();
      for (const r of app.records.filter(
        (x) => x.date === s.today && x.user === app.user && x.endedAt,
      )) {
        Object.assign(r, { shared: true, sharedAt, shareScope: "local" });
        await saveLocalRecord(r);
      }
    }
  } catch (error) {
    btn.disabled = false;
    btn.textContent = "다시 보내기";
    console.error("[공유 실패]", error);
    toast(`보내지 못했어요: ${errText(error)}`, 5000);
    return;
  }
  btn.classList.add("sent");
  btn.innerHTML = `${ICON.check}보냈어요`;
  toast(
    isOnline()
      ? `공유 완료 · ${partner}님께 오늘의 청소 기록을 보냈어요.`
      : `이 기기의 ${partner}님 화면에 공유했어요. 다른 휴대폰으로는 전송되지 않았어요.`,
    4200,
  );
  await sleep(900);
  if (app.page === "calendar") rerender();
}

/* ── 공유 서버 연결 상태 화면 (저장 상태 표시를 누르면 열림) ── */
PAGES.server = ({ from = "welcome", fromParams = {} } = {}) => {
  const st = app.conn.state;
  const backTo = () => {
    if (!app.user || ["welcome", "server"].includes(from))
      go("welcome", {}, -1);
    else go(from, fromParams, -1);
  };
  const ref =
    SUPABASE_URL.trim().match(/^https:\/\/([a-z0-9-]+)\./i)?.[1] || "";
  const desc = {
    online:
      "이 링크로 접속한 모든 기기가 같은 서버 데이터를 써요. 기록과 사진은 링크를 아는 누구나 볼 수 있는 공개 시연용이니, 남에게 보이면 안 되는 사진은 찍지 마세요.",
    connecting: "공유 서버에 연결하고 있어요.",
    error:
      "공유 서버 설정은 있지만 연결하지 못했어요. 이 상태에서는 기록을 저장하거나 보낼 수 없어요.",
    local: hasCloudConfig()
      ? "공유 서버를 쓰지 않고 이 기기에만 저장하기로 선택했어요. 다른 기기로는 전송되지 않아요."
      : "sketch.js에 Supabase 주소와 공개 키가 없어서, 기록이 이 기기에만 저장돼요. 다른 기기로는 전송되지 않아요.",
  }[st];
  const rows = [
    [
      "저장 방식",
      st === "online"
        ? "공유 서버 (Supabase)"
        : st === "local"
          ? "이 기기 (브라우저 저장소)"
          : "공유 서버 (연결 안 됨)",
    ],
    ref ? ["서버", `${esc(ref)}.supabase.co`] : null,
    app.cloud ? ["데이터", "공개 시연용 (demo)"] : null,
    app.conn.syncAt ? ["마지막 확인", clock(app.conn.syncAt)] : null,
  ].filter(Boolean);
  let foot;
  if (st === "error")
    foot = `<button class="btn tap" data-act="retry">다시 연결하기</button>`;
  else if (st === "online")
    foot = `<button class="btn soft tap" data-act="sync">지금 서버에서 새로고침</button>`;
  else if (st === "local" && hasCloudConfig())
    foot = `<button class="btn tap" data-act="retry">공유 서버에 연결하기</button>`;
  else foot = `<button class="btn soft tap" data-act="back">돌아가기</button>`;
  return {
    bar: bar({ start: backBtn(), center: "저장 상태" }),
    html: `
      <h1 class="title rise">공유 서버 연결 상태</h1>
      <p class="conn-state is-${st} rise" style="--i:1"><i></i>${CONN_LABEL[st]}</p>
      <p class="lead rise" style="--i:1">${desc}</p>
      ${st === "error" ? `<div class="notice warn rise" style="--i:2"><b>${esc(app.conn.detail)}</b>${app.conn.hint ? `<span class="pre">${esc(app.conn.hint)}</span>` : ""}</div>` : ""}
      <dl class="kv rise" style="--i:2">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      ${st === "online" ? `<p class="caption rise" style="--i:3;margin-top:14px">공유받는 화면은 15초마다, 그리고 앱으로 돌아올 때마다 서버의 새 기록을 확인해요.</p>` : ""}`,
    foot,
    back: backTo,
    actions: {
      back: backTo,
      retry: async (t) => {
        t.disabled = true;
        t.innerHTML = `<span class="spinner"></span>연결 중…`;
        app.cloud = null;
        await connectCloud();
        if (app.conn.state === "online") toast("공유 서버에 연결했어요.");
        go("server", { from, fromParams }, 0);
      },
      sync: async (t) => {
        t.disabled = true;
        try {
          await refreshCloud();
          toast("서버에서 최신 기록을 불러왔어요.");
          go("server", { from, fromParams }, 0);
        } catch (error) {
          t.disabled = false;
          toast(`새로고침하지 못했어요: ${errText(error)}`, 5000);
        }
      },
    },
  };
};

/* ── 12. 앱 시작 · 전역 이벤트 ─────────────────────────────── */
async function init() {
  try {
    app.db = await openDatabase();
    await loadLocalData();
  } catch (error) {
    stage.innerHTML = `<p class="boot">기기 저장소를 열지 못했어요: ${esc(error.message)}</p>`;
    return;
  }
  stage.innerHTML = "";
  // 첫 화면은 바로 보여 주고, 서버 연결은 뒤에서 진행하며 상태 표시를 갱신합니다.
  if (hasCloudConfig()) {
    setConn("connecting");
    connectCloud().then(updateStoreNotes);
  } else setConn("local", "공유 서버 미설정");
  go("welcome", {}, null);
}

// 휴대폰의 뒤로 가기 버튼 → 앱 안의 이전 화면으로
history.replaceState({ app: 0 }, "");
history.pushState({ app: 1 }, "");
window.addEventListener("popstate", () => {
  if (app.back) {
    app.back();
    history.pushState({ app: 1 }, "");
  } else history.back();
});
// 화면을 벗어나면 카메라를 끕니다 (진행 중인 청소는 저장하지 않고 정리)
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (app.run) {
      app.interrupted = true;
      void cancelRun();
    } else if (app.stream) {
      app.cameraPaused = true;
      stopCamera();
    }
    return;
  }
  if (app.interrupted) {
    app.interrupted = false;
    go("home", {}, 0);
    toast(
      "화면을 벗어나서 카메라를 껐어요. 진행 중이던 청소는 저장하지 않았어요.",
      4200,
    );
  } else if (app.cameraPaused) {
    app.cameraPaused = false;
    if (app.page === "setup") rerender();
  } else pollCloud(true);
});
window.addEventListener("pagehide", () => {
  if (app.run) void cancelRun();
  else stopCamera();
});
// 저장 상태 표시만 바꿔 끼웁니다(화면 전체를 다시 그리지 않음).
function updateStoreNotes() {
  $$(".page:not(.leaving) .store-note").forEach((n) => {
    n.outerHTML = storeNote();
  });
}
// 공유 기록 갱신: Realtime 대신 가벼운 주기 확인을 씁니다.
// 15초마다 id·공유 여부만 조회하고, 바뀐 것이 있을 때만 전체 기록과 사진 링크를 다시 받아 화면을 갱신해요.
const LIVE_PAGES = ["home", "calendar", "report", "server"];
let polling = false;
async function pollCloud(force = false) {
  if (
    polling ||
    !isOnline() ||
    document.hidden ||
    app.run ||
    !LIVE_PAGES.includes(app.page)
  )
    return;
  polling = true;
  try {
    const changed = await checkCloudChanges();
    if (LIVE_PAGES.includes(app.page) && !navLock && !app.run) {
      if (changed && app.page === "home") {
        const s = todayState();
        if (!s.isCleaner && s.anyShared)
          toast(`${PEOPLE[s.owner]}님이 보낸 새 청소 기록을 받았어요.`);
      }
      if (changed) rerender();
      else updateStoreNotes();
    }
  } catch (error) {
    console.warn("[공유 서버] 새 기록 확인 실패", error);
    if (force) toast(`공유 기록을 확인하지 못했어요: ${errText(error)}`, 4200);
  } finally {
    polling = false;
  }
}
setInterval(() => pollCloud(false), 15000);
window.addEventListener("focus", () => pollCloud(true));
window.addEventListener("online", () => {
  if (app.conn.state === "error" && hasCloudConfig()) {
    app.cloud = null;
    connectCloud().then(updateStoreNotes);
  } else pollCloud(true);
});

init();
