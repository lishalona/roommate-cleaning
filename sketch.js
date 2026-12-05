"use strict";
/* =========================================================
   ROOMAKE — 룸메이트가 함께 생활하는 공간을 만들어 가는 청소 기록 웹앱
   index.html(마크업·CSS) + sketch.js(로직) 두 파일로 동작합니다.

   목차
   1. 설정 (Supabase · 트래킹 · 걸레)    7. 화면: 사용자 선택 · 홈
   2. 서비스 데이터                      8. 화면: 도구 · 거치 · 영역 지정(걸레) · 청소 중
   3. 유틸리티                           9. 카메라 · 청소 도구 트래킹 · 걸레 영역 가이드·일치율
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
   방식: 사용자가 네모로 감싼 밀대 헤드를 '바닥에는 없는 헤드의 색'으로 찾고(색 대비),
         카메라 자체의 움직임(배경 점들의 광학 흐름)을 빼서 '도구만의 움직임'을 구합니다. */
const TRACK = {
  ANALYSIS_SIZE: 320, // 분석용으로 줄인 카메라 영상의 긴 변(px). 영상 전체를 비율 그대로 줄여 분석
  ANALYSIS_MS: 50, // 분석 간격(ms) — 약 20fps. 빠른 밀대 동작을 놓치지 않도록
  LEVELS: 3, // 광학 흐름 피라미드 단계 (빠른 카메라 움직임 대응)
  WIN: 4, // 배경 점 하나를 비교하는 창의 반지름(px) → 9×9
  BG_TEXTURE: 1.5, // 배경 점은 바닥 결·줄눈처럼 약한 무늬도 사용 (카메라 움직임 측정용)
  COLOR_OK: 0.2, // 지정할 때 헤드 안쪽과 둘레의 색 대비(0~1)가 이보다 작으면 '바닥과 색이 비슷해요' 안내
  KEEP: 0.65, // 추적 중 색 대비가 처음의 이 비율 밑으로 떨어지면 놓침(횟수 측정 멈춤). 진짜 헤드는 보통 0.85 이상
  FIND: 0.75, // 놓친 뒤 다시 찾을 때 처음 대비의 이 비율 이상이어야 같은 헤드로 인정
  SEARCH: 1.0, // 다음 프레임에서 헤드를 찾는 범위(헤드 긴 변 대비, 빠를수록 자동으로 넓어짐)
  LEARN: 0.1, // 둘레(바닥) 색을 이만큼씩 새로 배움 → 헤드가 다른 바닥·그림자 위로 가도 구분 유지
  KEEP_STROKE_MS: 1200, // 빠르게 밀 때 흐려져 잠깐 놓쳐도 이 시간 안에 다시 찾으면 진행 중이던 왕복을 이어서 셈
  REACQUIRE_MS: 2500, // 놓친 뒤 이 시간 동안 점점 넓게 헤드 색을 다시 찾음 → 그 뒤엔 다시 지정 안내
  TAP_BOX: [0.28, 0.15], // 드래그 없이 한 번 터치했을 때 만드는 네모 크기(카메라 화면 너비 대비 가로·세로)
  SHAKE_PX: 20, // 배경이 한 프레임에 이 이상 움직이는 아주 큰 흔들림만 그 순간을 세지 않음 (보통 손떨림은 보정해서 셈)
  MIN_TRAVEL: 0.04, // 위 또는 아래로 최소 이만큼(분석 이미지 높이 대비) 움직여야 유효한 이동
  VERTICAL_RATIO: 0.8, // 올라간 구간의 세로 이동이 가로 이동의 이 배수 이상일 때만 인정(수평에서 약 39° 이상). 손잡이 방향으로 비스듬히 미는 왕복(실제 영상 약 44°)은 인정, 좌우 이동은 제외
  MIN_STROKE_MS: 150, // 한 번의 위/아래 이동이 이보다 빠르면 튐으로 보고 무시
  MAX_STROKE_MS: 3000, // 한 번의 위/아래 이동이 이보다 오래 걸리면 무효
  ACTIVE_MS: 3000, // 마지막 1회 이후 이 시간까지를 '청소 중'으로 보고 반복 동작 시간에 더함
  RECOGNIZE_MS: 10000, // 반복 동작이 누적 10초 이상이면 '청소 동작 인식됨'
  TRAIL_MS: 500, // 화면에 그리는 이동 경로 길이(ms)
};

/* 걸레 청소 설정 — 청소 영역 가이드와 영역 일치율
   방식: 청소 전 사진에서 닦을 면(바닥·책상)을 색으로 자동 선택 → 사용자가 탭·붓으로 고침
         → 걸레는 밀대와 같은 색 추적기로 따라가고, 걸레가 지나간 칸만 '닦은 곳'으로 칠함 (같은 칸은 한 번만 셈) */
const WIPE = {
  DONE_PCT: 80, // 영역 일치율이 이 값(%) 이상이면 '청소 완료' 안내 — 이 숫자만 바꾸면 됩니다
  GRID: [150, 200], // 영역 계산 격자(가로×세로 칸, 청소 전 사진 3:4 기준). 일치율은 이 칸 수로 계산
  MAP: [30, 40], // 서버에 저장하는 닦은 영역 지도 크기 (GRID를 나누어떨어지게)
  MIN_AREA: 0.02, // 사진 전체 대비 이보다 작은 영역은 시작할 수 없음
  BRUSH: 0.045, // 붓 반지름 (사진 너비 대비)
  FOOTPRINT: 0.9, // 걸레 네모에 꼭 맞는 둥근 네모를 이 비율로 줄인 만큼만 닦은 것으로 침 (실제 걸레보다 넓게 치지 않도록)
  MIN_SIZE: 0.85, // 손이 걸레 일부를 가려 네모가 작아져도, 처음 감싼 걸레 크기의 이 비율보다는 작게 보지 않음
  MAX_SIZE: 2.5, // 걸레 크기가 처음의 이 배수를 넘으면(카메라 쪽으로 들어 올림) 기록하지 않음
  MAX_SHIFT: 0.12, // 휴대폰이 화면 너비의 이 비율 이상 움직이면 가이드가 어긋나므로 기록 멈춤
  CAM_DEADBAND: 0.15, // 배경이 한 프레임에 이보다 적게 움직이면 0으로 봄(px, 흔들림 없는 거치 상태의 잡음 누적 방지)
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
  { id: "drawer", name: "서랍 밑", photo: "assets/drawer.jpg?v=20261205b" },
  { id: "door", name: "문 뒤", photo: "assets/door.jpg?v=20261205b" },
  { id: "bathroom", name: "화장실", photo: "assets/bathroom.jpg" },
  { id: "desk", name: "책상 위", photo: "assets/desk.jpg?v=20261205b" },
];
const TOOLS = [
  { id: "밀대", hint: "바닥 먼지·머리카락", art: "mop" },
  { id: "걸레", hint: "책상·바닥 먼지 닦기", art: "rag" },
];
const WIPE_TOOL = "걸레";
const isWipe = (r) => r?.tool === WIPE_TOOL;
const pctText = (v) => (Number.isFinite(v) ? `${Math.floor(v)}%` : "기록 없음");
// 0=일 1=월 … 6=토 (한국 시간 기준)
const SCHEDULE = { 1: "seohyun", 2: "yookyung", 4: "yookyung", 6: "seohyun" };
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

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
// 마지막으로 고른 사용자만 기억 (청소 기록은 서버에 저장)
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

// 날짜는 모두 한국 시간 기준 "YYYY-MM-DD" 문자열로 다룹니다.
function todayKey() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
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
  rag: `<svg viewBox="0 0 120 120" aria-hidden="true"><g transform="rotate(-10 60 60)">
    <path class="ms" d="M26 40 q0-8 8-8 h52 q8 0 8 8 v26 h-68z" stroke-width="3" stroke-linejoin="round"/>
    <path class="d" d="M24 66 h72 v16 q0 8 -8 8 h-56 q-8 0 -8 -8z"/>
    <path class="w" d="M36 42 h26 a2 2 0 0 1 0 4 h-26 a2 2 0 0 1 0 -4z" opacity=".85"/>
    <path class="w" d="M36 51 h14 a2 2 0 0 1 0 4 h-14 a2 2 0 0 1 0 -4z" opacity=".6"/>
  </g>
  <path class="s" d="M18 106 q10 -7 20 0 t20 0 t20 0 t20 0" stroke-width="4"/>
  <path class="m" d="M100 18 l2.5 6 6 2.5 -6 2.5 -2.5 6 -2.5 -6 -6 -2.5 6 -2.5z"/></svg>`,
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
  page: "",
  params: {},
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
  area: null, // 걸레 청소: 청소 전 사진과 지정한 닦을 영역 {before, img, mask, history}
  wipe: null, // 걸레 청소 중: 닦은 영역 기록 (WipeCoverage)
  fitObs: null,
  wipeReady: false,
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
          if (!db.objectStoreNames.contains("records"))
            db.createObjectStore("records", { keyPath: "id" });
          if (db.objectStoreNames.contains("goals"))
            db.deleteObjectStore("goals"); // 예전 로컬 저장 방식 정리
        };
        request.onsuccess = () => {
          this.db = request.result;
          resolve();
        };
        request.onerror = () => resolve(); // 보관함을 못 열어도 서버 기능은 그대로 동작
      } catch {
        resolve();
      }
    });
  },
  run(mode, action) {
    if (!this.db) return Promise.resolve(mode === "readonly" ? [] : undefined);
    return new Promise((resolve, reject) => {
      const request = action(
        this.db.transaction("records", mode).objectStore("records"),
      );
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },
  all() {
    return this.run("readonly", (s) => s.getAll()).then((list) =>
      list.filter((r) => r.cloudId && r.syncError),
    );
  },
  put(record) {
    return this.run("readwrite", (s) => s.put(record));
  },
  remove(id) {
    return this.run("readwrite", (s) => s.delete(id));
  },
};

/* 기록 조회 도우미 — 보내기 전 기록은 본인 화면에서만, 보낸 기록은 상대방 화면에서도 보입니다. */
const sortRecords = (list) =>
  list.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
const visibleRecords = () =>
  app.records.filter((r) => r.endedAt && (r.user === app.user || r.shared));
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
  const recs = app.records.filter(
    (r) =>
      r.endedAt &&
      r.date === today &&
      r.user === owner &&
      (isCleaner || r.shared),
  );
  const byZone = latestByZone(recs);
  const latest = Object.values(byZone);
  const done = latest.length;
  const unshared = latest.filter((r) => !r.shared);
  return {
    today,
    owner,
    isCleaner,
    recs,
    byZone,
    done,
    unshared,
    complete: done === ZONES.length,
    partner: owner ? partnerOf(owner) : "",
    allShared: done > 0 && unshared.length === 0,
    anyShared: latest.some((r) => r.shared),
    canClean: isCleaner && isOnline(),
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
  const url = SUPABASE_URL.trim(),
    key = SUPABASE_ANON_KEY.trim();
  if (!url || !key)
    return [
      "Project URL 또는 공개 키가 비어 있어요.",
      "sketch.js 맨 위의 SUPABASE_URL과 SUPABASE_ANON_KEY를 채워 주세요.",
    ];
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/?$/i.test(url))
    return [
      `Project URL 형식이 올바르지 않아요: ${url}`,
      "https://프로젝트ID.supabase.co 형태로 넣어 주세요.",
    ];
  let role = "";
  try {
    if (key.startsWith("eyJ"))
      role = JSON.parse(
        atob(key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
      ).role;
  } catch {
    /* 형식 확인은 서버가 */
  }
  if (/^sb_secret_/i.test(key) || role === "service_role")
    return [
      "비밀 키가 들어 있어요.",
      "비밀 키는 웹페이지에 넣으면 안 돼요. Supabase에서 폐기하고 publishable 키를 넣어 주세요.",
    ];
  if (!window.supabase?.createClient)
    return [
      "Supabase 라이브러리를 불러오지 못했어요.",
      "인터넷 연결을 확인한 뒤 새로고침해 주세요.",
    ];
  return null;
}
// Supabase 오류를 원인과 해결 방법이 보이는 한국어 안내로 바꿉니다.
const ERROR_RULES = [
  [
    /cleanings_tool_check|finish_wipe_cleaning|coverage_pct/i,
    "공유 서버에 걸레 청소 기능이 아직 없어요.",
    "supabase-schema.sql 맨 아래 v8 부분을 SQL Editor에서 실행해 주세요.",
  ],
  [
    /invalid api key|no api key|invalid_api_key|unregistered api key/i,
    "공개 키가 올바르지 않아요.",
    "sketch.js의 SUPABASE_ANON_KEY를 확인해 주세요.",
  ],
  [
    /서버 응답 시간 초과|timeout/i,
    "서버 응답이 너무 늦어요.",
    "인터넷 연결을 확인하고 다시 시도해 주세요.",
  ],
  [
    /failed to fetch|networkerror|load failed|network request failed/i,
    "서버에 접속하지 못했어요.",
    "인터넷 연결과 Supabase 프로젝트 상태(일시 중지 여부)를 확인해 주세요.",
  ],
  [
    /could not find the (table|relation)|relation .* does not exist|PGRST205|42P01/i,
    "데이터베이스 테이블이 없어요.",
    "SQL Editor에서 supabase-schema.sql을 실행했는지 확인해 주세요.",
  ],
  [
    /could not find the function|PGRST202|42883/i,
    "서버 함수가 없어요.",
    "안내받은 추가 SQL을 SQL Editor에서 실행해 주세요.",
  ],
  [
    /column .* does not exist|PGRST204|42703/i,
    "데이터베이스 구조가 최신이 아니에요.",
    "supabase-schema.sql을 SQL Editor에서 다시 실행해 주세요.",
  ],
  [
    /bucket not found/i,
    "사진 저장소(cleaning-photos)가 없어요.",
    "supabase-schema.sql의 저장소 부분까지 실행됐는지 확인해 주세요.",
  ],
  [
    /row-level security|violates row-level|permission denied|42501|unauthorized|403/i,
    "서버 접근 권한 때문에 거절됐어요.",
    "supabase-schema.sql을 실행했는지 확인해 주세요.",
  ],
  [
    /already exists|duplicate|23505|409/i,
    "이미 같은 기록이나 파일이 있어요.",
    "새로고침한 뒤 다시 시도해 주세요.",
  ],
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
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("서버 응답 시간 초과")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// 서버 연결 → 최신 기록 불러오기. 동시에 여러 번 불려도 한 번만 연결합니다.
function connectCloud() {
  if (!app.connecting)
    app.connecting = connectOnce().finally(() => {
      app.connecting = null;
    });
  return app.connecting;
}
async function connectOnce() {
  const problem = configProblem();
  if (problem) {
    setConn("error", ...problem);
    return;
  }
  setConn("connecting");
  try {
    app.cloud ||= window.supabase.createClient(
      SUPABASE_URL.trim(),
      SUPABASE_ANON_KEY.trim(),
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      },
    );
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
  zoneId: row.zone_id,
  zoneName: row.zone_name,
  tool: row.tool,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  durationSec: row.duration_seconds,
  strokes: row.stroke_count,
  activeSec: row.active_seconds,
  trackingStatus: row.tracking_status,
  coverage: row.coverage_pct == null ? null : Number(row.coverage_pct), // 걸레: 청소 영역 일치율(%) · v8 이전 기록은 없음
  coverageGrid: row.coverage_grid || "",
  shared: row.shared,
  sharedAt: row.shared_at,
  beforeUrl: urls[row.before_path] || "",
  afterUrl: urls[row.after_path] || "",
});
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

// 서버의 최신 기록 전체 + 재전송 대기 기록을 불러옵니다.
async function refreshCloud() {
  const [rowsResult, goalsResult, waiting] = await Promise.all([
    app.cloud
      .from(DB_TABLE)
      .select("*")
      .not("ended_at", "is", null)
      .order("started_at", { ascending: false }),
    app.cloud.from(GOAL_TABLE).select("zone_id,photo_path,updated_at"),
    pending.all(),
  ]);
  if (rowsResult.error) throw rowsResult.error;
  if (goalsResult.error) throw goalsResult.error;
  const rows = rowsResult.data,
    goals = goalsResult.data;
  const urls = await signedUrls([
    ...rows.flatMap((r) => [r.before_path, r.after_path]),
    ...goals.map((g) => g.photo_path),
  ]);
  const remote = rows.map((row) => recordFromRow(row, urls));
  const remoteIds = new Set(remote.map((r) => r.id));
  app.records = sortRecords([
    ...remote,
    ...waiting.filter((r) => !remoteIds.has(r.id)),
  ]);
  app.goals = {};
  for (const g of goals)
    if (urls[g.photo_path]) app.goals[g.zone_id] = urls[g.photo_path];
  app.sig = signature(rows, goals);
  app.fullAt = app.checkedAt = Date.now();
}
// 가벼운 변경 확인: id·공유 여부만 받아 보고, 달라졌거나 사진 링크가 만료되기 전일 때만 전체를 다시 불러옵니다.
async function checkCloudChanges() {
  const [{ data, error }, { data: goals, error: goalError }] =
    await Promise.all([
      app.cloud.from(DB_TABLE).select("id,shared").not("ended_at", "is", null),
      app.cloud.from(GOAL_TABLE).select("zone_id,updated_at"),
    ]);
  if (error || goalError) throw error || goalError;
  app.checkedAt = Date.now();
  if (
    signature(data, goals) === app.sig &&
    Date.now() - app.fullAt < 45 * 60 * 1000
  )
    return false;
  await refreshCloud();
  return true;
}
async function uploadPhoto(path, blob, upsert = false) {
  const { error } = await app.cloud.storage
    .from(PHOTO_BUCKET)
    .upload(path, blob, { upsert, contentType: "image/jpeg" });
  // 재전송 중 이미 올라간 사진이면 그대로 사용
  if (
    error &&
    !(
      !upsert &&
      /already exists|duplicate|409/i.test(
        `${error.message} ${error.statusCode || ""}`,
      )
    )
  )
    throw error;
  return path;
}
async function saveGoal(zoneId, blob) {
  if (!isOnline()) throw new Error("공유 서버에 연결되어 있지 않아요.");
  const path = `${SPACE}/goals/${zoneId}.jpg`;
  await uploadPhoto(path, blob, true);
  const { error } = await app.cloud.from(GOAL_TABLE).upsert(
    {
      zone_id: zoneId,
      photo_path: path,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "space,zone_id" },
  );
  if (error) throw error;
  const urls = await signedUrls([path]);
  if (urls[path]) app.goals[zoneId] = urls[path];
}

/* 청소 기록 시작 → (청소) → 종료 저장. 시작 시각·날짜는 서버가 정합니다. */
async function beginRun(before) {
  if (!isOnline())
    throw new Error("공유 서버에 연결되지 않아 청소를 시작할 수 없어요.");
  const run = {
    user: app.user,
    zoneId: app.zone.id,
    zoneName: app.zone.name,
    tool: app.tool,
    beforeDataUrl: before.dataUrl,
    afterDataUrl: "",
    strokes: 0,
    activeSec: 0,
    shared: false,
  };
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
  app.run = run; // 아래 단계가 실패해도 cancelRun이 서버의 임시 기록을 지울 수 있게
  run.beforePath = await uploadPhoto(
    `${SPACE}/${data.id}/before.jpg`,
    before.blob,
  );
  const { data: startedAt, error: beginError } = await app.cloud.rpc(
    "begin_cleaning",
    { p_id: run.id },
  );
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
    if (run.beforePath)
      await app.cloud.storage.from(PHOTO_BUCKET).remove([run.beforePath]);
    const { error } = await app.cloud.from(DB_TABLE).delete().eq("id", run.id);
    if (error) throw error;
  } catch (error) {
    console.warn("[공유 서버] 임시 기록 정리 실패", error);
  }
}
async function saveRun(run, after) {
  const tracker = app.tracker,
    wipe = app.wipe;
  stopCamera();
  run.afterDataUrl = after.dataUrl;
  run.endedAt = new Date().toISOString();
  run.durationSec = Math.max(
    0,
    Math.round((run.endMono - run.startMono) / 1000),
  );
  if (isWipe(run)) {
    // 걸레: 횟수 대신 청소 영역 일치율. 추적하지 못했으면 0%로 남고 임의의 값을 만들지 않음
    run.strokes = null;
    run.coverage = wipe ? wipe.pct : 0;
    run.coverageGrid = wipe ? wipe.encode() : "";
    run.activeSec = wipe
      ? Math.min(run.durationSec, Math.round(wipe.trackedMs / 1000))
      : 0;
    run.trackingStatus =
      !tracker || !wipe
        ? "트래킹을 실행하지 못함"
        : wipe.trackedMs < 1000
          ? "걸레를 추적하지 못함"
          : run.coverage >= WIPE.DONE_PCT
            ? "걸레 추적됨 · 청소 완료 기준 달성"
            : "걸레 추적됨";
  } else {
    run.strokes = tracker ? tracker.count : 0;
    run.activeSec = tracker ? Math.round(tracker.activeMs / 1000) : 0;
    run.trackingStatus = !tracker
      ? "트래킹을 실행하지 못함"
      : tracker.activeMs >= TRACK.RECOGNIZE_MS
        ? "청소 동작 인식됨"
        : run.strokes > 0
          ? "청소 동작 일부 감지"
          : "위아래 왕복 동작이 감지되지 않음";
  }
  const { startMono, endMono, finishing, wipeMask, ...record } = run;
  try {
    await finishOnServer(record, after.blob);
    toast("공유 서버에 청소 기록과 사진을 저장했어요.");
  } catch (error) {
    // 실패하면 이 기기에 보관해 두고 결과 화면에서 다시 보낼 수 있게 합니다.
    record.syncError = errText(error);
    console.error("[공유 서버] 청소 기록 저장 실패", error);
    toast(
      "공유 서버 저장에 실패했어요. 결과 화면에서 다시 시도할 수 있어요.",
      4200,
    );
    await pending.put(record).catch(() => {});
  }
  app.records = sortRecords([
    record,
    ...app.records.filter((r) => r.id !== record.id),
  ]);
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
  // 걸레 기록은 영역 일치율을 받는 별도 함수(v8)로 저장 — 밀대 기록의 저장 방식은 그대로
  const { error } = isWipe(record)
    ? await app.cloud.rpc("finish_wipe_cleaning", {
        p_id: record.id,
        p_after_path: afterPath,
        p_coverage: record.coverage,
        p_coverage_grid: record.coverageGrid || null,
        p_tracking_status: record.trackingStatus,
        p_elapsed_seconds: record.durationSec,
        p_active_seconds: record.activeSec,
      })
    : await app.cloud.rpc("finish_cleaning", {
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
  if (!app.records.find((r) => r.id === record.id)?.shared)
    throw new Error("서버에서 공유 상태를 확인하지 못했어요.");
}
/* 기록 삭제 — 오늘 이 사람이 이 구역에 남긴 기록(보낸 기록 포함)과 그 사진만 지웁니다.
   다른 구역·이전 날짜 기록·목표 사진은 지우지 않으며, 서버 함수(delete_cleaning)도 오늘 기록만 지우도록 막혀 있습니다.
   다른 기기는 자동 동기화(변경 확인)로 같은 결과를 받습니다. */
async function deleteRecord(record) {
  if (!isOnline()) throw new Error("공유 서버에 연결되어 있지 않아요.");
  const group = app.records.filter(
    (x) =>
      x.user === record.user &&
      x.zoneId === record.zoneId &&
      x.date === record.date,
  );
  const paths = group.flatMap((x) => [
    `${SPACE}/${x.id}/before.jpg`,
    `${SPACE}/${x.id}/after.jpg`,
  ]);
  const { error: photoError } = await app.cloud.storage
    .from(PHOTO_BUCKET)
    .remove(paths);
  if (photoError) console.warn("[공유 서버] 사진 삭제 실패", photoError); // 기록이 지워지면 사진도 앱에서 보이지 않음
  const { error } = await app.cloud.rpc("delete_cleaning", { p_id: record.id });
  if (error) throw error;
  await Promise.all(group.map((x) => pending.remove(x.id).catch(() => {})));
  await refreshCloud();
  if (app.records.some((x) => group.some((g) => g.id === x.id)))
    throw new Error("서버에서 삭제를 확인하지 못했어요.");
}
// 걸레 청소는 서버에 v8(영역 일치율 칸·걸레 도구)이 있어야 저장할 수 있어서, 시작 전에 한 번 확인합니다.
async function checkWipeReady() {
  if (app.wipeReady) return;
  if (!isOnline()) throw new Error("공유 서버에 연결되어 있지 않아요.");
  const { error } = await app.cloud
    .from(DB_TABLE)
    .select("coverage_pct")
    .limit(1);
  if (error) throw error;
  app.wipeReady = true;
}
async function shareDay(day, user) {
  if (!isOnline()) throw new Error("공유 서버에 연결되어 있지 않아요.");
  const { error } = await app.cloud.rpc("share_cleaning_day", {
    p_day: day,
    p_name: PEOPLE[user],
  });
  if (error) throw error;
  await refreshCloud();
  if (todayState().unshared.length)
    throw new Error("서버에서 공유 상태를 확인하지 못했어요.");
}

/* ── 6. 화면 전환 · 새로고침 ──────────────────────────────
   go(페이지, 매개변수, 방향)  방향: 1=다음(오른쪽에서), -1=이전(왼쪽에서), 0=제자리 페이드, null=애니메이션 없음 */
const PAGES = {};
const LIVE_PAGES = ["home", "calendar", "report"]; // 상대방 기록을 기다리는 화면 → 자동으로 새 기록 확인
let navLock = false;
const NAV_MS = 300;
const currentPage = () =>
  [...stage.children].find(
    (c) => c.classList.contains("page") && !c.classList.contains("leaving"),
  );
function pageMarkup(view) {
  return (
    (view.bar || "") +
    `<div class="body">${view.html}</div>` +
    (view.foot ? `<footer class="foot">${view.foot}</footer>` : "")
  );
}
function go(name, params = {}, dir = 1) {
  if (navLock) {
    setTimeout(() => go(name, params, dir), 60);
    return;
  }
  if (!["setup", "area", "camera"].includes(name)) stopCamera();
  if (name !== "area") app.area = null; // 지정한 닦을 영역은 청소를 시작하면 기록(run)으로 옮겨 감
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
    setTimeout(
      () => {
        old.remove();
        el.classList.remove(`in-${kind}`);
        navLock = false;
      },
      kind === "fade" ? 240 : NAV_MS + 20,
    );
  } else if (old) old.remove();
  app.fitObs?.disconnect(); // 3:4 화면 맞춤은 그 화면(영역 지정·걸레 청소)의 mount에서 다시 연결
  app.fitObs = null;
  view.mount?.(el);
  // 다른 화면에서 돌아왔을 때도 서버의 새 기록을 확인
  if (LIVE_PAGES.includes(name) && Date.now() - app.checkedAt > 5000)
    setTimeout(() => pollCloud(), NAV_MS + 80);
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
  switch: () => {
    app.pendingUser = app.user;
    go("welcome", {}, -1);
  },
  calendar: () => go("calendar"),
  conn: async () => {
    if (app.conn.state === "online")
      toast(
        "공유 서버에 연결되어 있어요. 이 링크의 기록과 사진은 링크를 아는 누구나 볼 수 있는 공개 시연용이에요.",
        4200,
      );
    else if (app.conn.state === "error") {
      toast("공유 서버에 다시 연결하는 중…");
      await connectCloud();
      softRefresh();
      toast(
        isOnline()
          ? "공유 서버에 연결했어요."
          : `연결 실패: ${app.conn.detail} ${app.conn.hint}`,
        4200,
      );
    }
  },
};
function onAction(event, el) {
  const target = event.target.closest("[data-act]");
  if (!target || !el.contains(target)) return;
  if (navLock || el.classList.contains("leaving") || target.disabled) return;
  const fn =
    el.view.actions?.[target.dataset.act] || COMMON[target.dataset.act];
  if (fn) fn(target, event, el);
}
// 터치 피드백: 누르는 동안 살짝 축소
let pressed = null;
const release = () => {
  pressed?.classList.remove("is-pressed");
  pressed = null;
};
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

/* 화면 조각 */
function bar({ start = "", center = "", end = "" } = {}) {
  return `<header class="bar"><div class="bar-side">${start}</div><div class="bar-center">${center}</div><div class="bar-side end">${end}</div></header>`;
}
const backBtn = () =>
  `<button class="icon-btn tap" data-act="back" aria-label="뒤로 가기">${ICON.back}</button>`;
const calBtn = () =>
  `<button class="icon-btn tap" data-act="calendar" aria-label="청소 캘린더">${ICON.cal}</button>`;
// 간단한 확인 팝업 (새 화면 없이 현재 화면 위에 표시). 선택 결과를 true/false로 돌려줍니다.
// body: 문장 아래에 넣는 앱 내부 HTML(걸레질 안내) · tone: 확인 버튼 색 (danger=빨강, primary=초록)
function confirmDialog({ title, text = "", ok, body = "", tone = "danger" }) {
  return new Promise((resolve) => {
    const box = document.createElement("div");
    box.className = "dialog";
    box.innerHTML = `<div class="dialog-box" role="alertdialog" aria-modal="true" aria-label="${esc(title)}">
      <p class="dialog-title">${esc(title)}</p>${text ? `<p class="dialog-text">${esc(text)}</p>` : ""}${body}
      <div class="dialog-actions"><button class="btn soft tap" data-answer="no">취소</button><button class="btn ${tone === "danger" ? "danger" : ""} tap" data-answer="yes">${esc(ok)}</button></div></div>`;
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
// 준비 단계 표시 — 밀대: 도구·거치·청소 3단계 / 걸레: 영역 지정이 더해져 4단계
const steps = (n, total = isWipe(app) ? 4 : 3) =>
  `<div class="steps" role="img" aria-label="청소 준비 ${n}/${total}단계">${Array.from({ length: total }, (_, i) => `<i class="${i < n ? "on" : ""}"></i>`).join("")}</div>`;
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
const updateStoreNotes = () =>
  $$(".page:not(.leaving) .store-note").forEach((n) => {
    n.outerHTML = storeNote();
  });
function recordRow(r) {
  const zone = zoneById(r.zoneId);
  return `<button class="row tap" data-act="record" data-id="${esc(r.id)}" aria-label="${esc(r.zoneName)} 청소 결과 보기">
    <span class="row-thumbs"><img src="${photo(r, "before") || zone?.photo || ""}" alt="" loading="lazy"><img src="${photo(r, "after") || zone?.photo || ""}" alt="" loading="lazy"></span>
    <span><span class="row-title">${esc(zone?.name || r.zoneName)}</span>
      <span class="row-sub">${clock(r.startedAt)} · ${esc(r.tool || "도구 미기록")} · ${fmtDur(r.durationSec)} · ${isWipe(r) ? `일치율 ${pctText(r.coverage)}` : Number.isInteger(r.strokes) ? `${r.strokes}회` : "횟수 없음"}${r.user === app.user ? (r.shared ? " · 공유 완료" : " · 공유 전") : ""}</span></span>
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
        $$(".choice", el).forEach((c) =>
          c.setAttribute("aria-pressed", String(c === t)),
        );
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
    try {
      await refreshCloud();
    } catch (error) {
      toast(`최신 기록을 불러오지 못했어요: ${errText(error)}`, 4200);
    }
  } else await connectCloud();
  if (app.conn.state === "error")
    toast(
      `공유 서버 연결 실패: ${app.conn.detail} 아래 저장 상태를 눌러 다시 연결할 수 있어요.`,
      5000,
    );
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
    bar: bar({ start: userChip(), center: wordmark("small"), end: calBtn() }),
    back: () => COMMON.switch(),
  };
  if (!s.owner) return { ...base, ...homeFree(s) };
  return { ...base, ...(s.isCleaner ? homeCleaner(s) : homeViewer(s)) };
};
// 구역 타일 — 상태: todo(청소 전) · done(청소 완료) · shared(공유 완료) · wait(상대방 기록 대기)
function zoneTile(
  zone,
  { state, label, selected = false, i = 0, pop = false },
) {
  const finished = state === "done" || state === "shared";
  return `<button class="zone tap ${finished ? `done ${state}` : state} rise" data-act="zone" data-zone="${zone.id}" aria-pressed="${selected}" style="--i:${i}" aria-label="${zone.name}, ${label}">
    <span class="zone-photo"><img src="${zone.photo}" alt="" draggable="false">${finished ? `<span class="zone-check ${pop ? "pop" : ""}">${ICON.check}</span>` : ""}</span>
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
    foot = s.allShared
      ? `<p class="foot-note sent">${ICON.check}${PEOPLE[s.partner]}님께 오늘의 기록을 모두 보냈어요</p><button class="btn soft tap" data-act="calendar">청소 캘린더 보기</button>`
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
          state: !r ? "todo" : r.shared ? "shared" : "done",
          label: !r
            ? "청소 전"
            : `${r.shared ? "공유 완료" : "청소 완료"} · ${fmtDur(r.durationSec)}`,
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
          toast("공유 서버에 연결된 뒤 청소를 기록할 수 있어요.");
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
          <p class="ss-sub">${s.anyShared ? `${clock(sharedAt)} · ${s.done}개 구역 공유됨` : `${owner}님이 구역을 청소하고 기록을 보내면 여기에서 볼 수 있어요.`}</p>
        </div>
      </div>
      <h2 class="section-label rise" style="--i:3">오늘의 청소 구역</h2>
      <div class="zone-grid">${ZONES.map((z, i) => {
        const r = s.byZone[z.id];
        return zoneTile(z, {
          state: r ? "shared" : "wait",
          label: r ? `공유 완료 · ${fmtDur(r.durationSec)}` : "공유 전",
          i: i + 3,
        });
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
  const lastDay = [...new Set(visibleRecords().map((r) => r.date))]
    .filter((d) => d <= s.today)
    .sort()
    .pop();
  const last = lastDay ? dayInfo(lastDay) : null;
  return {
    html: `
      <p class="eyebrow rise">${longDate(s.today)}</p>
      <h1 class="display rise" style="--i:1">오늘은 청소 일정이<br>없는 날이에요!</h1>
      <p class="lead rise" style="--i:2">다음 청소는 <b>${shortDate(nextKey)}</b>, ${PEOPLE[nextOwner]}님 차례예요.</p>
      <div class="free-people rise" style="--i:3">${USERS.map(
        (
          u,
        ) => `<div class="free-person ${u === nextOwner ? "next" : ""}" style="--cx:${PERSON[u].cx}">
          <span class="choice-art"><img src="assets/${PERSON[u].art}_${u === nextOwner ? "green" : "gray"}.png" alt="" draggable="false"></span>
          <p>${PEOPLE[u]}님<span>다음 청소 ${shortDate(nextDay(s.today, (o) => o === u))}</span></p></div>`,
      ).join("")}</div>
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
        $(".steps", el).outerHTML = steps(1); // 걸레는 영역 지정 단계가 더해져 4단계
      },
      next: async (t) => {
        if (isWipe(app)) {
          t.disabled = true;
          t.innerHTML = `<span class="spinner"></span>확인 중…`;
          try {
            await checkWipeReady();
          } catch (error) {
            t.disabled = false;
            t.textContent = "다음";
            toast(`걸레 청소를 시작할 수 없어요: ${errText(error)}`, 5200);
            return;
          }
        }
        go("setup");
      },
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
        <div><p>목표 상태 사진</p><p class="caption">${app.goals[zone.id] ? "직접 등록한 깨끗한 상태" : "등록된 실제 공간 사진"}</p></div>
        <label class="link tap">변경<input type="file" accept="image/*" hidden data-goal-input></label>
      </div>`,
    foot: `<button class="btn tap" data-act="camOn">카메라 켜기</button>
      <p class="foot-caption">${isWipe(app) ? "청소 전 사진 위에 닦을 영역을 표시한 뒤 시작해요" : "청소 전 사진을 찍은 뒤 기록을 시작해요"} · 영상은 저장하지 않아요</p>`,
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
        $("#cam-pill span", el).textContent = off
          ? "카메라 켜짐"
          : "카메라 켜짐 · 기준 사진 겹침";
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
          // 걸레: 이 사진 위에 닦을 영역을 정한 뒤 기록을 시작 (휴대폰은 그대로 거치, 카메라는 켜 둠)
          if (isWipe(app)) {
            app.area = { before };
            go("area");
            return;
          }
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

/* ── 8-3. 화면: 걸레로 닦을 영역 지정 (걸레만) ─────────────
   청소 전 사진에서 닦을 면을 자동으로 찾아 빨간색으로 보여 주고, 탭·붓으로 고칩니다. */
const WIPE_GUIDE = `<ol class="guide-steps">
  <li><b>1</b><span>화면의 <em>빨간색 영역</em>이 걸레로 닦을 곳이에요.</span></li>
  <li><b>2</b><span>시작하면 화면 속 걸레를 손가락으로 감싸 주세요. 걸레가 카메라에 보이도록 잡고 빨간 영역을 골고루 닦아요.</span></li>
  <li><b>3</b><span>닦은 곳은 실시간으로 초록색으로 바뀌어요. ${WIPE.DONE_PCT}% 이상 닦으면 완료 안내가 나오고, 끝나면 기록을 보낼 수 있어요.</span></li>
</ol><p class="guide-tip">바닥·책상과 색이 다른 걸레일수록 잘 따라가요 · 청소 중에는 휴대폰을 움직이지 말아 주세요</p>`;
PAGES.area = () => {
  const zone = app.zone,
    area = app.area;
  if (!zone || !area?.before) {
    setTimeout(() => go("home", {}, -1));
    return null;
  }
  const mode = area.mode || "add";
  return {
    cls: "fit",
    bar: bar({ start: backBtn(), center: steps(3) }),
    html: `
      <p class="eyebrow accent">${zone.name} · ${WIPE_TOOL}</p>
      <h1 class="title">걸레로 닦을 영역을<br>확인해 주세요</h1>
      <div class="cam-fit"><div class="cam area" id="area">
        <img src="${area.before.dataUrl}" alt="${zone.name} 청소 전 사진" draggable="false">
        <canvas aria-hidden="true"></canvas>
        <span class="cam-pill" id="area-pill" data-tone="rec"><i class="dot"></i><span>닦을 면을 찾는 중</span></span>
      </div></div>
      <div class="area-tools">
        <div class="seg" data-i="${mode === "erase" ? 1 : 0}" role="group" aria-label="영역 고치기">
          <span class="seg-ind"></span>
          <button class="tap" data-act="mode" data-mode="add" aria-pressed="${mode === "add"}">칠하기</button>
          <button class="tap" data-act="mode" data-mode="erase" aria-pressed="${mode === "erase"}">지우기</button>
        </div>
        <button class="link tap" data-act="undo">되돌리기</button>
        <button class="link tap" data-act="auto">자동</button>
      </div>
      <p class="caption area-cap" id="area-cap">탭하면 비슷한 면을 한 번에, 드래그하면 붓처럼 고쳐요</p>`,
    foot: `<button class="btn tap" data-act="start" disabled>이 영역으로 걸레질 시작</button>`,
    back: () => {
      stopCamera();
      go("setup", {}, -1);
    },
    mount: (el) => mountAreaEditor(el),
    actions: {
      mode: (t, e, el) => {
        area.mode = t.dataset.mode;
        $(".seg", el).dataset.i = area.mode === "erase" ? "1" : "0";
        $$(".seg button", el).forEach((b) =>
          b.setAttribute("aria-pressed", String(b === t)),
        );
      },
      undo: (t, e, el) => {
        if (!area.history?.length) {
          toast("되돌릴 수정이 없어요.");
          return;
        }
        area.mask = area.history.pop();
        area.edited = true;
        paintArea(el);
      },
      auto: (t, e, el) => {
        if (!area.img) {
          toast(
            "사진을 분석하지 못해 자동 선택을 쓸 수 없어요. 직접 칠해 주세요.",
          );
          return;
        }
        pushAreaHistory(area);
        area.mask = autoSurface(area.img);
        area.edited = false;
        paintArea(el);
        if (!maskCount(area.mask))
          toast(
            "닦을 면을 자동으로 찾지 못했어요. 닦을 곳을 탭하거나 칠해 주세요.",
            3600,
          );
      },
      start: async (t, e, el) => {
        const ok = await confirmDialog({
          title: "이렇게 걸레질해 주세요",
          ok: "걸레질 시작",
          tone: "primary",
          body: WIPE_GUIDE,
        });
        if (!ok || !el.isConnected) return;
        const backButton = $('[data-act="back"]', el);
        t.disabled = backButton.disabled = true;
        t.innerHTML = `<span class="spinner"></span>청소를 시작하는 중…`;
        try {
          await openCamera(); // 화면을 잠시 벗어났다 돌아왔다면 카메라를 다시 켬
          await beginRun(area.before);
          app.run.wipeMask = area.mask.slice();
          go("camera");
        } catch (error) {
          await cancelRun();
          console.error("[청소 시작 실패]", error);
          t.disabled = backButton.disabled = false;
          t.textContent = "이 영역으로 걸레질 시작";
          toast(
            `청소를 시작하지 못했어요: ${error?.name ? cameraErrorText(error) : errText(error)}`,
            5000,
          );
        }
      },
    },
  };
};
async function mountAreaEditor(el) {
  const area = app.area,
    box = $("#area", el);
  observeFit($(".cam-fit", el), box, () => paintArea(el));
  // 사진 분석은 한 번만 (화면이 다시 그려져도 같은 결과를 기다림)
  area.ready ||= (async () => {
    try {
      area.img = await surfaceImage(area.before.blob);
    } catch (error) {
      console.warn("[영역 분석 실패]", error);
      toast("사진을 분석하지 못했어요. 닦을 곳을 직접 칠해 주세요.", 3600);
    }
    area.mask = area.img
      ? autoSurface(area.img)
      : new Uint8Array(WIPE.GRID[0] * WIPE.GRID[1]);
    area.history = [];
  })();
  await area.ready;
  if (!el.isConnected || app.area !== area) return;
  paintArea(el);
  bindAreaBrush(el, box);
}
// 빨간 가이드 다시 그리기 + 안내 문구·시작 버튼 갱신 (붓질 중에는 한 프레임에 한 번만)
function paintArea(el) {
  const area = app.area,
    box = $("#area", el);
  if (!area?.mask || !box) return;
  if (area.raf) return;
  area.raf = requestAnimationFrame(() => {
    area.raf = 0;
    const canvas = $("canvas", box),
      dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const cw = Math.round(box.clientWidth * dpr),
      ch = Math.round(box.clientHeight * dpr);
    if (!cw || !ch) return;
    const [GW, GH] = WIPE.GRID;
    guideLayer(area.mask, GW, GH, cw, ch, canvas);
    if (area.cursor) {
      // 붓질 중인 자리와 붓 크기
      const ctx = canvas.getContext("2d");
      ctx.strokeStyle = "rgba(255,255,255,.95)";
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.arc(
        (area.cursor.x / GW) * cw,
        (area.cursor.y / GH) * ch,
        WIPE.BRUSH * cw,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
    }
    const pct = (maskCount(area.mask) / (GW * GH)) * 100;
    const enough = pct >= WIPE.MIN_AREA * 100;
    const [text, tone] = !enough
      ? ["닦을 곳을 탭하거나 칠해 주세요", "warn"]
      : area.edited
        ? ["직접 고친 닦을 영역", "good"]
        : ["자동으로 찾은 닦을 영역", "good"];
    $("#area-pill span", el).textContent = text;
    $("#area-pill", el).dataset.tone = tone;
    $("#area-cap", el).innerHTML = enough
      ? `사진의 <b>${Math.round(pct)}%</b>를 닦을 영역으로 정했어요 · 탭하면 비슷한 면을 한 번에, 드래그하면 붓처럼 고쳐요`
      : "닦을 면을 탭하면 비슷한 부분을 한 번에 칠해요 · 드래그하면 붓처럼 칠해요";
    $('[data-act="start"]', el).disabled = !enough;
  });
}
const pushAreaHistory = (area) => {
  area.history.push(area.mask.slice());
  if (area.history.length > 20) area.history.shift();
};
// 영역 고치기: 탭 = 비슷한 면을 한 번에 칠하기/지우기, 드래그 = 붓
function bindAreaBrush(el, box) {
  if (box.dataset.bound) return;
  box.dataset.bound = "1";
  const area = app.area,
    [GW, GH] = WIPE.GRID,
    R = WIPE.BRUSH * GW;
  let down = null,
    last = null,
    brushing = false;
  const at = (e) => {
    const r = box.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * GW,
      y: ((e.clientY - r.top) / r.height) * GH,
      sx: e.clientX,
      sy: e.clientY,
    };
  };
  box.addEventListener("pointerdown", (e) => {
    if (!area.mask) return;
    down = last = at(e);
    brushing = false;
    try {
      box.setPointerCapture(e.pointerId);
    } catch {
      /* 무시 */
    }
  });
  box.addEventListener("pointermove", (e) => {
    if (!down) return;
    const p = at(e);
    if (!brushing) {
      if (Math.hypot(p.sx - down.sx, p.sy - down.sy) < 8) return;
      brushing = true;
      pushAreaHistory(area);
    }
    brushLine(area.mask, GW, GH, last, p, R, area.mode === "erase" ? 0 : 1);
    last = area.cursor = p;
    area.edited = true;
    paintArea(el);
  });
  box.addEventListener("pointerup", (e) => {
    if (!down) return;
    const p = at(e);
    down = null;
    area.cursor = null;
    if (!brushing) {
      pushAreaHistory(area);
      if (!smartPick(area, p)) area.history.pop();
      else area.edited = true;
    }
    paintArea(el);
  });
  box.addEventListener("pointercancel", () => {
    down = null;
    area.cursor = null;
    paintArea(el);
  });
}
// 탭한 자리와 색이 이어지는 면을 한 번에 칠하거나(칠하기) 지움(지우기). 바뀐 것이 있으면 true
function smartPick(area, p) {
  const [GW, GH] = WIPE.GRID,
    x = clamp(Math.floor(p.x), 0, GW - 1),
    y = clamp(Math.floor(p.y), 0, GH - 1),
    i = y * GW + x;
  const erase = area.mode === "erase";
  if (erase && !area.mask[i]) {
    toast(
      "빨간 영역 안을 탭하면 비슷한 부분을 한 번에 지워요. 조금씩 지우려면 드래그하세요.",
      3200,
    );
    return false;
  }
  const region = area.img
    ? growSurface(area.img, [i], erase ? area.mask : null)
    : null;
  const size = region ? maskCount(region) : 0;
  if (size < GW * GH * 0.003) {
    // 비슷한 면이 아주 작으면(또는 사진 분석 불가) 붓 한 번으로 처리
    brushLine(area.mask, GW, GH, p, p, WIPE.BRUSH * GW, erase ? 0 : 1);
    return true;
  }
  if (!erase) smoothMask(region, GW, GH);
  for (let k = 0; k < region.length; k++)
    if (region[k]) area.mask[k] = erase ? 0 : 1;
  return true;
}
// 3:4 화면 상자를 남은 공간에 꼭 맞게 — 청소 전 사진·카메라·가이드가 같은 구도로 겹치도록
function observeFit(wrap, box, after) {
  app.fitObs?.disconnect();
  const apply = () => {
    const W = wrap.clientWidth,
      H = wrap.clientHeight;
    if (!W || !H) return;
    const w = Math.floor(Math.min(W, H * 0.75));
    if (box.style.width === `${w}px`) return;
    box.style.width = `${w}px`;
    box.style.height = `${Math.round(w / 0.75)}px`;
    after?.();
  };
  apply();
  app.fitObs = new ResizeObserver(apply);
  app.fitObs.observe(wrap);
}

/* ── 8-4. 화면: 청소 중 ──────────────────────────────────── */
PAGES.camera = () => {
  const run = app.run;
  if (!run) {
    setTimeout(() => go("home", {}, -1));
    return null;
  }
  const wipe = isWipe(run); // 걸레: 횟수 대신 청소 영역 가이드와 일치율
  const cam = `<div class="cam live on ${wipe ? "wipe" : ""}" id="cam" aria-label="카메라 화면. ${wipe ? "걸레" : "밀대 헤드"}를 드래그해 네모로 감싸면 그 도구를 따라가요">
        <video playsinline muted autoplay></video>
        <span class="cam-pill" id="track-pill" data-tone="rec"><i class="dot"></i><span>카메라를 맞추는 중</span></span>
        <div class="countdown"></div><div class="flash"></div>
      </div>`;
  return {
    cls: "fit",
    bar: bar({
      center: steps(wipe ? 4 : 3),
      end: `<span class="rec">촬영 중</span>`,
    }),
    html: `
      <div class="cam-head">
        <h1 class="title">${wipe ? "걸레질하는 모습을 보여주세요!" : "청소하는 모습을 보여주세요!"}</h1>
        <p class="caption">${esc(run.zoneName)} · 사용 도구 <b style="color:var(--ink);font-weight:600">${esc(run.tool)}</b></p>
      </div>
      ${wipe ? `<div class="cam-fit">${cam}</div>` : cam}
      <div class="live-stats">
        <div><p class="stat-label">청소 시간</p><p class="stat-value num" id="t-time">00:00</p></div>
        ${
          wipe
            ? `<div><p class="stat-label">청소 영역 일치율</p><p class="stat-value num" id="t-cov-wrap"><span id="t-cov">0</span><small>%</small></p></div>`
            : `<div><p class="stat-label">청소 횟수</p><p class="stat-value num"><span id="t-count">0</span><small>회</small></p></div>`
        }
      </div>
      <p class="live-hint" id="t-hint">${
        wipe
          ? "화면 속 걸레를 손가락으로 드래그해 네모로 감싸 주세요 · 빨간 영역을 닦으면 초록색으로 바뀌어요"
          : "밀대 헤드를 손가락으로 드래그해 네모로 감싸 주세요 (한 번 터치하면 기본 크기) · 위로 올렸다가 내리면 1회"
      }</p>`,
    foot: `<div class="btn-row"><button class="btn soft tap" data-act="cancel">취소</button><button class="btn tap" data-act="finish">청소 끝내기</button></div>`,
    back: () => toast("청소를 끝내거나 취소한 뒤 이동할 수 있어요."),
    mount: (el) => {
      const frame = $("#cam", el);
      const video = $("video", frame);
      // 걸레: 카메라 화면을 청소 전 사진과 같은 3:4로 맞춰 가이드 전체가 보이고 정확히 겹치게 함
      if (wipe) observeFit($(".cam-fit", el), frame);
      attachVideo(video)
        .then(() =>
          startTracker(
            video,
            frame,
            el,
            wipe ? new WipeCoverage(run.wipeMask) : null,
          ),
        )
        .catch((error) => {
          $("#track-pill span", el).textContent =
            "카메라 영상을 받을 수 없어요";
          toast(error.message);
        });
    },
    actions: {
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
        t.disabled = true;
        $('[data-act="cancel"]', el).disabled = true;
        t.textContent = "청소 후 사진을 찍는 중";
        const frame = $("#cam", el);
        const ok = await countdown(
          frame,
          wipe
            ? "걸레를 화면 밖으로 잠시 치워주세요"
            : "도구를 화면 밖으로 잠시 치워주세요",
        );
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
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
    throw new Error("카메라는 HTTPS 주소(또는 localhost)에서만 쓸 수 있어요.");
  app.stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: "environment" },
      width: { ideal: 1280 },
      height: { ideal: 960 },
    },
  });
  try {
    if ("wakeLock" in navigator)
      app.wakeLock = await navigator.wakeLock.request("screen");
  } catch {
    /* 지원하지 않는 기기 */
  }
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
function stopCamera() {
  app.resizeObs?.disconnect();
  app.resizeObs = null;
  app.p5?.remove();
  app.p5 = null;
  app.stream?.getTracks().forEach((track) => track.stop());
  app.stream = null;
  $$("video").forEach((v) => {
    v.srcObject = null;
  });
  app.wakeLock?.release().catch(() => {});
  app.wakeLock = null;
  app.tracker = null;
  app.wipe = null;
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
  const vw = video.videoWidth,
    vh = video.videoHeight;
  if (!vw || !vh)
    return Promise.reject(new Error("카메라 영상이 아직 준비되지 않았어요."));
  let sw = vw,
    sh = vh;
  if (vw / vh > 3 / 4) sw = Math.round(vh * 0.75);
  else sh = Math.round(vw / 0.75);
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
  return canvasToJpeg(canvas, 0.82, "사진을 촬영하지 못했어요.").then(
    (blob) =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ blob, dataUrl: reader.result });
        reader.onerror = () => reject(new Error("사진을 읽지 못했어요."));
        reader.readAsDataURL(blob);
      }),
  );
}
// 캔버스 → JPEG 파일. 사진 저장소는 JPEG만 받습니다.
// 일부 Safari(아이패드 등)는 toBlob에 JPEG를 요청해도 PNG를 돌려주므로 결과 형식을 확인하고,
// PNG가 오면 toDataURL로 JPEG를 다시 만들어 봄 → 그래도 JPEG를 못 만드는 브라우저면 형식 표시만 JPEG로 붙여 올림
// (이미지를 보여 줄 때 브라우저는 파일 내용을 보고 PNG로 알아서 읽으므로 화면에는 그대로 보입니다)
async function canvasToJpeg(canvas, quality, failText) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (blob?.type === "image/jpeg") return blob;
  let url = "";
  try {
    url = canvas.toDataURL("image/jpeg", quality);
  } catch {
    /* 무시하고 아래로 */
  }
  if (url.startsWith("data:image/jpeg")) return (await fetch(url)).blob();
  if (blob) return new Blob([blob], { type: "image/jpeg" });
  throw new Error(failText);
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
  return canvasToJpeg(canvas, 0.82, "사진을 변환하지 못했어요.");
}

/* 청소 도구 트래커 — 사용자가 네모로 감싼 밀대 헤드를 '색'으로 따라갑니다.
   왜 색인가: 밀대 헤드는 무늬가 거의 없고 밝기도 바닥과 비슷합니다. 밝기 무늬(광학 흐름·모양 비교)로 따라가면
             네모 안에서 유일하게 무늬가 뚜렷한 '바닥 격자 줄눈'을 따라가 버립니다. 대신 색(푸른빛·누런빛)은 다릅니다.
   1) 지정할 때: 네모 안의 색 분포와 네모 둘레(바닥)의 색 분포를 비교해 '헤드에만 있는 색' 표를 만듦
      → 네모 안에 섞인 바닥 색과 줄눈 색은 둘레에도 있으므로 저절로 빠짐. 크게 감싸도 헤드 크기로 맞춰 줄임
   2) 매 프레임: 각 점이 '헤드 색'일 정도를 구하고, 안쪽은 헤드 색이 많고 바로 바깥 둘레는 적은 자리·크기를 찾음
      (색 대비 = 안쪽 평균 − 둘레 평균). 빠르게 밀어 흐려져도 색은 남아 있어 잘 놓치지 않음
   3) 대비가 처음보다 크게 떨어지면 즉시 '찾는 중'(횟수 측정 멈춤) → 점점 넓게 다시 찾고, 못 찾으면 다시 지정 안내
   4) 헤드 밖 배경 점들의 광학 흐름 = 손에 든 휴대폰의 움직임. 이것을 뺀 헤드 중심의 세로 위치로 '위 → 아래' 1회
      (배경 측정에는 오히려 바닥 격자 무늬가 도움이 됨)
   좌표는 모두 '분석 이미지(카메라 영상 전체를 줄인 것)'의 px 기준입니다. 화면 좌표와는 coverMap으로 변환합니다. */
class CleaningTracker {
  constructor() {
    this.w = 0;
    this.h = 0;
    this.status = "needtarget";
    this.count = 0;
    this.activeMs = 0;
    this.lastCountAt = -Infinity;
    this.lastAt = 0;
    this.box = null; // 헤드 영역 {x, y, w, h} (왼쪽 위 + 크기)
    this.trail = [];
    this.pending = null;
    this.prev = null;
    this.like = new Float32Array(COLOR_BINS); // 색 칸마다 '헤드 색'일 정도(0~1)
    this.resetStroke();
  }
  // 사용자가 지정한 영역(카메라 영상 비율 좌표 0~1)을 다음 프레임에서 추적 대상으로 설정
  select(box) {
    this.pending = box;
  }
  resetStroke() {
    this.dir = 0; // 0: 아직 모름, -1: 위로 이동 중, 1: 아래로 이동 중
    this.pivot = null; // 마지막으로 방향이 바뀐 지점 {x, y, t}
    this.extreme = null; // 현재 방향에서 가장 멀리 간 지점 {x, y, t}
  }
  center() {
    return { x: this.box.x + this.box.w / 2, y: this.box.y + this.box.h / 2 };
  }
  process(rgba, w, h, now) {
    const dt = this.lastAt ? Math.min(250, now - this.lastAt) : 0;
    this.lastAt = now;
    if (now - this.lastCountAt < TRACK.ACTIVE_MS) this.activeMs += dt;
    if (w !== this.w || h !== this.h) {
      // 영상 크기가 바뀌면 좌표가 달라지므로 다시 지정
      this.w = w;
      this.h = h;
      this.prev = null;
      if (this.box) {
        this.box = null;
        this.status = "needtarget";
      }
    }
    const frame = buildFrame(rgba, w, h);
    const prev = this.prev;
    this.prev = frame;
    if (frame.mean < 14) {
      if (this.box) this.fail(now, "dark");
      return;
    }
    if (this.pending) {
      this.start(frame, this.pending, now);
      this.pending = null;
      return;
    }
    if (
      !this.box ||
      !prev ||
      this.status === "needtarget" ||
      this.status === "lost" ||
      this.status === "flat"
    )
      return;

    const bg = this.background(prev, frame); // 카메라 자체의 움직임
    this.cam.x += bg.dx;
    this.cam.y += bg.dy;
    const shaking = bg.ok && Math.hypot(bg.dx, bg.dy) > TRACK.SHAKE_PX; // 배경 점이 부족해 모를 때는 흔들림으로 보지 않음
    if (this.status === "searching" || this.status === "dark") {
      this.reacquire(frame, bg, now);
      return;
    }

    // 지난 위치 + 카메라 움직임 + 도구의 속도로 예상한 자리 주변에서 색 대비가 가장 큰 곳을 찾음
    const b = this.box,
      c = this.center();
    const guess = {
      x: c.x + bg.dx + this.vel.x * 0.7,
      y: c.y + bg.dy + this.vel.y * 0.7,
    };
    const radius =
      Math.max(b.w, b.h) * TRACK.SEARCH + Math.hypot(this.vel.x, this.vel.y);
    // 가까이 오면 커지고 기울면 납작해지므로 가로·세로 크기를 따로 조금씩 바꿔 봄
    const hit = this.locate(
      frame,
      guess,
      b.w,
      b.h,
      radius,
      this.sizes(b, [0.9, 1, 1.1]),
    );
    if (!hit || hit.score < TRACK.KEEP * this.ref) {
      this.fail(now);
      return;
    }
    const nc = { x: hit.x, y: hit.y };
    if (nc.x < 0 || nc.y < 0 || nc.x > this.w || nc.y > this.h) {
      this.fail(now);
      return;
    } // 화면 밖으로 나감
    const vx = nc.x - c.x - bg.dx,
      vy = nc.y - c.y - bg.dy,
      vmax = Math.max(b.w, b.h);
    this.vel = { x: clamp(vx, -vmax, vmax), y: clamp(vy, -vmax, vmax) };
    this.box = { x: nc.x - hit.w / 2, y: nc.y - hit.h / 2, w: hit.w, h: hit.h };
    // 헤드가 다른 바닥(그림자·다른 무늬) 위로 가도 구분되도록 둘레 색은 계속 새로 배움. 헤드 색은 아주 천천히
    if (hit.score > 0.7 * this.ref && ++this.ticks % 3 === 0)
      this.learn(frame, nc, hit.w, hit.h, 0.03, TRACK.LEARN);
    if (hit.score > this.ref) this.ref += (hit.score - this.ref) * 0.02; // 배울수록 헤드가 더 뚜렷해지면 기준도 천천히 올림
    this.status = shaking ? "shake" : "tracking";
    this.trail.push({ x: nc.x, y: nc.y, t: now });
    while (this.trail.length && now - this.trail[0].t > TRACK.TRAIL_MS)
      this.trail.shift();
    // 카메라 움직임을 뺀 '배경 기준' 위치로 왕복 판정 (흔들린 순간은 건너뜀)
    if (!shaking)
      this.step({ x: nc.x - this.cam.x, y: nc.y - this.cam.y, t: now });
  }
  // 지정한 영역에서 헤드 색을 배우고, 대충 크게 감쌌어도 헤드에 맞게 네모를 줄임
  start(frame, sel, now) {
    const box = {
      x: clamp(sel.x, 0, 1) * this.w,
      y: clamp(sel.y, 0, 1) * this.h,
      w: clamp(sel.w, 0, 1) * this.w,
      h: clamp(sel.h, 0, 1) * this.h,
    };
    box.w = Math.max(16, Math.min(box.w, this.w - box.x));
    box.h = Math.max(10, Math.min(box.h, this.h - box.y));
    // 감싼 네모로 색을 배운 뒤 헤드 영역 후보를 만듦 → 후보마다 다시 배워 보고, 색 대비가 최고의 85% 이상인 것 중
    // 가장 큰 것을 헤드로 (작은 조각일수록 대비가 높게 나오지만, 헤드 전체를 잡아야 덜 놓침)
    //  · 헤드 색 덩어리의 테두리 (작은 틈을 이은 것 / 잇지 않은 것 — 헤드 옆 종이 조각 등이 붙는지에 따라 다름)
    //  · 덩어리가 안 보일 때(헤드와 바닥 색이 아주 비슷할 때)를 위한, 대비가 가장 큰 크기로 줄인 네모
    // → 헤드보다 훨씬 크게 감싸도 헤드에 맞춰짐
    const whole = {
      x: box.x + box.w / 2,
      y: box.y + box.h / 2,
      w: box.w,
      h: box.h,
    };
    this.learn(frame, whole, whole.w, whole.h, 1, 1);
    const cands = [
      this.blobFit(frame, box, 2),
      this.blobFit(frame, box, 0),
      this.shrinkFit(frame, whole),
    ].filter(Boolean);
    const f = [0.85, 1, 1.15],
      around = f.flatMap((a) => f.map((c) => [a, c]));
    const tried = [];
    for (const k of cands) {
      this.learn(frame, k, k.w, k.h, 1, 1);
      const r = this.locate(
        frame,
        k,
        k.w,
        k.h,
        Math.max(k.w, k.h) * 0.15,
        around,
        false,
      );
      if (r) tried.push(r);
    }
    const top = Math.max(0, ...tried.map((r) => r.score));
    let fit = null;
    for (const r of tried)
      if (r.score >= 0.85 * top && (!fit || r.w * r.h > fit.w * fit.h)) fit = r;
    if (!fit || fit.score < TRACK.COLOR_OK) {
      this.status = "flat";
      this.box = null;
      return;
    } // 바닥과 색이 거의 같음
    this.learn(frame, fit, fit.w, fit.h, 1, 1); // 고른 네모로 마지막으로 배움
    const final = this.locate(frame, fit, fit.w, fit.h, 2, [[1, 1]], false);
    if (!final || final.score < TRACK.COLOR_OK) {
      this.status = "flat";
      this.box = null;
      return;
    }
    const c = { x: final.x, y: final.y };
    this.ref = final.score; // 이 헤드의 '처음 색 대비' — 놓침 판단 기준
    this.box = { x: c.x - fit.w / 2, y: c.y - fit.h / 2, w: fit.w, h: fit.h };
    this.size0 = { w: fit.w, h: fit.h };
    this.vel = { x: 0, y: 0 };
    this.cam = { x: 0, y: 0 };
    this.ticks = 0;
    this.trail = [{ x: c.x, y: c.y, t: now }];
    this.status = "tracking";
    this.resetStroke();
  }
  // 이번 프레임에 도구를 확인하지 못함 → 바로 '찾는 중'으로 표시하고 횟수 측정 멈춤
  fail(now, status = "searching") {
    if (this.status !== "searching" && this.status !== "dark")
      this.lostAt = now;
    this.status = status;
    this.trail = [];
  }
  // 대비가 가장 큰 크기로 줄이기를 두 번 (가로·세로 따로) — 덩어리를 못 찾을 때의 후보
  shrinkFit(frame, fit) {
    for (let pass = 0; pass < 2 && fit; pass++) {
      if (pass) this.learn(frame, fit, fit.w, fit.h, 1, 1);
      const sw = pass ? [0.85, 1, 1.1] : [1, 0.85, 0.7, 0.58],
        sh = pass ? [0.8, 1, 1.15] : [1, 0.8, 0.62, 0.48, 0.36];
      fit = this.locate(
        frame,
        fit,
        fit.w,
        fit.h,
        Math.max(fit.w, fit.h) * 0.2,
        sw.flatMap((a) => sh.map((c) => [a, c])),
        false,
      );
    }
    return fit;
  }
  // 지정한 네모 안에서 '헤드 색'(like ≥ 0.35) 점들이 이어진 덩어리 중 가장 뚜렷하고 가운데에 가까운 것의 테두리
  // G > 0이면 손잡이 연결부처럼 헤드를 가르는 작은 틈을 G px까지 이어 붙여서 봄 · 흩어진 점에 끌리지 않도록 가장자리 5%씩은 버림 · 없으면 null
  blobFit(frame, box, G) {
    const W = frame.w,
      x0 = Math.max(0, Math.floor(box.x)),
      y0 = Math.max(0, Math.floor(box.y));
    const x1 = Math.min(W, Math.ceil(box.x + box.w)),
      y1 = Math.min(frame.h, Math.ceil(box.y + box.h));
    const bw = x1 - x0,
      bh = y1 - y0;
    if (bw < 4 || bh < 4) return null;
    const L = new Float32Array(bw * bh),
      seen = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++)
      for (let x = 0; x < bw; x++)
        L[y * bw + x] = this.like[frame.Q[(y0 + y) * W + x0 + x]];
    const near = new Uint8Array(bw * bh); // near: 헤드 색 점에서 G px 안 (덩어리를 이을 때만 사용)
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        if (L[y * bw + x] < 0.35) continue;
        for (let v = Math.max(0, y - G); v <= Math.min(bh - 1, y + G); v++)
          near.fill(
            1,
            v * bw + Math.max(0, x - G),
            v * bw + Math.min(bw - 1, x + G) + 1,
          );
      }
    }
    const cx = bw / 2,
      cy = bh / 2,
      diag = Math.hypot(bw, bh),
      stack = [];
    let best = null;
    for (let i = 0; i < bw * bh; i++) {
      if (seen[i] || L[i] < 0.35) continue;
      const xs = [],
        ys = [];
      let sum = 0;
      seen[i] = 1;
      stack.push(i);
      while (stack.length) {
        const j = stack.pop(),
          x = j % bw,
          y = (j / bw) | 0;
        if (L[j] >= 0.35) {
          xs.push(x);
          ys.push(y);
          sum += L[j];
        } // 테두리·점수는 실제 헤드 색 점으로만
        for (const k of [
          x > 0 ? j - 1 : -1,
          x < bw - 1 ? j + 1 : -1,
          y > 0 ? j - bw : -1,
          y < bh - 1 ? j + bw : -1,
        ]) {
          if (k >= 0 && !seen[k] && near[k]) {
            seen[k] = 1;
            stack.push(k);
          }
        }
      }
      if (xs.length < 12) continue;
      const mx = xs.reduce((a, v) => a + v, 0) / xs.length,
        my = ys.reduce((a, v) => a + v, 0) / ys.length;
      const value = sum / (1 + (2 * Math.hypot(mx - cx, my - cy)) / diag);
      if (!best || value > best.value) best = { value, xs, ys };
    }
    if (!best) return null;
    const xs = best.xs.sort((a, b) => a - b),
      ys = best.ys.sort((a, b) => a - b),
      n = xs.length;
    const xa = xs[Math.floor(n * 0.05)],
      xb = xs[Math.ceil(n * 0.95) - 1],
      ya = ys[Math.floor(n * 0.05)],
      yb = ys[Math.ceil(n * 0.95) - 1];
    const w = Math.max(8, xb - xa + 1),
      h = Math.max(5, yb - ya + 1);
    return { x: x0 + (xa + xb + 1) / 2, y: y0 + (ya + yb + 1) / 2, w, h };
  }
  // 놓친 뒤: 헤드 색을 다시 찾기 — 놓친 시간이 길수록 조금 더 넓게 찾음 → 시간이 지나면 다시 지정 안내
  reacquire(frame, bg, now) {
    const gone = now - this.lostAt;
    if (gone > TRACK.REACQUIRE_MS) {
      this.status = "lost";
      this.resetStroke();
      return;
    }
    const b = this.box;
    b.x += bg.dx; // 찾는 동안에도 마지막 위치를 카메라 움직임에 맞춰 옮겨 둠
    b.y += bg.dy;
    const c0 = this.center();
    // 가려졌던 헤드는 보통 사라진 자리 근처에서 다시 나옴 → 헤드 크기의 4배까지만 (멀리 있는 비슷한 색 벽·물건으로 튀지 않도록)
    const R = Math.max(b.w, b.h) * Math.min(4, 1.5 + (3 * gone) / 1000);
    const hit = this.locate(
      frame,
      c0,
      b.w,
      b.h,
      R,
      this.sizes(b, [0.8, 1, 1.25]),
    );
    if (!hit || hit.score < TRACK.FIND * this.ref) return; // 처음 헤드만큼 뚜렷한 색 덩어리일 때만 같은 헤드로 인정
    this.box = {
      x: hit.x - hit.w / 2,
      y: hit.y - hit.h / 2,
      w: hit.w,
      h: hit.h,
    };
    this.vel = { x: 0, y: 0 };
    this.status = "tracking";
    this.trail = [{ x: hit.x, y: hit.y, t: now }];
    // 잠깐(흐림 등) 놓쳤다면 진행 중이던 왕복을 이어서, 오래 놓쳤다면 처음부터 셈
    if (gone > TRACK.KEEP_STROKE_MS) this.resetStroke();
    this.step({ x: hit.x - this.cam.x, y: hit.y - this.cam.y, t: now });
  }
  // 색 표 배우기: 네모 안(가운데일수록 크게) = 헤드 색, 네모에서 조금 떨어진 둘레 = 바닥 색
  // fgRate·bgRate = 기존 표에 새로 본 색을 섞는 비율(1이면 새로 만듦)
  learn(frame, c, bw, bh, fgRate, bgRate) {
    const fg = new Float32Array(COLOR_BINS),
      bgh = new Float32Array(COLOR_BINS),
      W = frame.w,
      Q = frame.Q;
    const x0 = Math.max(0, Math.floor(c.x - bw * 1.6)),
      x1 = Math.min(W - 1, Math.ceil(c.x + bw * 1.6));
    const y0 = Math.max(0, Math.floor(c.y - bh * 2.5)),
      y1 = Math.min(frame.h - 1, Math.ceil(c.y + bh * 2.5));
    let nf = 0,
      nb = 0;
    for (let y = y0; y <= y1; y++) {
      const dy = Math.abs(y - c.y) / (bh / 2);
      for (let x = x0; x <= x1; x++) {
        const dx = Math.abs(x - c.x) / (bw / 2),
          q = Q[y * W + x];
        if (dx < 1 && dy < 1) {
          const k = (1 - dx * dx) * (1 - dy * dy);
          fg[q] += k;
          nf += k;
        } else if (dx > 1.3 || dy > 1.3) {
          bgh[q]++;
          nb++;
        } // 경계 바로 옆(흐린 가장자리)은 어느 쪽에도 넣지 않음
      }
    }
    if (nf < 1 || nb < 1) return;
    smoothBins(fg, nf);
    smoothBins(bgh, nb);
    if (fgRate >= 1 || !this.fg) this.fg = fg;
    else
      for (let i = 0; i < COLOR_BINS; i++)
        this.fg[i] += (fg[i] - this.fg[i]) * fgRate;
    if (bgRate >= 1 || !this.bgh) this.bgh = bgh;
    else
      for (let i = 0; i < COLOR_BINS; i++)
        this.bgh[i] += (bgh[i] - this.bgh[i]) * bgRate;
    // 네모 안에서 둘레보다 '더 자주' 나오는 색만 헤드 색으로 침 (0.5 이하 = 바닥에도 흔한 색 → 0)
    // → 크게 감싸 네모 안 대부분이 바닥이어도 바닥은 0, 헤드만 남음
    for (let i = 0; i < COLOR_BINS; i++)
      this.like[i] = Math.max(
        0,
        (2 * this.fg[i]) / (this.fg[i] + this.bgh[i] + 0.002) - 1,
      );
  }
  // 지금 크기 b에서 가로·세로를 각각 factors배 한 크기 후보 — 처음 지정한 헤드 크기에서 너무 벗어나지 않게
  // (가로 0.5~1.8배, 세로 0.5~3배: 헤드가 가까이 와서 기울면 세로가 크게 늘어남)
  sizes(b, factors) {
    const out = [];
    for (const a of factors) {
      for (const c of factors) {
        const w = b.w * a,
          h = b.h * c,
          s0 = this.size0;
        if (
          w >= s0.w * 0.5 &&
          w <= s0.w * 1.8 &&
          h >= s0.h * 0.5 &&
          h <= s0.h * 3
        )
          out.push([a, c]);
      }
    }
    return out.length ? out : [[1, 1]];
  }
  // guess 주변(radius)에서 '안쪽 헤드 색 평균 − 둘레 헤드 색 평균'이 가장 큰 자리와 크기를 찾음
  // scales: [가로 배수, 세로 배수] 후보들 · 반환: 중심 x, y · 크기 w, h · score(색 대비 0~1)
  locate(frame, guess, bw, bh, radius, scales, preferNear = true) {
    const W = frame.w,
      H = frame.h,
      bigW = Math.max(...scales.map((s) => s[0])),
      bigH = Math.max(...scales.map((s) => s[1]));
    const mx = (w) => Math.max(2, 0.3 * w),
      my = (h) => Math.max(2, 0.6 * h); // 둘레 두께
    const ax = Math.max(
      0,
      Math.floor(guess.x - radius - (bw * bigW) / 2 - mx(bw * bigW) - 1),
    );
    const bx = Math.min(
      W,
      Math.ceil(guess.x + radius + (bw * bigW) / 2 + mx(bw * bigW) + 1),
    );
    const ay = Math.max(
      0,
      Math.floor(guess.y - radius - (bh * bigH) / 2 - my(bh * bigH) - 1),
    );
    const by = Math.min(
      H,
      Math.ceil(guess.y + radius + (bh * bigH) / 2 + my(bh * bigH) + 1),
    );
    if (bx - ax < 4 || by - ay < 4) return null;
    const S = likeIntegral(frame, this.like, ax, ay, bx, by);
    const score = (x, y, w, h, m, n) => {
      const ix0 = Math.round(x - w / 2),
        iy0 = Math.round(y - h / 2),
        ix1 = Math.round(x + w / 2),
        iy1 = Math.round(y + h / 2);
      const inn = S.sum(ix0, iy0, ix1, iy1);
      if (inn.a < 0.6 * w * h) return null; // 헤드가 대부분 화면 밖
      const out = S.sum(
        Math.round(ix0 - m),
        Math.round(iy0 - n),
        Math.round(ix1 + m),
        Math.round(iy1 + n),
      );
      const ring = out.a > inn.a ? (out.s - inn.s) / (out.a - inn.a) : 0;
      return inn.s / inn.a - ring;
    };
    let best = null;
    const search = (cx, cy, r, step) => {
      for (const [sw, sh] of scales) {
        const w = bw * sw,
          h = bh * sh,
          m = mx(w),
          n = my(h);
        for (let dy = -r; dy <= r; dy += step) {
          for (let dx = -r; dx <= r; dx += step) {
            const x = cx + dx,
              y = cy + dy;
            const sc = score(x, y, w, h, m, n);
            if (sc === null) continue;
            const ox = x - guess.x,
              oy = y - guess.y;
            // 비슷하면 예상 위치에 가까운 쪽 (멀리 있는 비슷한 색 물건으로 튀지 않도록)
            const total =
              sc -
              (preferNear
                ? (0.12 * (ox * ox + oy * oy)) / (radius * radius + 1)
                : 0);
            if (!best || total > best.total)
              best = { x, y, w, h, score: sc, total };
          }
        }
      }
    };
    const step = Math.max(
      1,
      Math.min(Math.round(radius / 20), Math.round(Math.min(bw, bh) / 3)),
    );
    search(guess.x, guess.y, Math.ceil(radius / step) * step, step);
    if (best && step > 1) search(best.x, best.y, step, 1); // 가장 좋은 자리 주변을 1px 단위로 다시
    return best;
  }
  // 헤드 영역 밖의 배경 점들로 카메라 자체의 움직임(손떨림·휴대폰 이동)을 잼
  background(prev, cur) {
    const b = this.box,
      pad = Math.max(b.w, b.h) * 0.4,
      moves = [];
    for (let j = 1; j <= 10; j++) {
      for (let i = 1; i <= 8; i++) {
        const x = (i / 9) * this.w,
          y = (j / 11) * this.h;
        if (
          x > b.x - pad &&
          x < b.x + b.w + pad &&
          y > b.y - pad &&
          y < b.y + b.h + pad
        )
          continue;
        const f = lkTrack(
          prev.levels,
          cur.levels,
          x,
          y,
          this.bgVel?.x || 0,
          this.bgVel?.y || 0,
        );
        if (!f) continue;
        const back = lkTrack(
          cur.levels,
          prev.levels,
          x + f.dx,
          y + f.dy,
          -f.dx,
          -f.dy,
        );
        if (back && Math.hypot(f.dx + back.dx, f.dy + back.dy) <= 1.5)
          moves.push(f);
      }
    }
    if (moves.length < 4) {
      this.bgVel = { x: 0, y: 0 };
      return { dx: 0, dy: 0, ok: false };
    }
    this.bgVel = {
      x: median(moves.map((m) => m.dx)),
      y: median(moves.map((m) => m.dy)),
    };
    return { dx: this.bgVel.x, dy: this.bgVel.y, ok: true };
  }
  // 위아래 왕복 판정: 위로 MIN_TRAVEL 이상 → 다시 아래로 MIN_TRAVEL 이상 = 1회
  step(p) {
    if (!this.pivot) {
      this.pivot = p;
      this.extreme = p;
      return;
    }
    const travel = TRACK.MIN_TRAVEL * this.h;
    if (this.dir === 0) {
      if (this.pivot.y - p.y >= travel) {
        this.dir = -1;
        this.extreme = p;
      } // 위로 출발
      else if (p.y - this.pivot.y >= travel) {
        this.dir = 1;
        this.extreme = p;
      } // 아래로 출발 (세지 않음)
      return;
    }
    if (this.dir === -1) {
      if (p.y < this.extreme.y) {
        this.extreme = p;
        return;
      } // 계속 올라가는 중
      if (p.y - this.extreme.y < travel) return; // 아직 충분히 내려오지 않음
      // 꼭대기에서 방향이 바뀌어 충분히 내려옴 → 올라간 구간과 내려온 구간이 모두 유효하면 1회
      if (
        this.leg(this.pivot, this.extreme) &&
        this.leg(this.extreme, p, true)
      ) {
        this.count++;
        this.lastCountAt = p.t;
      }
      this.pivot = this.extreme;
      this.extreme = p;
      this.dir = 1;
      return;
    }
    if (p.y > this.extreme.y) {
      this.extreme = p;
      return;
    } // 내려가는 중
    if (this.extreme.y - p.y < travel) return;
    this.pivot = this.extreme; // 바닥에서 다시 올라가기 시작
    this.extreme = p;
    this.dir = -1;
  }
  // 한 구간이 '세로 방향으로 충분히, 적당한 속도로' 움직였는지
  // partial: 꼭대기에서 막 내려오기 시작한 짧은 구간 → 내려온 거리만 확인 (방향은 올라간 구간 전체로 판단.
  //          내려오기 시작할 때 옆으로 먼저 꺾이는 경우가 많아서)
  leg(a, b, partial = false) {
    const dy = Math.abs(b.y - a.y),
      dx = Math.abs(b.x - a.x),
      ms = b.t - a.t;
    if (
      dy < TRACK.MIN_TRAVEL * this.h ||
      (!partial && dy < dx * TRACK.VERTICAL_RATIO)
    )
      return false;
    if (ms > TRACK.MAX_STROKE_MS) return false;
    return partial || ms >= TRACK.MIN_STROKE_MS;
  }
}

/* 색 칸: 밝기 8단계 × 푸른빛↔누런빛(R−B) 16단계 × 분홍빛↔초록빛(G−(R+B)/2) 16단계
   색깔(푸른빛·누런빛)이 다르면 색깔로, 색깔이 같은 회색끼리면 밝기 차이로 헤드와 바닥을 구분합니다. */
const COLOR_BINS = 8 * 16 * 16;
function colorBin(r, g, b, y) {
  const u = clamp(((r - b + 96) / 12) | 0, 0, 15);
  const v = clamp(((g - (r + b) / 2 + 72) / 9) | 0, 0, 15);
  return (Math.min(7, (y / 32) | 0) * 16 + u) * 16 + v;
}
// 색 표를 합 1로 맞추고 이웃 칸으로 살짝 번지게 함 (칸 경계에 걸친 색이 갑자기 사라지지 않도록)
function smoothBins(hist, total) {
  const t = new Float32Array(COLOR_BINS);
  for (let pass = 0; pass < 3; pass++) {
    const src = pass === 1 ? t : hist,
      dst = pass === 1 ? hist : t,
      stride = [16 * 16, 16, 1][pass],
      len = [8, 16, 16][pass];
    for (let i = 0; i < COLOR_BINS; i++) {
      const k = ((i / stride) | 0) % len;
      const a = k > 0 ? src[i - stride] : src[i],
        c = k < len - 1 ? src[i + stride] : src[i];
      dst[i] = (a + 2 * src[i] + c) / 4;
    }
  }
  for (let i = 0; i < COLOR_BINS; i++) hist[i] = t[i] / total;
}
// 영역 [ax, bx) × [ay, by)의 '헤드 색일 정도' 누적합 → 아무 네모 안의 합을 한 번에 구함
function likeIntegral(frame, like, ax, ay, bx, by) {
  const rw = bx - ax,
    rh = by - ay,
    W1 = rw + 1,
    I = new Float32Array(W1 * (rh + 1)),
    Q = frame.Q;
  for (let y = 0; y < rh; y++) {
    let row = 0;
    for (let x = 0, q = (ay + y) * frame.w + ax; x < rw; x++, q++) {
      row += like[Q[q]];
      I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row;
    }
  }
  return {
    sum(x0, y0, x1, y1) {
      x0 = clamp(x0 - ax, 0, rw);
      x1 = clamp(x1 - ax, 0, rw);
      y0 = clamp(y0 - ay, 0, rh);
      y1 = clamp(y1 - ay, 0, rh);
      const a = (x1 - x0) * (y1 - y0);
      return {
        s:
          a > 0
            ? I[y1 * W1 + x1] -
              I[y0 * W1 + x1] -
              I[y1 * W1 + x0] +
              I[y0 * W1 + x0]
            : 0,
        a,
      };
    },
  };
}

/* 분석용 프레임: 밝기 피라미드(+기울기) 3단계(카메라 움직임 측정용)와 점마다의 색 칸 번호
   색 칸은 화면 전체의 평균 R·G·B가 같아지도록 보정한 색으로 매김 → 휴대폰이 자동으로 노출·화이트밸런스를
   바꿔도 헤드 색이 같은 칸에 머묾 */
function buildFrame(rgba, w, h) {
  const n = w * h,
    Y = new Float32Array(n),
    Q = new Uint16Array(n);
  let sr = 0,
    sg = 0,
    sb = 0,
    cnt = 0;
  for (let i = 0; i < rgba.length; i += 16, cnt++) {
    sr += rgba[i];
    sg += rgba[i + 1];
    sb += rgba[i + 2];
  }
  // 채널마다 화면 평균이 128이 되도록 곱하는 값
  const kr = Math.min(4, (128 * cnt) / (sr + cnt)),
    kg = Math.min(4, (128 * cnt) / (sg + cnt)),
    kb = Math.min(4, (128 * cnt) / (sb + cnt));
  let sum = 0;
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    const y = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    Y[j] = y;
    const r = rgba[i] * kr,
      g = rgba[i + 1] * kg,
      bl = rgba[i + 2] * kb;
    Q[j] = colorBin(r, g, bl, 0.299 * r + 0.587 * g + 0.114 * bl);
    sum += y;
  }
  const levels = [withGradient(Y, w, h)];
  for (let l = 1; l < TRACK.LEVELS; l++) {
    const p = levels[l - 1],
      lw = p.w >> 1,
      lh = p.h >> 1,
      d = new Float32Array(lw * lh);
    for (let y = 0; y < lh; y++) {
      for (let x = 0; x < lw; x++) {
        const i = 2 * y * p.w + 2 * x;
        d[y * lw + x] =
          (p.d[i] + p.d[i + 1] + p.d[i + p.w] + p.d[i + p.w + 1]) / 4;
      }
    }
    levels.push(withGradient(d, lw, lh));
  }
  return { levels, Q, w, h, mean: sum / n };
}
function withGradient(d, w, h) {
  const gx = new Float32Array(w * h),
    gy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      gx[i] = (d[i + 1] - d[i - 1]) / 2;
      gy[i] = (d[i + w] - d[i - w]) / 2;
    }
  }
  return { d, gx, gy, w, h };
}
function bilinear(d, w, x, y) {
  const x0 = x | 0,
    y0 = y | 0,
    ax = x - x0,
    ay = y - y0,
    i = y0 * w + x0;
  return (
    d[i] * (1 - ax) * (1 - ay) +
    d[i + 1] * ax * (1 - ay) +
    d[i + w] * (1 - ax) * ay +
    d[i + w + 1] * ax * ay
  );
}
// 피라미드 Lucas-Kanade 광학 흐름: 점 (x, y)가 다음 프레임에서 얼마나 움직였는지. 무늬가 없거나 실패하면 null
const LK_I = new Float32Array(81),
  LK_X = new Float32Array(81),
  LK_Y = new Float32Array(81);
function lkTrack(P0, P1, x, y, guessX, guessY, minTexture = TRACK.BG_TEXTURE) {
  const R = TRACK.WIN,
    L = P0.length;
  let gx = guessX / 2 ** (L - 1),
    gy = guessY / 2 ** (L - 1);
  for (let l = L - 1; l >= 0; l--) {
    const A = P0[l],
      B = P1[l],
      s = 2 ** l,
      px = x / s,
      py = y / s;
    if (px < R + 1 || py < R + 1 || px > A.w - R - 2 || py > A.h - R - 2)
      return null;
    let sxx = 0,
      sxy = 0,
      syy = 0,
      k = 0;
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++, k++) {
        LK_I[k] = bilinear(A.d, A.w, px + dx, py + dy);
        const ix = (LK_X[k] = bilinear(A.gx, A.w, px + dx, py + dy));
        const iy = (LK_Y[k] = bilinear(A.gy, A.w, px + dx, py + dy));
        sxx += ix * ix;
        sxy += ix * iy;
        syy += iy * iy;
      }
    }
    const det = sxx * syy - sxy * sxy;
    const minEig =
      (sxx + syy - Math.sqrt((sxx - syy) ** 2 + 4 * sxy * sxy)) / 2 / k;
    if (minEig < minTexture || det <= 0) return null; // 무늬가 없어 움직임을 알 수 없는 점
    let vx = 0,
      vy = 0;
    for (let it = 0; it < 10; it++) {
      const qx = px + gx + vx,
        qy = py + gy + vy;
      if (qx < R + 1 || qy < R + 1 || qx > B.w - R - 2 || qy > B.h - R - 2)
        return null;
      let bx = 0,
        by = 0;
      k = 0;
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++, k++) {
          const diff = LK_I[k] - bilinear(B.d, B.w, qx + dx, qy + dy);
          bx += diff * LK_X[k];
          by += diff * LK_Y[k];
        }
      }
      const ex = (syy * bx - sxy * by) / det,
        ey = (sxx * by - sxy * bx) / det;
      vx += ex;
      vy += ey;
      if (ex * ex + ey * ey < 0.001) break;
    }
    if (l > 0) {
      gx = 2 * (gx + vx);
      gy = 2 * (gy + vy);
    } else {
      gx += vx;
      gy += vy;
    }
  }
  return { dx: gx, dy: gy };
}
const median = (list) => {
  const v = [...list].sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)];
};
/* 트래킹 끝 */

/* ── 9-2. 걸레 청소: 청소 영역 가이드 · 영역 일치율 ──────────
   1) 닦을 면 자동 선택 (라이브러리·AI 모델 없음)
      청소 전 사진을 150×200 칸으로 평균내어 줄이면 타일 줄눈·나뭇결 같은 잔무늬는 사라지고 면의 색만 남습니다.
      이것을 사람 눈에 가까운 Lab 색으로 바꾼 뒤, 사진 아래쪽 가운데(거치한 휴대폰이 바라보는 바닥·책상)의 색이 가장 고른
      자리에서 시작해 ① 그 면의 색 범위 안이고 ② 바로 옆 칸과 색이 급하게 달라지지 않는(경계를 넘지 않는) 칸까지 넓혀 갑니다.
      → 벽·문·서랍장·침대·책상 위 물건처럼 색이 다른 곳은 빠지고, 그림자처럼 밝기만 조금 다른 곳은 같은 면으로 봅니다.
      마지막으로 머리카락·배수구 같은 작은 구멍은 메우고, 경계를 따라 새어 나간 가는 줄은 잘라 냅니다.
   2) 자동 결과는 사용자가 탭(비슷한 면 한 번에)·붓으로 고칩니다.
   3) 청소 중: 밀대와 같은 색 추적기(CleaningTracker)가 '걸레를 확인한 프레임'에서만 걸레 자리를 닦은 칸으로 칠합니다.
      일치율 = 닦은 칸 수 ÷ 닦을 칸 수 × 100. 칸마다 한 번만 바뀌므로 같은 곳을 여러 번 닦아도 오르지 않습니다. */
const LAB_LIN = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const labF = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
// 사진(Blob) → 분석용 Lab 이미지 {w, h, L, A, B} (청소 전 사진 3:4 = WIPE.GRID 칸)
async function surfaceImage(blob) {
  const [w, h] = WIPE.GRID,
    k = 4,
    src = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = w * k;
  canvas.height = h * k;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  src.close?.();
  const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data,
    n = w * h,
    FW = canvas.width,
    FH = canvas.height;
  const L = new Float32Array(n),
    A = new Float32Array(n),
    B = new Float32Array(n),
    T = new Float32Array(n);
  // 질감: 촘촘한 사진에서 점마다 주변 3×3 평균과의 밝기 차이 → 칸마다 평균
  // (타일 바닥의 거친 결·나뭇결은 크고, 칠한 벽·매끈한 벽 타일·가구 면은 작음 → 색과 밝기가 같은 바닥과 벽도 가름)
  const Y = new Float32Array(FW * FH);
  for (let i = 0, j = 0; j < Y.length; i += 4, j++)
    Y[j] = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0,
        g = 0,
        b = 0,
        t = 0; // k×k 칸 평균 (줄눈·나뭇결을 고르게 섞음)
      for (let v = 0; v < k; v++) {
        const fy = y * k + v;
        for (let u = 0, i = (fy * FW + x * k) * 4; u < k; u++, i += 4) {
          r += LAB_LIN[px[i]];
          g += LAB_LIN[px[i + 1]];
          b += LAB_LIN[px[i + 2]];
          const fx = x * k + u,
            up = fy > 0 ? -FW : 0,
            dn = fy < FH - 1 ? FW : 0,
            lf = fx > 0 ? -1 : 0,
            rt = fx < FW - 1 ? 1 : 0,
            c = fy * FW + fx;
          const mean =
            (Y[c + up + lf] +
              Y[c + up] +
              Y[c + up + rt] +
              Y[c + lf] +
              Y[c] +
              Y[c + rt] +
              Y[c + dn + lf] +
              Y[c + dn] +
              Y[c + dn + rt]) /
            9;
          t += (100 * Math.abs(Y[c] - mean)) / (mean + 10); // 밝기에 대한 비율 → 그늘진 곳도 같은 결로 봄
        }
      }
      r /= k * k;
      g /= k * k;
      b /= k * k;
      T[y * w + x] = t / (k * k);
      const fx = labF((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
      const fy = labF(0.2126 * r + 0.7152 * g + 0.0722 * b);
      const fz = labF((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
      const j = y * w + x;
      L[j] = 116 * fy - 16;
      A[j] = 500 * (fx - fy);
      B[j] = 200 * (fy - fz);
    }
  }
  // 질감은 칸 하나로는 들쭉날쭉해서 5×5 정도로 고르게 펴고, 비율로 비교하도록 로그로
  const tex = blur3(blur3(T, w, h), w, h).map((v) => Math.log(v + 0.3));
  return {
    w,
    h,
    L: blur3(L, w, h),
    A: blur3(A, w, h),
    B: blur3(B, w, h),
    T: tex,
  };
}
// 3×3 평균 (가장자리는 가장자리 값을 이어 씀)
function blur3(src, w, h) {
  const tmp = new Float32Array(w * h),
    out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      tmp[i] =
        (src[x > 0 ? i - 1 : i] + src[i] + src[x < w - 1 ? i + 1 : i]) / 3;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      out[i] =
        (tmp[y > 0 ? i - w : i] + tmp[i] + tmp[y < h - 1 ? i + w : i]) / 3;
    }
  }
  return out;
}
// 시작 칸들 주변 9×9의 색(L·a·b)·질감 평균과 흩어짐 (within이 있으면 그 안의 칸만)
const SURFACE_SD = [
  [8, 12],
  [2.5, 7],
  [2.5, 7],
  [0.28, 0.4],
]; // 축마다 흩어짐의 최소·최대 (밝기 · 빨강-초록 · 노랑-파랑 · 질감(로그))
function surfaceStats(img, seeds, within = null) {
  const { w, h } = img,
    ch = [img.L, img.A, img.B, img.T],
    s = [0, 0, 0, 0],
    q = [0, 0, 0, 0];
  let n = 0;
  for (const i of seeds) {
    const sx = i % w,
      sy = (i / w) | 0;
    for (let y = Math.max(0, sy - 4); y <= Math.min(h - 1, sy + 4); y++) {
      for (let x = Math.max(0, sx - 4); x <= Math.min(w - 1, sx + 4); x++) {
        const j = y * w + x;
        if (within && !within[j]) continue;
        for (let c = 0; c < 4; c++) {
          s[c] += ch[c][j];
          q[c] += ch[c][j] ** 2;
        }
        n++;
      }
    }
  }
  if (!n) return null;
  const mean = s.map((v) => v / n);
  // 면이 아주 고르면 최소 폭을, 경계에 걸쳐 흩어짐이 크면 최대 폭을 씀
  // 밝기는 그늘진 바닥까지 받아들이고, 질감은 같은 면 안의 결 차이(약 2배)까지 받아들임
  const sd = q.map((v, c) =>
    clamp(Math.sqrt(Math.max(0, v / n - mean[c] ** 2)), ...SURFACE_SD[c]),
  );
  return { mean, sd };
}
// 그 면의 범위 안인지: 축마다 그 면의 흩어짐으로 나눈 거리의 제곱 합
// 어두운 곳은 사진이 결을 뭉개 버려서 질감은 밝기 25 이하에서는 보지 않고 45까지 점점 반영
function surfaceDist(img, st, j) {
  const dl = (img.L[j] - st.mean[0]) / st.sd[0],
    da = (img.A[j] - st.mean[1]) / st.sd[1];
  const db = (img.B[j] - st.mean[2]) / st.sd[2],
    dt = (img.T[j] - st.mean[3]) / st.sd[3];
  const wt = clamp((Math.min(img.L[j], st.mean[0]) - 25) / 20, 0, 1);
  return dl * dl + da * da + db * db + wt * dt * dt;
}
// 시작 칸들에서 같은 면을 넓혀 감 → 칸마다 1(같은 면)/0
function growSurface(img, seeds, within = null) {
  const { w, h, L, A, B } = img,
    n = w * h,
    out = new Uint8Array(n);
  const st = surfaceStats(img, seeds, within);
  if (!st) return out;
  const ok = (j) => (!within || within[j]) && surfaceDist(img, st, j) < 12; // 4개 축을 합쳐 표준편차 약 3.5배 안
  const queue = new Int32Array(n);
  let head = 0,
    tail = 0;
  for (const s of seeds)
    if (!out[s] && ok(s)) {
      out[s] = 1;
      queue[tail++] = s;
    }
  while (head < tail) {
    const p = queue[head++],
      x = p % w;
    for (const q of [
      x > 0 ? p - 1 : -1,
      x < w - 1 ? p + 1 : -1,
      p >= w ? p - w : -1,
      p + w < n ? p + w : -1,
    ]) {
      if (q < 0 || out[q] || !ok(q)) continue;
      const dl = 0.5 * (L[q] - L[p]),
        da = A[q] - A[p],
        db = B[q] - B[p];
      if (dl * dl + da * da + db * db > 81) continue; // 바로 옆 칸과 색이 급하게 달라짐 = 면의 경계
      out[q] = 1;
      queue[tail++] = q;
    }
  }
  return out;
}
// 자동 선택: 아래쪽 가운데 후보 중 색이 가장 고른 자리에서 시작, 같은 면 색인 다른 후보도 함께 (물건에 가려 끊긴 면)
function autoSurface(img) {
  const { w, h } = img;
  const cands = [
    [0.5, 0.86],
    [0.5, 0.72],
    [0.3, 0.82],
    [0.7, 0.82],
    [0.5, 0.6],
    [0.3, 0.66],
    [0.7, 0.66],
  ].map(([x, y]) => Math.round(y * (h - 1)) * w + Math.round(x * (w - 1)));
  const spread = (i) => {
    const s = surfaceStats(img, [i]);
    return s.sd[0] * 0.5 + s.sd[1] + s.sd[2] + s.sd[3] * 10;
  };
  const best = cands.reduce((a, b) => (spread(b) < spread(a) ? b : a));
  const st = surfaceStats(img, [best]);
  const seeds = cands.filter((i) => i === best || surfaceDist(img, st, i) < 4);
  const mask = growSurface(img, seeds);
  smoothMask(mask, w, h);
  dropSmall(mask, w, h, w * h * 0.03); // 떨어져 있는 작은 조각은 버림
  return maskCount(mask) >= w * h * WIPE.MIN_AREA
    ? mask
    : new Uint8Array(w * h);
}
// 정리: 틈 메우기(닫기) → 작은 구멍 메우기 → 벽 줄눈·경계를 따라 새어 나간 가는 줄(폭 4칸 이하) 자르기(열기)
function smoothMask(mask, w, h) {
  morph(mask, w, h, 1);
  morph(mask, w, h, 0);
  fillHoles(mask, w, h, w * h * 0.004);
  morph(mask, w, h, 0);
  morph(mask, w, h, 0);
  morph(mask, w, h, 1);
  morph(mask, w, h, 1);
}
// 3×3 넓히기(grow=1) / 좁히기(grow=0)
function morph(mask, w, h, grow) {
  const src = mask.slice();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let hit = grow ? 0 : 1;
      for (
        let v = Math.max(0, y - 1);
        v <= Math.min(h - 1, y + 1) && hit !== grow;
        v++
      ) {
        for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
          if (src[v * w + u] === grow) {
            hit = grow;
            break;
          }
        }
      }
      mask[y * w + x] = hit;
    }
  }
}
// 이어진 덩어리마다 fn(칸 목록, 사진 가장자리에 닿는지) — value 값인 칸들로
function eachBlob(mask, w, h, value, fn) {
  const seen = new Uint8Array(w * h),
    stack = [];
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || mask[i] !== value) continue;
    const cells = [];
    let edge = false;
    seen[i] = 1;
    stack.push(i);
    while (stack.length) {
      const p = stack.pop(),
        x = p % w,
        y = (p / w) | 0;
      cells.push(p);
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      for (const q of [
        x > 0 ? p - 1 : -1,
        x < w - 1 ? p + 1 : -1,
        y > 0 ? p - w : -1,
        y < h - 1 ? p + w : -1,
      ]) {
        if (q >= 0 && !seen[q] && mask[q] === value) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    fn(cells, edge);
  }
}
function fillHoles(mask, w, h, maxArea) {
  eachBlob(mask, w, h, 0, (cells, edge) => {
    if (!edge && cells.length <= maxArea) for (const p of cells) mask[p] = 1;
  });
}
function dropSmall(mask, w, h, minArea) {
  eachBlob(mask, w, h, 1, (cells) => {
    if (cells.length < minArea) for (const p of cells) mask[p] = 0;
  });
}
const maskCount = (mask) => mask.reduce((a, v) => a + (v ? 1 : 0), 0);
// 붓: a → b 선을 따라 반지름 r 원으로 칠하기(v=1)/지우기(v=0)
function brushLine(mask, w, h, a, b, r, v) {
  const n = Math.max(
    1,
    Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, r / 2)),
  );
  for (let k = 0; k <= n; k++) {
    const cx = a.x + ((b.x - a.x) * k) / n,
      cy = a.y + ((b.y - a.y) * k) / n;
    for (
      let y = Math.max(0, Math.floor(cy - r));
      y <= Math.min(h - 1, Math.ceil(cy + r));
      y++
    ) {
      for (
        let x = Math.max(0, Math.floor(cx - r));
        x <= Math.min(w - 1, Math.ceil(cx + r));
        x++
      ) {
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r)
          mask[y * w + x] = v;
      }
    }
  }
}

/* 가이드 그리기 — 칸 상태(0=밖, 1=닦을 곳, 2=닦은 곳)를 화면 크기의 매끄러운 반투명 면으로
   칸을 살짝 흐린 뒤 늘려서 경계(0.5)를 좁게 잘라 내면, 계단 모양 없이 면의 윤곽을 따라가는 부드러운 선이 됩니다.
   닦을 곳 = 반투명 빨강, 닦은 곳 = 반투명 초록, 영역 테두리 = 진한 빨강 선 */
function guideLayer(
  state,
  gw,
  gh,
  outW,
  outH,
  canvas = document.createElement("canvas"),
) {
  if (canvas.width !== outW || canvas.height !== outH) {
    canvas.width = outW;
    canvas.height = outH;
  }
  const ctx = canvas.getContext("2d");
  const field = (pick) => {
    const f = new Float32Array(gw * gh);
    let any = false;
    for (let i = 0; i < f.length; i++)
      if (pick(state[i])) {
        f[i] = 1;
        any = true;
      }
    return any ? blur3(f, gw, gh) : null;
  };
  const area = field((v) => v > 0),
    done = field((v) => v === 2);
  const image = ctx.createImageData(outW, outH),
    d = image.data;
  if (!area) {
    ctx.putImageData(image, 0, 0);
    return canvas;
  }
  const axis = (out, cells) => {
    const i0 = new Int32Array(out),
      f = new Float32Array(out);
    for (let o = 0; o < out; o++) {
      const g = clamp(((o + 0.5) * cells) / out - 0.5, 0, cells - 1.001);
      i0[o] = g | 0;
      f[o] = g - i0[o];
    }
    return [i0, f];
  };
  const [xi, xf] = axis(outW, gw),
    [yi, yf] = axis(outH, gh);
  const smooth = (a, b, t) => {
    const k = clamp((t - a) / (b - a), 0, 1);
    return k * k * (3 - 2 * k);
  };
  const lerp2 = (f, i, fx, fy) =>
    (f[i] * (1 - fx) + f[i + 1] * fx) * (1 - fy) +
    (f[i + gw] * (1 - fx) + f[i + gw + 1] * fx) * fy;
  for (let Y = 0, k = 0; Y < outH; Y++) {
    const row = yi[Y] * gw,
      fy = yf[Y];
    for (let X = 0; X < outW; X++, k += 4) {
      const i = row + xi[X],
        a = lerp2(area, i, xf[X], fy);
      if (a < 0.3) continue;
      const inside = smooth(0.42, 0.58, a),
        edge = Math.max(0, 1 - Math.abs(a - 0.5) / 0.12) * 0.9;
      const wd = done ? smooth(0.4, 0.6, lerp2(done, i, xf[X], fy)) : 0;
      const fillA = inside * (0.4 * (1 - wd) + 0.34 * wd);
      const outA = edge + fillA * (1 - edge);
      if (outA <= 0) continue;
      const mix = (red, green, line) =>
        (line * edge + (red * (1 - wd) + green * wd) * fillA * (1 - edge)) /
        outA;
      d[k] = mix(229, 77, 214);
      d[k + 1] = mix(72, 175, 48);
      d[k + 2] = mix(77, 103, 54);
      d[k + 3] = outA * 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
// 서버에 저장하는 닦은 영역 지도: "30x40:" + 칸마다 0(밖)·1(닦을 곳)·2(닦은 곳)
function decodeMap(text) {
  const m = /^(\d+)x(\d+):([012]+)$/.exec(text || "");
  if (!m || m[3].length !== m[1] * m[2]) return null;
  return {
    gw: Number(m[1]),
    gh: Number(m[2]),
    state: Uint8Array.from(m[3], Number),
  };
}
// 청소 전 사진은 카메라 영상의 가운데 3:4를 자른 것 → 그 부분의 위치(영상 비율 0~1)
function photoCrop(vw, vh) {
  if (vw / vh > 3 / 4) {
    const cw = (vh * 0.75) / vw;
    return { x0: (1 - cw) / 2, y0: 0, w: cw, h: 1 };
  }
  const ch = vw / 0.75 / vh;
  return { x0: 0, y0: (1 - ch) / 2, w: 1, h: ch };
}

/* 닦은 영역 기록 — 걸레 추적기의 결과를 받아 '걸레가 지나간 닦을 칸'만 한 번씩 칠합니다.
   · 걸레를 확인한 프레임(status = tracking)에서만 기록: 찾는 중·놓침·카메라 흔들림·어두움일 때는 멈춤
   · 걸레 자리 = 추적 네모에 꼭 맞는 둥근 네모를 FOOTPRINT만큼 줄인 것 (실제 걸레보다 넓게 치지 않도록)
     손이 걸레 위를 가려 네모가 작아져도 처음 감싼 걸레 크기의 MIN_SIZE배보다 작게 보지 않음 (걸레는 그대로 바닥에 있으므로)
   · 연속으로 확인한 두 자리 사이는 걸레가 지나간 길이므로 이어서 칠함 (빠르게 닦아도 빈틈 없음)
   · 휴대폰 움직임(배경의 광학 흐름)만큼 가이드를 옮겨 맞추고, 너무 많이 움직이면 기록을 멈춤
   · 걸레가 처음보다 훨씬 커지면(카메라 쪽으로 들어 올림) 기록하지 않음 */
class WipeCoverage {
  constructor(mask) {
    const [gw, gh] = WIPE.GRID;
    this.gw = gw;
    this.gh = gh;
    this.state =
      mask?.length === gw * gh
        ? Uint8Array.from(mask, (v) => (v ? 1 : 0))
        : new Uint8Array(gw * gh);
    this.total = maskCount(this.state); // 닦을 칸 수
    this.done = 0; // 닦은 칸 수 (칸마다 한 번만 셈)
    this.offset = { x: 0, y: 0 }; // 휴대폰 움직임 (분석 이미지 px)
    this.camRef = null;
    this.camPrev = { x: 0, y: 0 };
    this.last = null;
    this.trackedMs = 0;
    this.lastAt = 0;
    this.moved = false;
    this.version = 0;
    this.drawn = -1;
    this.drawnAt = 0;
    this.layer = document.createElement("canvas");
  }
  get pct() {
    return this.total ? Math.floor((1000 * this.done) / this.total) / 10 : 0;
  }
  update(tracker, now, vw, vh) {
    const dt = this.lastAt ? Math.min(250, now - this.lastAt) : 0;
    this.lastAt = now;
    if (tracker.cam) {
      // 추적기가 잰 카메라 움직임의 이번 프레임 변화량 (걸레를 다시 감싸면 추적기는 0부터 다시 잼)
      if (tracker.cam !== this.camRef) {
        this.camRef = tracker.cam;
        this.camPrev = { x: 0, y: 0 };
      }
      const dx = tracker.cam.x - this.camPrev.x,
        dy = tracker.cam.y - this.camPrev.y;
      this.camPrev = { x: tracker.cam.x, y: tracker.cam.y };
      if (Math.hypot(dx, dy) > WIPE.CAM_DEADBAND) {
        this.offset.x += dx;
        this.offset.y += dy;
      }
    }
    this.moved =
      Math.hypot(this.offset.x, this.offset.y) >
      WIPE.MAX_SHIFT * (tracker.w || 1);
    const b = tracker.box,
      s0 = tracker.size0;
    const ok =
      b &&
      tracker.status === "tracking" &&
      !this.moved &&
      this.total > 0 &&
      vw > 0 &&
      (!s0 || b.w * b.h <= WIPE.MAX_SIZE * s0.w * s0.h);
    if (!ok) {
      this.last = null;
      return;
    }
    this.trackedMs += dt;
    const c = photoCrop(vw, vh),
      kx = this.gw / (c.w * tracker.w),
      ky = this.gh / (c.h * tracker.h);
    const gx = (b.x + b.w / 2 - this.offset.x - c.x0 * tracker.w) * kx;
    const gy = (b.y + b.h / 2 - this.offset.y - c.y0 * tracker.h) * ky;
    const fw = s0 ? Math.max(b.w, WIPE.MIN_SIZE * s0.w) : b.w,
      fh = s0 ? Math.max(b.h, WIPE.MIN_SIZE * s0.h) : b.h;
    const rx = Math.max(0.5, (fw / 2) * kx * WIPE.FOOTPRINT),
      ry = Math.max(0.5, (fh / 2) * ky * WIPE.FOOTPRINT);
    const prev = this.last,
      dist = prev ? Math.hypot(gx - prev.x, gy - prev.y) : 0;
    if (prev && now - prev.t < 300 && dist < 4 * Math.max(rx, ry)) {
      const n = Math.max(
        1,
        Math.ceil(dist / Math.max(0.5, Math.min(rx, ry) * 0.5)),
      );
      for (let k = 1; k <= n; k++)
        this.stamp(
          prev.x + ((gx - prev.x) * k) / n,
          prev.y + ((gy - prev.y) * k) / n,
          rx,
          ry,
        );
    } else this.stamp(gx, gy, rx, ry);
    this.last = { x: gx, y: gy, t: now };
  }
  stamp(cx, cy, rx, ry) {
    let changed = false;
    for (
      let y = Math.max(0, Math.floor(cy - ry));
      y <= Math.min(this.gh - 1, Math.ceil(cy + ry));
      y++
    ) {
      const dy = (y + 0.5 - cy) / ry;
      if (Math.abs(dy) > 1) continue;
      const half = rx * Math.sqrt(Math.sqrt(1 - dy ** 4)); // 둥근 네모 |x|⁴ + |y|⁴ ≤ 1
      for (
        let x = Math.max(0, Math.ceil(cx - half - 0.5));
        x <= Math.min(this.gw - 1, Math.floor(cx + half - 0.5));
        x++
      ) {
        const i = y * this.gw + x;
        if (this.state[i] === 1) {
          this.state[i] = 2;
          this.done++;
          changed = true;
        }
      }
    }
    if (changed) this.version++;
  }
  // 카메라 화면 위에 가이드(닦을 곳 빨강 / 닦은 곳 초록)를 청소 전 사진과 같은 자리에 — 휴대폰 움직임만큼 옮겨서
  draw(ctx, map, video, tracker, now) {
    const vw = video.videoWidth,
      vh = video.videoHeight;
    if (!vw || !vh) return;
    const c = photoCrop(vw, vh),
      ox = this.offset.x / (tracker.w || 1),
      oy = this.offset.y / (tracker.h || 1);
    const a = map.toScreen(c.x0 + ox, c.y0 + oy),
      z = map.toScreen(c.x0 + c.w + ox, c.y0 + c.h + oy);
    const k = Math.min(1.5, window.devicePixelRatio || 1);
    const W = Math.max(1, Math.round((z.x - a.x) * k)),
      H = Math.max(1, Math.round((z.y - a.y) * k));
    const resized = this.layer.width !== W || this.layer.height !== H;
    // 다시 그리기는 바뀌었을 때만, 최대 0.25초에 한 번 (카메라 성능 보호)
    if (resized || (this.drawn !== this.version && now - this.drawnAt > 250)) {
      guideLayer(this.state, this.gw, this.gh, W, H, this.layer);
      this.drawn = this.version;
      this.drawnAt = now;
    }
    ctx.drawImage(this.layer, a.x, a.y, z.x - a.x, z.y - a.y);
  }
  encode() {
    const [mw, mh] = WIPE.MAP,
      bx = this.gw / mw,
      by = this.gh / mh;
    let text = `${mw}x${mh}:`;
    for (let my = 0; my < mh; my++) {
      for (let mx = 0; mx < mw; mx++) {
        let area = 0,
          done = 0;
        for (let y = my * by; y < (my + 1) * by; y++) {
          for (let x = mx * bx; x < (mx + 1) * bx; x++) {
            const v = this.state[y * this.gw + x];
            if (v) area++;
            if (v === 2) done++;
          }
        }
        text += area * 2 < bx * by ? "0" : done * 2 >= area ? "2" : "1";
      }
    }
    return text;
  }
}

const TRACK_TEXT = {
  needtarget: ["밀대 헤드를 드래그해 네모로 감싸 주세요", "rec"],
  flat: ["바닥과 색이 비슷해요 · 헤드만 꼭 맞게 감싸 주세요", "warn"],
  tracking: ["청소 도구를 따라가는 중", "good"],
  recognized: ["청소 동작 인식됨 · 계속 기록 중", "good"],
  shake: ["카메라가 흔들려요 · 잠시 멈춤", "warn"],
  searching: ["도구를 찾는 중 · 횟수 측정 멈춤", "warn"],
  lost: ["도구를 놓쳤어요 · 헤드를 다시 감싸 주세요", "warn"],
  dark: ["화면이 너무 어두워요", "warn"],
  nosignal: ["카메라 영상을 받을 수 없어요", "warn"],
  finishing: ["청소 후 사진 준비 중", "rec"],
};
// 걸레 청소 상태 문구 (추적기 상태는 같고, 걸레·영역 기준으로 안내)
const WIPE_TEXT = {
  ...TRACK_TEXT,
  needtarget: ["화면 속 걸레를 드래그해 네모로 감싸 주세요", "rec"],
  flat: ["바닥과 색이 비슷해요 · 걸레만 꼭 맞게 감싸 주세요", "warn"],
  tracking: ["걸레를 따라가는 중 · 닦은 곳 기록 중", "good"],
  covered: [`${WIPE.DONE_PCT}% 이상 닦았어요 · 끝내도 좋아요`, "good"],
  shake: ["카메라가 흔들려요 · 기록 잠시 멈춤", "warn"],
  moved: ["휴대폰이 움직였어요 · 처음 자리로 돌려 두세요", "warn"],
  searching: ["걸레를 찾는 중 · 기록 멈춤", "warn"],
  lost: ["걸레를 놓쳤어요 · 걸레를 다시 감싸 주세요", "warn"],
};
// 화면에 보이는 카메라(object-fit: cover)와 실제 영상 사이의 좌표 변환 — 매번 현재 크기로 계산
// (주소창이 숨거나 영상 해상도가 바뀌어도 지정 영역과 추적 표시가 어긋나지 않도록)
function coverMap(video, frame) {
  const fw = frame.clientWidth,
    fh = frame.clientHeight;
  const vw = video.videoWidth || 1,
    vh = video.videoHeight || 1;
  const s = Math.max(fw / vw, fh / vh);
  const dw = vw * s,
    dh = vh * s,
    ox = (fw - dw) / 2,
    oy = (fh - dh) / 2;
  return {
    toVideo: (sx, sy) => ({ nx: (sx - ox) / dw, ny: (sy - oy) / dh }),
    toScreen: (nx, ny) => ({ x: ox + nx * dw, y: oy + ny * dh }),
  };
}
// 카메라 화면에서 드래그로 헤드를 감싸거나(네모), 한 번 터치하면 그 자리에 기본 크기 네모로 지정
function bindToolSelect(
  video,
  frame,
  el,
  tracker,
  sel,
  doneHint = "청소 도구를 지정했어요. 위로 올렸다가 내리면 1회 · 언제든 다시 감싸서 바꿀 수 있어요.",
) {
  let start = null;
  const local = (e) => {
    const r = frame.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  frame.addEventListener("pointerdown", (e) => {
    if (app.run?.finishing) return;
    start = local(e);
    sel.box = null;
    try {
      frame.setPointerCapture(e.pointerId);
    } catch {
      /* 무시 */
    }
  });
  frame.addEventListener("pointermove", (e) => {
    if (!start) return;
    const p = local(e);
    sel.box = { x0: start.x, y0: start.y, x1: p.x, y1: p.y };
  });
  const finish = (e) => {
    if (!start) return;
    const p = local(e);
    let x0 = Math.min(start.x, p.x),
      y0 = Math.min(start.y, p.y),
      x1 = Math.max(start.x, p.x),
      y1 = Math.max(start.y, p.y);
    if (x1 - x0 < 18 || y1 - y0 < 12) {
      // 드래그가 아니라 터치: 기본 크기 네모
      const bw = frame.clientWidth * TRACK.TAP_BOX[0],
        bh = frame.clientWidth * TRACK.TAP_BOX[1];
      [x0, y0, x1, y1] = [
        p.x - bw / 2,
        p.y - bh / 2,
        p.x + bw / 2,
        p.y + bh / 2,
      ];
      const ring = document.createElement("span");
      ring.className = "tap-ring";
      ring.style.left = `${p.x}px`;
      ring.style.top = `${p.y}px`;
      frame.append(ring);
      setTimeout(() => ring.remove(), 520);
    }
    start = null;
    sel.box = null;
    const map = coverMap(video, frame),
      a = map.toVideo(x0, y0),
      b = map.toVideo(x1, y1);
    tracker.select({ x: a.nx, y: a.ny, w: b.nx - a.nx, h: b.ny - a.ny });
    $("#t-hint", el).textContent = doneHint;
  };
  frame.addEventListener("pointerup", finish);
  frame.addEventListener("pointercancel", () => {
    start = null;
    sel.box = null;
  });
}
// p5.js 오버레이: 추적 중인 헤드 영역(얇은 선)과 그 중심의 초록 점, 짧은 이동 경로만 그리고 시간·횟수·상태를 갱신
// wipe(WipeCoverage)가 있으면 걸레 청소: 같은 추적기로 걸레를 따라가며 청소 영역 가이드와 일치율을 표시 (횟수는 쓰지 않음)
function startTracker(video, frame, el, wipe = null) {
  if (!app.run || app.tracker) return;
  const work = document.createElement("canvas");
  const ctx = work.getContext("2d", { willReadFrequently: true });
  const tracker = new CleaningTracker();
  app.tracker = tracker;
  app.wipe = wipe;
  const sel = { box: null }; // 드래그 중인 선택 영역 (화면 좌표)
  if (wipe)
    bindToolSelect(
      video,
      frame,
      el,
      tracker,
      sel,
      "걸레를 지정했어요. 빨간 영역을 골고루 닦아 주세요 · 놓치면 다시 감싸면 돼요.",
    );
  else bindToolSelect(video, frame, el, tracker, sel);
  const ui = {
    time: $("#t-time", el),
    count: $("#t-count", el),
    cov: $("#t-cov", el),
    covWrap: $("#t-cov-wrap", el),
    pill: $("#track-pill", el),
    pillText: $("#track-pill span", el),
  };
  let lastAnalysis = 0,
    lastSec = -1,
    lastCount = 0,
    lastStatus = "",
    lastPct = -1;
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
        const vw = video.videoWidth,
          vh = video.videoHeight;
        if (video.readyState >= 2 && vw) {
          // 영상 전체를 비율 그대로 줄여 분석 (화면에 잘려 보이는 부분은 coverMap으로 맞춤)
          const k = TRACK.ANALYSIS_SIZE / Math.max(vw, vh);
          const w = Math.round(vw * k),
            h = Math.round(vh * k);
          if (work.width !== w || work.height !== h) {
            work.width = w;
            work.height = h;
          }
          ctx.drawImage(video, 0, 0, w, h);
          tracker.process(ctx.getImageData(0, 0, w, h).data, w, h, now);
          wipe?.update(tracker, now, vw, vh);
        } else tracker.status = "nosignal";
      }
      p.clear();
      const map = coverMap(video, frame);
      const toScreen = (x, y) => map.toScreen(x / tracker.w, y / tracker.h);
      if (wipe) wipe.draw(p.drawingContext, map, video, tracker, now); // 청소 영역 가이드는 걸레 표시 아래에
      if (sel.box) {
        // 드래그 중인 선택 네모
        const b = sel.box;
        p.noFill();
        p.stroke(255);
        p.strokeWeight(2);
        p.drawingContext.setLineDash([6, 5]);
        p.rect(
          Math.min(b.x0, b.x1),
          Math.min(b.y0, b.y1),
          Math.abs(b.x1 - b.x0),
          Math.abs(b.y1 - b.y0),
          6,
        );
        p.drawingContext.setLineDash([]);
      } else if (
        tracker.box &&
        (tracker.status === "tracking" || tracker.status === "shake")
      ) {
        // 실제로 추적 중인 헤드 영역과 중심점 (도구를 확인한 프레임에서만 초록색)
        const b = tracker.box,
          a = toScreen(b.x, b.y),
          z = toScreen(b.x + b.w, b.y + b.h),
          t = tracker.trail;
        p.noFill();
        p.stroke(116, 224, 148, 170);
        p.strokeWeight(1.5);
        p.rect(a.x, a.y, z.x - a.x, z.y - a.y, 8);
        p.strokeWeight(2);
        for (let i = 1; i < t.length; i++) {
          const u = toScreen(t[i - 1].x, t[i - 1].y),
            v = toScreen(t[i].x, t[i].y);
          p.stroke(116, 224, 148, 200 * (1 - (now - t[i].t) / TRACK.TRAIL_MS));
          p.line(u.x, u.y, v.x, v.y);
        }
        const c = toScreen(b.x + b.w / 2, b.y + b.h / 2);
        p.stroke(255);
        p.fill(77, 160, 103);
        p.circle(c.x, c.y, 14);
      } else if (tracker.box && tracker.status === "searching") {
        // 찾는 중: 마지막 위치에 회색 점선만 (초록색 표시 없음)
        const b = tracker.box,
          a = toScreen(b.x, b.y),
          z = toScreen(b.x + b.w, b.y + b.h);
        p.noFill();
        p.stroke(255, 255, 255, 150);
        p.strokeWeight(1.5);
        p.drawingContext.setLineDash([4, 4]);
        p.rect(a.x, a.y, z.x - a.x, z.y - a.y, 8);
        p.drawingContext.setLineDash([]);
      }
      // 숫자는 바뀔 때만 DOM 갱신 (카메라 성능 보호)
      const sec = Math.floor(((run.endMono ?? now) - run.startMono) / 1000);
      if (sec !== lastSec) {
        lastSec = sec;
        ui.time.textContent = fmtClock(sec);
      }
      if (wipe) {
        const pct = Math.floor(wipe.pct);
        if (pct !== lastPct) {
          lastPct = pct;
          ui.cov.textContent = String(pct);
          if (pct >= WIPE.DONE_PCT && !ui.covWrap.classList.contains("goal")) {
            ui.covWrap.classList.add("goal", "bump");
            toast(
              `지정한 영역의 ${WIPE.DONE_PCT}% 이상을 닦았어요! 청소를 끝내도 좋아요.`,
              3600,
            );
          }
        }
      } else if (tracker.count !== lastCount) {
        lastCount = tracker.count;
        ui.count.textContent = String(lastCount);
        ui.count.classList.remove("bump");
        void ui.count.offsetWidth;
        ui.count.classList.add("bump");
      }
      const status = run.finishing
        ? "finishing"
        : wipe
          ? wipe.moved && tracker.box
            ? "moved"
            : tracker.status === "tracking" && wipe.pct >= WIPE.DONE_PCT
              ? "covered"
              : tracker.status
          : tracker.status === "tracking" &&
              tracker.activeMs >= TRACK.RECOGNIZE_MS
            ? "recognized"
            : tracker.status;
      if (status !== lastStatus) {
        lastStatus = status;
        const texts = wipe ? WIPE_TEXT : TRACK_TEXT;
        const [text, tone] = texts[status] || texts.needtarget;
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
PAGES.record = ({ id, from = "home", reportFrom = "home" }) => {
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
  const mine = r.user === app.user;
  const ownToday = mine && r.date === today && s.isCleaner && s.canClean;
  const remaining = ZONES.filter((z) => !s.byZone[z.id]);
  const partner = PEOPLE[partnerOf(r.user)];
  const canDelete = mine && r.date === today && isOnline(); // 오늘 내가 남긴 기록만 삭제
  if (
    from === "clean" ||
    !["before-after", "goal-current"].includes(app.compareMode)
  )
    app.compareMode = "before-after";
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
  const backTo = () => {
    if (from === "calendar") go("calendar", {}, -1);
    else if (from === "report")
      go("report", { day: r.date, from: reportFrom }, -1);
    else go("home", {}, -1);
  };
  // 하단 버튼: [이 구역 기록 보내기] + [다음 구역 청소하기 / 마무리 / 돌아가기]
  const shareReason = r.syncError
    ? "서버에 저장된 뒤 보낼 수 있어요."
    : !isOnline()
      ? "공유 서버에 연결되지 않아 보낼 수 없어요."
      : "";
  const shareBtn = !mine
    ? ""
    : r.shared
      ? `<button class="btn sent" disabled>${ICON.check}${partner}님께 보냈어요</button>`
      : `<button class="btn tap" data-act="share" ${shareReason ? "disabled" : ""}>청소 기록을 ${partner}님께 보내기</button>`;
  const backLabel =
    from === "calendar"
      ? "캘린더로 돌아가기"
      : from === "report"
        ? "리포트로 돌아가기"
        : "돌아가기";
  const nextBtn =
    ownToday && remaining.length
      ? `<button class="btn soft tap" data-act="nextZone">다음 구역 청소하기</button>`
      : ownToday
        ? `<button class="btn soft tap" data-act="complete">오늘의 청소 마무리하기</button>`
        : `<button class="btn soft tap" data-act="back">${backLabel}</button>`;
  return {
    bar: bar({
      start: backBtn(),
      center: from === "clean" ? "청소 결과" : "",
      end: canDelete
        ? `<button class="icon-btn small tap" data-act="remove" aria-label="${zone.name} 청소 기록 삭제">${ICON.trash}</button>`
        : "",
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
        ${
          isWipe(r)
            ? `<div><dt>영역 일치율</dt><dd class="num">${pctText(r.coverage)}</dd></div>`
            : `<div><dt>청소 횟수</dt><dd class="num">${Number.isInteger(r.strokes) ? `${r.strokes}회` : "기록 없음"}</dd></div>`
        }
      </dl>
      ${isWipe(r) ? coverageBlock(r) : ""}
      <p class="delta rise" style="--i:5">${deltaMain}</p>
      ${deltaSub ? `<p class="fine rise" style="--i:5">${deltaSub}</p>` : ""}
      <p class="fine rise" style="--i:6;margin-top:14px">${clock(r.startedAt)} – ${clock(r.endedAt)} · ${esc(r.trackingStatus || "트래킹 정보 없음")}${Number.isFinite(r.activeSec) ? ` (${isWipe(r) ? "걸레 확인" : "반복 동작"} ${fmtDur(r.activeSec)})` : ""}<br>${
        isWipe(r)
          ? "영역 일치율은 카메라로 확인한 걸레의 이동 범위예요. 실제 먼지 제거율이 아니에요."
          : "청소 시간과 횟수는 청소 상태를 평가하는 기준이 아니에요."
      }</p>
      ${r.syncError ? `<div class="notice warn"><b>공유 서버에 저장되지 않았어요</b><br>${esc(r.syncError)}<br>이 기록은 지금 이 기기에만 있어요.<button class="link tap" data-act="retrySync" style="margin-top:6px">${ICON.refresh}서버에 다시 저장하기</button></div>` : ""}
      ${r.shared ? `<p class="fine" style="margin-top:6px">${mine ? `${clock(r.sharedAt)}에 ${partner}님께 보낸 기록이에요.` : `${clock(r.sharedAt)}에 공유받은 기록이에요.`}</p>` : ""}`,
    foot: `<div class="stack">${shareBtn}${nextBtn}</div>${mine && !r.shared && shareReason ? `<p class="foot-caption">${shareReason}</p>` : ""}`,
    back: backTo,
    mount: (el) => {
      bindCompare($(".compare", el));
      bindGoalInput(el, r.zoneId, () => swapCompare(el, r));
      paintCoverageMaps(el);
    },
    actions: {
      back: backTo,
      share: async (t) => {
        t.disabled = true; // 두 번 눌러도 한 번만 전송
        t.innerHTML = `<span class="spinner"></span>보내는 중…`;
        try {
          await shareRecord(r);
          toast(
            `공유 완료 · ${partner}님께 ${zone.name} 기록을 보냈어요.`,
            3200,
          );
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
// 걸레 기록: 청소 전 사진 위에 닦을 영역(빨강)과 닦은 곳(초록) 지도 + 일치율 · 완료 안내
function coverageBlock(r) {
  const pct = r.coverage,
    map = decodeMap(r.coverageGrid),
    before = photo(r, "before");
  const done = Number.isFinite(pct) && pct >= WIPE.DONE_PCT;
  const msg = !Number.isFinite(pct)
    ? "영역 일치율이 기록되지 않았어요."
    : done
      ? `청소 완료 기준(${WIPE.DONE_PCT}%)을 넘었어요. 지정한 영역을 골고루 닦았어요!`
      : `지정한 영역 중 ${Math.floor(pct)}%를 닦았어요. 완료 기준은 ${WIPE.DONE_PCT}%예요.`;
  return `<div class="cov rise" style="--i:5">
    ${map && before ? `<figure class="cov-map"><img src="${before}" alt="청소 전 사진" loading="lazy"><canvas data-map="${esc(r.coverageGrid)}" aria-hidden="true"></canvas></figure>` : ""}
    <div class="cov-text">
      <p class="stat-label">청소 영역 일치율</p>
      <p class="cov-num num ${done ? "goal" : ""}">${Number.isFinite(pct) ? Math.floor(pct) : "—"}<small>%</small></p>
      <p class="cov-msg">${msg}</p>
      ${map && before ? `<p class="cov-legend"><span><i class="todo"></i>닦을 영역</span><span><i class="done"></i>닦은 곳</span></p>` : ""}
    </div>
  </div>`;
}
function paintCoverageMaps(el) {
  $$(".cov-map canvas", el).forEach((canvas) => {
    const map = decodeMap(canvas.dataset.map),
      box = canvas.parentElement,
      k = Math.min(2, window.devicePixelRatio || 1);
    if (map && box.clientWidth)
      guideLayer(
        map.state,
        map.gw,
        map.gh,
        Math.round(box.clientWidth * k),
        Math.round(box.clientHeight * k),
        canvas,
      );
  });
}
// 여러 구역의 기록 요약: 밀대 횟수 / 걸레 영역 일치율
function effortSummary(recs) {
  const wipes = recs.filter(isWipe),
    mops = recs.filter((r) => !isWipe(r)),
    parts = [];
  if (mops.length || !wipes.length)
    parts.push(`청소 ${mops.reduce((a, r) => a + (r.strokes || 0), 0)}회`);
  const covs = wipes.map((r) => r.coverage).filter(Number.isFinite);
  if (covs.length)
    parts.push(
      `걸레 일치율 ${covs.length > 1 ? "평균 " : ""}${Math.floor(covs.reduce((a, v) => a + v, 0) / covs.length)}%`,
    );
  return parts.join(" · ");
}
function compareFor(r, mode) {
  const after = photo(r, "after");
  const [base, l, rt] =
    mode === "before-after"
      ? [photo(r, "before"), "청소 전", "청소 후"]
      : [goalFor(r.zoneId), "목표 상태", "현재 상태"];
  if (!base || !after)
    return `<div class="compare-empty"><b>비교할 사진이 없어요</b><span>${!after ? "청소 후 사진을 불러오지 못했어요." : "사진 한 장이 더 필요해요."}</span></div>`;
  return `<div class="compare" role="slider" tabindex="0" aria-label="${l}과 ${rt} 사진 비교" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50">
    <img class="base" src="${base}" alt="${l}" draggable="false"><img class="top" src="${after}" alt="${rt}" draggable="false">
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
    bindGoalInput(el, r.zoneId, () => swapCompare(el, r));
    requestAnimationFrame(() => holder.classList.remove("swap"));
  }, 160);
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
    down = { x: event.clientX, id: event.pointerId };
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
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      apply(pos + (event.key === "ArrowLeft" ? -5 : 5), true);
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
  return {
    bar: bar({ start: backBtn() }),
    html: `
      <div class="done-wrap">
        <svg class="done-mark" viewBox="0 0 96 96" aria-hidden="true"><circle class="bg" cx="48" cy="48" r="47"/><circle class="ring" cx="48" cy="48" r="46"/><path class="tick" d="M30 49.5l12 12 24-26"/></svg>
        <h1 class="display rise" style="--i:6">오늘의 청소를<br>모두 마쳤어요!</h1>
        <p class="lead rise" style="--i:7">${ZONES.length}개 구역 · 총 ${fmtDur(total)} · ${effortSummary(recs)}</p>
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
  if (!recs.length) {
    setTimeout(() => go("home", {}, -1));
    return null;
  }
  const cleaner = recs[0].user;
  const total = recs.reduce((a, r) => a + (r.durationSec || 0), 0);
  const start = recs.map((r) => r.startedAt).sort()[0];
  const end = recs
    .map((r) => r.endedAt)
    .sort()
    .pop();
  const back = () =>
    from === "calendar" ? go("calendar", {}, -1) : go("home", {}, -1);
  const missing = ZONES.filter((z) => !recs.some((r) => r.zoneId === z.id)).map(
    (z) => z.name,
  );
  return {
    bar: bar({ start: backBtn(), center: "청소 리포트" }),
    html: `
      <p class="eyebrow rise">${longDate(day)}</p>
      <h1 class="title rise" style="--i:1">${cleaner === app.user ? `${PEOPLE[partnerOf(cleaner)]}님께 보낸<br>청소 기록이에요` : `${PEOPLE[cleaner]}님이 ${day === todayKey() ? "오늘의 " : ""}청소 기록을<br>보냈어요!`}</h1>
      <div class="report-sum rise" style="--i:2">${avatar(cleaner, 44)}
        <div><p>${PEOPLE[cleaner]}님 · ${clock(start)} – ${clock(end)}</p><p class="caption">${recs.length}개 구역 · 총 ${fmtDur(total)} · ${effortSummary(recs)}</p></div></div>
      ${recs
        .map((r, i) => {
          const z = zoneById(r.zoneId);
          return `<button class="report-zone tap rise" style="--i:${i + 3}" data-act="record" data-id="${esc(r.id)}">
          <span class="rz-head"><b>${esc(z?.name || r.zoneName)}</b><span>${esc(r.tool)} · ${fmtDur(r.durationSec)} · ${isWipe(r) ? `일치율 ${pctText(r.coverage)}` : `${r.strokes ?? 0}회`}</span></span>
          <span class="rz-pics">
            <figure><img src="${photo(r, "before") || z?.photo}" alt="${esc(r.zoneName)} 청소 전" loading="lazy"><figcaption>청소 전</figcaption></figure>
            <figure><img src="${photo(r, "after") || z?.photo}" alt="${esc(r.zoneName)} 청소 후" loading="lazy"><figcaption>청소 후</figcaption></figure>
          </span></button>`;
        })
        .join("")}
      ${missing.length ? `<p class="rz-missing">아직 공유되지 않은 구역: ${missing.join(", ")}</p>` : ""}`,
    foot: `<button class="btn soft tap" data-act="calendar">청소 캘린더 보기</button>`,
    back,
    actions: {
      record: (t) =>
        go("record", { id: t.dataset.id, from: "report", reportFrom: from }),
    },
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
    const state =
      info.done === 0
        ? "planned"
        : info.done >= ZONES.length
          ? "complete"
          : "partial";
    marks = `<i class="mk ${state}" style="--c:${PERSON[who].color}"></i>${info.sharedCount ? `<i class="mk shared"></i>` : ""}`;
  }
  const cls = [
    key.slice(0, 7) !== ym && "out",
    key === today && "today",
    key === app.selDay && "sel",
    key < today && "past",
  ]
    .filter(Boolean)
    .join(" ");
  const label = `${longDate(key)}${info.owner ? `, ${PEOPLE[info.owner]}님 담당` : ""}${info.done ? `, ${info.done}개 구역 완료` : ""}${info.sharedCount ? `, ${info.sharedCount}개 구역 공유됨` : ""}`;
  return `<button class="day tap ${cls}" data-act="day" data-day="${key}" aria-pressed="${key === app.selDay}" aria-label="${label}" ${key === today ? 'aria-current="date"' : ""}>
    <span class="day-num num">${Number(key.slice(8))}</span><span class="day-marks">${marks}</span></button>`;
}
const gridHTML = (ym) =>
  `<span class="sel-ind"></span>${monthDays(ym)
    .map((k) => dayCell(k, ym))
    .join("")}`;
function dayDetail(key) {
  const info = dayInfo(key);
  const owner = info.owner;
  const today = todayKey();
  const head = `<div class="dd-head"><h2 class="dd-date">${longDate(key)}</h2>${owner ? `<span class="dd-owner" style="--c:${PERSON[owner].color}">${PEOPLE[owner]}님 담당</span>` : `<span class="dd-owner">청소 일정 없음</span>`}</div>`;
  if (info.records.length) {
    const recs = ZONES.map((z) => info.byZone[z.id]).filter(Boolean);
    const total = recs.reduce((a, r) => a + (r.durationSec || 0), 0);
    const start = recs.map((r) => r.startedAt).sort()[0];
    const end = recs
      .map((r) => r.endedAt)
      .sort()
      .pop();
    const shareText =
      info.sharedCount === info.done
        ? `<b>${info.done}개 구역 모두 공유</b>`
        : info.sharedCount
          ? `<b>${info.sharedCount}개 구역 공유</b>`
          : "아직 공유 전";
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
    if (key > today)
      [title, sub] = [
        `${PEOPLE[owner]}님의 청소 예정일이에요`,
        "이날 청소하면 구역별 기록이 여기에 쌓여요.",
      ];
    else if (owner !== app.user)
      [title, sub] = [
        "아직 공유된 청소 기록이 없어요.",
        `${PEOPLE[owner]}님이 기록을 보내면 확인할 수 있어요.`,
      ];
    else if (key === today)
      [title, sub] = [
        "아직 오늘의 청소 기록이 없어요",
        "구역을 청소하면 기록이 여기에 쌓여요.",
      ];
    else
      [title, sub] = [
        "이날은 남은 청소 기록이 없어요",
        "청소를 하지 않은 날일 수 있어요.",
      ];
  }
  return `${head}<div class="empty">${art}<div><p class="empty-title">${title}</p><p class="caption">${sub}</p></div></div>`;
}
// 오늘 담당자: 아직 보내지 않은 구역이 있으면 한 번에 보내기 (네 구역을 모두 끝내지 않아도 됨)
function calendarFoot() {
  const s = todayState();
  const partner = PEOPLE[s.partner];
  const home = `<button class="btn soft tap" data-act="home">오늘의 화면으로</button>`;
  if (!s.isCleaner || !s.done) return home;
  if (s.allShared)
    return `<p class="foot-note sent">${ICON.check}${partner}님께 오늘의 기록을 보냈어요</p>${home}`;
  const reason = !isOnline()
    ? "공유 서버에 연결되지 않아 보낼 수 없어요."
    : s.unshared.some((r) => r.syncError)
      ? "서버에 저장되지 않은 기록이 있어요. 해당 구역 결과 화면에서 다시 저장해 주세요."
      : "";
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
          toast(
            `공유 완료 · ${PEOPLE[s.partner]}님께 오늘의 청소 기록을 보냈어요.`,
            4200,
          );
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
  if (!cell) {
    ind.style.opacity = "0";
    return;
  }
  const num = $(".day-num", cell);
  if (!animate) ind.style.transition = "none";
  ind.style.transform = `translate(${cell.offsetLeft + (cell.offsetWidth - num.offsetWidth) / 2}px, ${cell.offsetTop + num.offsetTop}px)`;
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
  setTimeout(() => {
    title.textContent = monthTitle(app.calMonth);
    title.style.opacity = "1";
  }, 140);
  placeIndicator(el, false);
  showDetail(el);
  setTimeout(() => {
    old.remove();
    grid.classList.remove(`in-${side}`);
    monthBusy = false;
  }, 310);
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
    const sharedBefore = todayState().anyShared;
    if (await checkCloudChanges()) {
      const s = todayState();
      if (app.page === "home" && !s.isCleaner && s.anyShared && !sharedBefore)
        toast(`${PEOPLE[s.owner]}님이 보낸 새 청소 기록을 받았어요.`);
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
  if (app.back) {
    app.back();
    history.pushState({ app: 1 }, "");
  } else history.back();
});
// 화면을 벗어나면 카메라를 끕니다 (진행 중인 청소는 저장하지 않고 정리). 돌아오면 새 기록 확인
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

init();
