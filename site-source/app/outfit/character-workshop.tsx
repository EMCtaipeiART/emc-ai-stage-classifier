"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Armchair, ArrowRight, Box, Check, DoorOpen, LoaderCircle, PanelsTopLeft, Sparkles, Upload, X } from "lucide-react";
import { normalizePhoto } from "@/lib/normalize-photo";
import SeatPicker from "./seat-picker";
import QuickView from "./quick/quick-view";
import {
  ANGLES, SHEET_CELL, SHEET_FOOT, SHEET_HEIGHT, assembleFrames, avatarOf, bakeAtlas, clean, cutout, diagnose, loadImg, measure, noAdjust, placeCell, splitViews, splitGrid, toBlob,
  type Adjust, type Canvas, type Measure,
} from "@/lib/character-image";

// 角色工坊（取代舊的「頭像＋身體拼接」精靈）：
// 01 上傳照片＋提示詞 → AI 三視圖 → 02 自動對位、使用者確認 → AI 補其餘 8 個角度 → 03 轉盤檢查（壞的可單獨重算）→ 04 發佈給 3D 辦公室。
const AI_ANGLES = [30, 60, 120, 150, 210, 240, 300, 330];
const STEPS = ["上傳照片", "三視圖對位", "補其餘角度", "檢查並上線"];
type JobInfo = { id: string; publishedAs?: string; target?: string; status: string; startRuns: number; angles: Record<string, number> };
type TaskInfo = { kind: "grid" | "walk"; status: "queued" | "running" | "done" | "failed" | "expired"; createdAt: number; claimedAt?: number; updatedAt: number; step?: string; pct?: number; note?: string; error?: string };
type TaskState = { grid: TaskInfo | null; walk: TaskInfo | null; online: boolean; estimate: { grid: number; walk: number }; now: number; at: number };
const API_GRID_SEC = 120;   // 雲端 API 算 8 角度約 1～3 分鐘
const fmtMin = (sec: number) => sec < 90 ? "不到 1～2 分鐘" : `約 ${Math.max(1, Math.round(sec / 60))} 分鐘`;
// 等待時輪流顯示的趣味說明（不透露用哪裡算；依進度百分比或經過時間挑一句）
const GRID_LINES = ["正在畫你角色的側臉與斜 45 度…", "幫角色畫上帥氣的背影…", "一筆一筆畫出手啊、腳啊…", "檢查帽子與衣服在每個角度有沒有跑位…", "調整髮絲飄的方向…", "把鞋子的每個角度都畫整齊…", "快好了，最後修一下輪廓線…"];
const WALK_LINES = ["教角色左腳右腳輪流往前走…", "讓手臂跟著步伐自然擺動…", "練習跑步的姿勢，衝衝衝…", "確認每個角度走起來都不會歪…", "最後潤飾一下步伐，快完成了…"];
const pickLine = (lines: string[], pct: number) => lines[Math.min(lines.length - 1, Math.floor(Math.max(0, Math.min(99, pct)) / (100 / lines.length)))];

/** 製作進度軸：三視圖確認 → 8 個角度 → 檢查並上線 → 走路與跑步影格 → 完成；顯示現在在哪一步、剩下大約多久。 */
function Timeline({ stage, ts, busy, elapsed, viaApi, notice, auto }: { stage: string; ts: TaskState | null; busy: string; elapsed: number; viaApi: boolean; notice: string; auto: boolean }) {
  const nowSrv = ts ? ts.now + (Date.now() - ts.at) : Date.now();
  const grid = ts?.grid, walk = ts?.walk, est = ts?.estimate || { grid: 300, walk: 540 };
  const localGrid = !viaApi && grid && ["queued", "running", "done"].includes(grid.status);
  const gridRemain = stage !== "angles" ? 0 : localGrid
    ? (grid!.status === "queued" ? est.grid + 30 : Math.max(20, est.grid - (nowSrv - (grid!.claimedAt || grid!.createdAt)) / 1000))
    : Math.max(15, API_GRID_SEC - elapsed);
  const walkEst = est.walk;
  const walkRemain = walk && walk.status === "running" ? Math.max(30, walkEst - (nowSrv - (walk.claimedAt || walk.createdAt)) / 1000) : walkEst;
  const gridPct = stage !== "angles" ? 100 : localGrid ? (grid!.pct ?? 0) : Math.min(95, Math.round(elapsed / API_GRID_SEC * 100));
  const walkDone = walk?.status === "done";
  type St = "done" | "active" | "wait" | "fail";
  const steps: Array<{ label: string; state: St; detail: string; pct?: number }> = [
    { label: "三視圖確認", state: "done", detail: "已完成" },
    { label: "8 個角度", state: stage === "angles" ? (grid?.status === "failed" && !busy ? "fail" : "active") : "done",
      detail: stage === "angles"
        ? `${grid?.status === "queued" && localGrid ? "準備中，馬上開始…" : pickLine(GRID_LINES, gridPct)}（剩${fmtMin(gridRemain)}）`
        : "已完成", pct: gridPct },
    { label: auto ? "自動上線" : "檢查並上線", state: stage === "angles" ? "wait" : stage === "review" ? "active" : "done", detail: stage === "review" ? (auto ? "自動檢查並上線中…" : "請轉一圈檢查，沒問題按「確認上線」") : stage === "done" ? "已上線" : (auto ? "完成後自動上線，不需要你確認" : "等你確認") },
    { label: "走路與跑步影格", state: stage === "done" ? (walkDone ? "done" : walk?.status === "failed" ? "fail" : "active") : "wait",
      detail: stage !== "done" ? `上線後接著幫角色練走路與跑步（${fmtMin(walkEst)}）`
        : walkDone ? "已完成，重新整理 3D 辦公室就會看到"
        : walk?.status === "running" ? `${pickLine(WALK_LINES, walk.pct ?? 0)}（剩${fmtMin(walkRemain)}）`
        : walk?.status === "failed" ? "這次沒有做成功，系統會再排隊重試"
        : walk ? "排隊中，輪到就會開始；可以先離開，完成後角色會自動換上" : "尚未排入",
      pct: walk?.status === "running" ? (walk.pct ?? 0) : walkDone ? 100 : 0 },
    { label: "完成", state: stage === "done" && walkDone ? "done" : "wait", detail: stage === "done" && walkDone ? "全部完成" : "" },
  ];
  const total = stage === "angles" ? gridRemain + walkEst : stage === "review" ? walkEst : stage === "done" && !walkDone ? walkRemain : 0;
  const color = { done: "var(--green)", active: "var(--amber)", wait: "var(--faint)", fail: "var(--danger)" } as const;
  return <div className="preview" style={{ marginTop: 14 }}>
    <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 6, alignItems: "baseline" }}>
      <b>製作進度</b>
      <span className="persona-hint" style={{ margin: 0 }}>{total > 0 ? `全部完成預估還要${fmtMin(total)}` : ""}</span>
    </div>
    {notice && <p className="persona-hint" style={{ color: "var(--danger)", margin: "6px 0 0" }}>{notice}</p>}
    <ol style={{ listStyle: "none", margin: "12px 0 0", padding: 0 }}>{steps.map((st, i) => <li key={st.label} style={{ display: "grid", gridTemplateColumns: "26px 1fr", gap: 10, paddingBottom: i === steps.length - 1 ? 0 : 14, position: "relative" }}>
      {i < steps.length - 1 && <span style={{ position: "absolute", left: 12, top: 26, bottom: 0, width: 2, background: st.state === "done" ? color.done : "var(--line)" }} />}
      <span style={{ width: 26, height: 26, borderRadius: 13, background: color[st.state], color: "#fff", display: "grid", placeItems: "center", fontSize: 13, fontWeight: 700 }}>{st.state === "done" ? <Check size={15} /> : st.state === "active" ? <LoaderCircle size={15} className="spin" /> : st.state === "fail" ? "!" : i + 1}</span>
      <div><div style={{ fontWeight: 700, color: st.state === "wait" ? "var(--muted)" : undefined }}>{st.label}</div>
        {st.detail && <div className="persona-hint" style={{ margin: "2px 0 0" }}>{st.detail}</div>}
        {st.state === "active" && typeof st.pct === "number" && <div style={{ height: 6, borderRadius: 99, background: "var(--soft)", overflow: "hidden", marginTop: 6, maxWidth: 360 }}><div style={{ height: "100%", width: `${st.pct}%`, background: "linear-gradient(90deg,#43d86c,#1aa844)", transition: "width .6s" }} /></div>}
      </div>
    </li>)}</ol>
  </div>;
}

type Props = { token: string; departmentLabel: string; canAll?: boolean; openId?: string; onPublished?: () => void; onNew?: () => void; onSeat: () => void; simple?: boolean };   // simple＝小遊戲視窗裡的簡單版畫面（quick/quick-view.tsx），流程與資料完全相同
// 管理者發佈時要指定「這套是給誰的」：名單由後端（後台資料庫「帳號設定」）提供

async function postJson<T>(url: string, token: string, body: BodyInit, json = false): Promise<T> {
  const send = () => fetch(url, { method: "POST", headers: { "x-emc-editor-token": token, ...(json ? { "Content-Type": "application/json" } : {}) }, body });
  let response = await send();
  if (response.status === 401) { await new Promise((r) => setTimeout(r, 1200)); response = await send(); }   // 驗證登入的後端偶爾瞬斷（部署、冷啟動）：等一下再試一次
  const raw = (await response.text()).trim();
  let payload: T & { error?: string };
  try { payload = JSON.parse(raw); } catch { throw new Error(response.status === 413 ? "附件太大，請壓縮後再試。" : `伺服器回應異常（${response.status}）`); }
  if (!response.ok || payload.error) throw new Error(response.status === 401 ? (payload.error || "登入已失效，請回設計需求系統重新整理後再操作。") : payload.error || "操作失敗，請稍後再試。");
  return payload;
}

export default function CharacterWorkshop({ token, departmentLabel, canAll = false, openId = "", onPublished, onNew, onSeat, simple = false }: Props) {
  const auth = useMemo(() => ({ "x-emc-editor-token": token }), [token]);
  const [job, setJob] = useState<JobInfo | null>(null);
  const [stage, setStage] = useState<"loading" | "upload" | "align" | "angles" | "review" | "done">("loading");
  const [file, setFile] = useState<File | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const [views, setViews] = useState<Canvas[]>([]);                 // 去背後的三張原圖
  const [adj, setAdj] = useState<Adjust[]>([noAdjust(), noAdjust(), noAdjust()]);
  const [sheetCells, setSheetCells] = useState<Canvas[]>([]);       // 規格化後三格（640）
  const [ai, setAi] = useState<Record<number, Canvas>>({});
  const [failed, setFailed] = useState<number[]>([]);
  const [turn, setTurn] = useState(0);
  const [myName, setMyName] = useState("");
  const [quality, setQuality] = useState<"medium" | "high">("medium");
  const [target, setTarget] = useState("");
  const [targets, setTargets] = useState<string[]>([]);
  const [ts, setTs] = useState<TaskState | null>(null);          // 本機算圖（家裡電腦）的任務狀態，給進度軸用
  const [viaApi, setViaApi] = useState(false);                     // 這次 8 角度是否走雲端 API（電腦沒開或沒回應）
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const preview = useMemo(() => file ? URL.createObjectURL(file) : "", [file]);
  const stepIndex = stage === "upload" || stage === "loading" ? 0 : stage === "align" ? 1 : stage === "angles" ? 2 : 3;

  useEffect(() => {   // 製作中離開頁面會中斷這一輪，先提醒
    if (!busy) return; const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  useEffect(() => { if (!busy) return; setElapsed(0); const t = window.setInterval(() => setElapsed((n) => n + 1), 1000); return () => window.clearInterval(t); }, [busy]);

  async function fetchTask(id: string): Promise<TaskState | null> {
    try {
      const r = await fetch(`/api/character/${id}/task`, { headers: auth, cache: "no-store" });
      if (!r.ok) return null;
      const d = await r.json() as Omit<TaskState, "at">; const next = { ...d, at: Date.now() }; setTs(next); return next;
    } catch { return null; }
  }
  // 上線後（或回到頁面時）持續更新走路影格進度，直到完成
  useEffect(() => {
    if (!job || (stage !== "done" && stage !== "review")) return;
    let alive = true, timer = 0;
    const tick = async () => { const t = await fetchTask(job.id); if (!alive) return; if (stage === "done" && t?.walk?.status === "done") return; timer = window.setTimeout(tick, stage === "done" ? 6000 : 20000); };
    timer = window.setTimeout(tick, 0);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [job?.id, stage]);

  // 重新整理回來時，如果家裡電腦還在做 8 角度，接回去等（POST 發現已有進行中的任務會直接回 local，不會重複下單）
  useEffect(() => {
    if (stage !== "angles" || busy || !job) return;
    let alive = true;
    void fetchTask(job.id).then((t) => { if (alive && t?.grid && ["queued", "running", "done"].includes(t.grid.status)) void fillGrid(job.id, true); });
    return () => { alive = false; };
  }, [stage, job?.id]);

  async function fetchCanvas(id: string, name: string, bust = false): Promise<Canvas | null> {
    const response = await fetch(`/api/character/${id}/asset/${name}.png${bust ? `?t=${Date.now()}` : ""}`, { headers: auth, cache: "no-store" });
    if (!response.ok) return null;
    return cutout(await loadImg(await response.blob()));
  }

  // 進來時讀回自己的製作單，從上次停下的地方繼續
  useEffect(() => {
    if (!token) return;   // token 要等網址參數讀進來才有；沒有 token 就先不打 API（否則會多出一則「沒有登入資訊」的紅字）
    setError("");
    if (!openId || openId === "new") {   // 進來預設就是「新增一套角色」：不再載入上一次的製作單（圖多、讀很久）；舊的從下方管理表開啟
      setStage("upload");
      void fetch("/api/character/seat", { headers: auth, cache: "no-store" }).then((r) => r.json() as Promise<{ me?: string; targets?: string[] }>).then((p) => { setMyName(p.me || ""); setTargets(p.targets || []); }).catch(() => undefined);
      // 一般同仁上次還沒做完（三視圖未確認、角度還在算、或已上線但走路影格還在做）：直接回到那一套的進度，不用再往下找
      if (!openId && !canAll) void (async () => {
        try {
          const r = await fetch("/api/character", { headers: auth, cache: "no-store" });
          const p = await r.json() as { job?: (JobInfo & { updatedAt?: string }) | null };
          const j = p.job; if (!j) return;
          const age = Date.now() - new Date(String(j.updatedAt || "").replace(" ", "T") + (String(j.updatedAt || "").includes("Z") ? "" : "Z")).getTime();
          if (!(age < 7 * 86400_000)) return;
          let unfinished = j.status === "views3" || j.status === "angles";
          if (!unfinished && j.status === "published") { const t = await fetchTask(j.id); unfinished = Boolean(t?.walk && (t.walk.status === "queued" || t.walk.status === "running")); }
          if (unfinished) await loadJob(j.id);
        } catch { /* 讀不到就維持新增畫面 */ }
      })();
      return;
    }
    void loadJob(openId);
  }, [token]);
  async function loadJob(openId: string) {
    {
      try {
        const r = await fetch("/api/character" + (openId ? `?id=${encodeURIComponent(openId)}` : ""), { headers: auth, cache: "no-store" });
        const p = await r.json() as { job?: JobInfo | null; error?: string; name?: string; targets?: string[] };
        setMyName(p.name || ""); setTargets(p.targets || []);
        if (p.job && (p.job as JobInfo).target) setTarget((p.job as JobInfo).target || "");   // 管理者代做的製作單：預先選好要發佈給誰
        if (p.error) throw new Error(p.error);
        if (!p.job) { setStage("upload"); return; }
        setJob(p.job);
        if (p.job.status === "views3") { const v = await fetchCanvas(p.job.id, "views3"); if (v) { setViews(splitViews(v).map((c) => clean(c))); setStage("align"); } else setStage("upload"); }
        else if (p.job.status === "angles" || p.job.status === "published") {
          const sheet = await fetchCanvas(p.job.id, "sheet");
          if (!sheet) { setStage("upload"); return; }
          setSheetCells([0, 1, 2].map((i) => { const c = mkCell(); c.getContext("2d")!.drawImage(sheet, i * SHEET_CELL, 0, SHEET_CELL, SHEET_CELL, 0, 0, SHEET_CELL, SHEET_CELL); return c; }));
          const got: Record<number, Canvas> = {};
          // 先讀 8 角度合圖，再用單獨補算過的角度蓋上去
          const grid = await fetchCanvas(p.job.id, "grid");
          if (grid) { const cs = splitGrid(grid).map((c) => clean(c)); if (cs.length === 8 && cs.every((c) => measure(c))) AI_ANGLES.forEach((d, i) => { got[d] = cs[i]; }); }
          // 不看次數紀錄，直接逐一讀圖：圖在伺服器上就算數（避免紀錄漏掉而重複計費）
          await Promise.all(AI_ANGLES.map(async (deg) => { const c = await fetchCanvas(p.job!.id, `a${String(deg).padStart(3, "0")}`); if (c) got[deg] = clean(c); }));
          setAi(got);
          setStage(p.job.status === "published" ? "done" : Object.keys(got).length === AI_ANGLES.length ? "review" : "angles");
        } else setStage("upload");
      } catch (cause) { setError(cause instanceof Error ? cause.message : "讀取失敗"); setStage("upload"); }
    }
  }

  const mkCell = () => { const c = document.createElement("canvas"); c.width = c.height = SHEET_CELL; return c; };
  const measures: Array<Measure | null> = useMemo(() => views.map((v) => measure(v)), [views]);
  const diagnosis = useMemo(() => views.length === 3 ? diagnose(measures) : null, [views, measures]);
  const cells = useMemo(() => views.length === 3 ? views.map((v, i) => measures[i] ? placeCell(v, measures[i]!, SHEET_CELL, SHEET_HEIGHT, SHEET_FOOT, adj[i]) : mkCell()) : [], [views, measures, adj]);

  async function generate() {
    if (!file || busy) return;
    setError(""); setBusy("三視圖生成中");
    try {
      const form = new FormData();
      form.set("prompt", notes.trim()); form.append("image", await normalizePhoto(file));
      if (job) form.set("jobId", job.id);
      const res = await postJson<{ jobId: string; startRuns: number }>("/api/character/start", token, form);
      const v = await fetchCanvas(res.jobId, "views3", true);
      if (!v) throw new Error("讀不到生成的三視圖，請再試一次。");
      setJob({ id: res.jobId, status: "views3", startRuns: res.startRuns, angles: {} });
      setViews(splitViews(v).map((c) => clean(c))); setAdj([noAdjust(), noAdjust(), noAdjust()]); setAi({}); setStage("align");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "生成失敗，請稍後再試。"); }
    finally { setBusy(""); }
  }

  async function confirmAlign() {
    if (!job || cells.length !== 3 || busy) return;
    setError(""); setBusy("儲存對位");
    try {
      const sheet = mkCell(); sheet.width = SHEET_CELL * 3;
      cells.forEach((c, i) => sheet.getContext("2d")!.drawImage(c, i * SHEET_CELL, 0));
      const form = new FormData();
      form.set("sheet", await toBlob(sheet), "sheet.png"); form.set("align", JSON.stringify({ adj, measures }));
      await postJson("/api/character/" + job.id + "/confirm", token, form);
      setSheetCells(cells); setJob({ ...job, status: "angles" }); setStage("angles"); setBusy("");
      void fillGrid(job.id);   // 確認後由系統自動一次補齊 8 個角度，不需要再按鈕
      return;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "儲存失敗"); }
    finally { setBusy((b) => b === "儲存對位" ? "" : b); }
  }

  async function runAngle(jobId: string, deg: number) {
    await postJson("/api/character/" + jobId + "/angle", token, JSON.stringify({ deg, quality }), true);
    const c = await fetchCanvas(jobId, `a${String(deg).padStart(3, "0")}`, true);
    if (!c) throw new Error("讀不到生成的角度圖");
    setAi((prev) => ({ ...prev, [deg]: clean(c) }));
  }
  /** 其餘 8 個角度一次生成（一張 4×2 合圖，再切開）：比逐張生成便宜很多；個別不滿意再單獨補算。 */
  async function loadGrid(jobId: string) {
    const g = await fetchCanvas(jobId, "grid", true);
    if (!g) throw new Error("讀不到生成的角度合圖，請按「重試」。");
    const cs = splitGrid(g).map((c) => clean(c));
    if (cs.length !== 8 || cs.some((c) => !measure(c))) throw new Error("合圖裡切不出 8 個完整人物，請按「重試」重新生成。");
    const next: Record<number, Canvas> = {}; AI_ANGLES.forEach((d, i) => { next[d] = cs[i]; });
    setAi(next); setStage("review");
  }
  /** 等家裡電腦做完 8 角度：每 4 秒問一次進度；沒人接單（電腦沒開）回傳 expired，做失敗回傳 failed，兩者都由呼叫端改走 API。 */
  async function waitLocalGrid(jobId: string): Promise<"done" | "expired" | "failed"> {
    for (let i = 0; i < 400; i += 1) {
      const t = await fetchTask(jobId);
      const g = t?.grid;
      if (g?.status === "done") return "done";
      if (g?.status === "expired") return "expired";
      if (g?.status === "failed") return "failed";
      await new Promise((r) => setTimeout(r, 4000));
    }
    return "failed";
  }
  /** 其餘 8 個角度：家裡電腦在線就交給它（Codex，免 API）；沒開機、沒回應或做失敗就退回原本的雲端 API 算圖。 */
  async function fillGrid(jobId = job?.id, force = false, forceApi = false) {
    if (!jobId) return;
    setError(""); setBusy("8 個角度生成中"); setFailed([]);
    if (forceApi) setViaApi(true); else { setViaApi(false); setNotice(""); }
    try {
      const manual = !force && Boolean((job?.angles as Record<string, number> | undefined)?.["-1"]);   // 管理者已代為放入算好的合圖：直接用，不再呼叫 API
      if (!manual) {
        const res = await postJson<{ local?: boolean }>("/api/character/" + jobId + "/grid", token, JSON.stringify({ quality, forceApi }), true);
        if (res.local) {
          const st = await waitLocalGrid(jobId);
          if (st !== "done") { setNotice("已切換到備用方式生成，時間可能稍長一點。"); setBusy(""); await fillGrid(jobId, true, true); return; }
        }
      }
      await loadGrid(jobId);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "生成失敗，請稍後再試。"); setFailed([...AI_ANGLES]); }
    finally { setBusy(""); }
  }
  /** 逐張補還沒有的角度（同時最多 2 個，避免一次打爆額度）；失敗的記下來，可以單獨重算。 */
  async function fillAngles(only?: number, jobId = job?.id, have: Record<number, Canvas> = ai) {
    if (!jobId || (busy && !jobId)) return;
    setError(""); setBusy("補角度中"); setFailed([]);
    const todo = only ? [only] : AI_ANGLES.filter((deg) => !have[deg]);
    const bad: number[] = []; let firstError = "";
    const queue = [...todo];
    await Promise.all([0, 1].map(async () => {
      while (queue.length) { const deg = queue.shift()!; try { await runAngle(jobId, deg); } catch (cause) { bad.push(deg); firstError ||= cause instanceof Error ? cause.message : "生成失敗"; } }
    }));
    setFailed(bad); if (firstError) setError(`有 ${bad.length} 個角度失敗：${firstError}`);
    setBusy("");
    if (!bad.length) setStage("review");   // 只重算單一角度時也會回到檢查畫面
  }

  const frames = useMemo(() => sheetCells.length === 3 ? assembleFrames(sheetCells, ai) : [], [sheetCells, ai]);
  const turnRef = useRef<HTMLCanvasElement>(null);
  const autoRef = useRef("");
  useEffect(() => {
    const target = turnRef.current, frame = frames[turn];
    if (!target || !frame) return;
    const m = measure(frame); if (!m) return;
    const g = target.getContext("2d")!; g.clearRect(0, 0, target.width, target.height);
    g.fillStyle = "#e4eaef"; g.fillRect(0, 0, target.width, target.height);
    g.drawImage(placeCell(frame, m, 320, 290, 12), 0, 0);
  }, [frames, turn, stage]);

  const publishName = canAll ? target : myName;
  async function publish() {
    if (!job || busy || frames.some((f) => !f)) return;
    if (!publishName) { setError(canAll ? "請先選擇這套角色要發佈給誰。" : "找不到你的人物名字，請聯絡管理者。"); return; }
    if (canAll && !window.confirm(`確定要把這套角色發佈給「${publishName}」嗎？3D 辦公室裡的 ${publishName} 會換成新造型。`)) return;
    setError(""); setBusy("烘焙並上線");
    try {
      const all = frames as Canvas[];
      const small = bakeAtlas(all, 60), big = bakeAtlas(all, 240);
      const front = measure(all[0]) ? placeCell(all[0], measure(all[0])!, 320, 290, 12) : all[0];
      const form = new FormData();
      form.set("name", publishName); form.set("atlas", await toBlob(small), "atlas.png"); form.set("atlasHd", await toBlob(big), "atlas-hd.png"); form.set("avatar", avatarOf(front));
      await postJson("/api/character/" + job.id + "/publish", token, form);
      setJob({ ...job, publishedAs: publishName, target: publishName }); setStage("done"); onPublished?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "發佈失敗"); }
    finally { setBusy(""); }
  }

  // 管理者：從步驟列回到任何一步編輯（三視圖對位、補其餘角度…）；改完在最後一步重新按「確認上線」就會覆蓋預設
  async function goStage(i: number) {
    if (!job) return; setError("");
    if (i === 0) { setStage("upload"); return; }
    if (i === 1) { setBusy("讀取三視圖"); try { const v = await fetchCanvas(job.id, "views3"); if (v) { setViews(splitViews(v).map((c) => clean(c))); setStage("align"); } else setError("找不到這張的三視圖原圖。"); } finally { setBusy(""); } return; }
    if (i === 2 && sheetCells.length !== 3) { await goStage(1); setError("這張還沒確認對位：先按「對位正確，開始補其他角度」，才會進到補角度。"); return; }
    if (i === 2) { setStage(Object.keys(ai).length === AI_ANGLES.length ? "review" : "angles"); return; }
    if (frames.length === 12 && frames.every(Boolean)) setStage("review"); else setError("角度還沒補齊，先到「補其餘角度」完成。");
  }
  // 一般同仁：三視圖確認後，8 個角度算好就直接自動上線，不用再檢查、按確認（管理者仍保留檢查畫面，因為要選發佈給誰）
  useEffect(() => {
    if (canAll || stage !== "review" || !job || busy || autoRef.current === job.id) return;
    if (!frames.length || frames.some((f) => !f) || !publishName) return;
    autoRef.current = job.id; void publish();
  }, [stage, frames, job?.id, busy, publishName, canAll]);

  // 簡單版沒有別的地方可以補救：名字還沒讀到就再讀一次，不要停在「正在完成」
  useEffect(() => {
    if (!simple || stage !== "review" || myName) return;
    void fetch("/api/character", { headers: auth, cache: "no-store" }).then((r) => r.json() as Promise<{ name?: string }>).then((p) => { if (p.name) setMyName(p.name); else setError("找不到你的人物名字，請聯絡管理者。"); }).catch(() => setError("網路不穩，請再試一次。"));
  }, [simple, stage, myName, auth]);

  async function makeMyDefault() {
    if (!job || busy) return; setError(""); setBusy("設定預設");
    try { const r = await postJson<{ name?: string }>(`/api/character/${job.id}/default`, token, JSON.stringify({ name: canAll ? (job.target || target) : undefined }), true); setJob({ ...job, publishedAs: r.name || job.target || "預設" }); onPublished?.(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "設定失敗"); }
    finally { setBusy(""); }
  }
  const nudge = (i: number, patch: Partial<Adjust>) => setAdj((prev) => prev.map((a, k) => k === i ? { ...a, ...patch } : a));
  const names = ["正面", "側面（朝右）", "背面"];

  if (simple) {
    const grid = ts?.grid, gridPct = stage === "review" ? 97 : grid && !viaApi && grid.status !== "queued" ? Math.max(8, grid.pct ?? 0) : Math.min(94, elapsed / API_GRID_SEC * 100);
    return <QuickView stage={stage} busy={busy} elapsed={elapsed} error={error} pct={gridPct} line={stage === "upload" ? pickLine(["看看照片裡的你…", "先畫正面…", "再畫側面和背面…", "把顏色補齊…"], elapsed / 1.2) : pickLine(GRID_LINES, gridPct)}
      preview={preview} notes={notes} setNotes={setNotes} pickFile={(f) => { if (f.size > 30 * 1024 * 1024) { setError("照片太大了，請選 30 MB 以內的。"); return; } setError(""); setFile(f); }}
      generate={() => void generate()} again={Boolean(job)} runsLeft={job ? Math.max(0, 3 - job.startRuns) : null} cells={cells.length ? cells : sheetCells} adj={adj} nudge={nudge} warnings={diagnosis && !diagnosis.ok ? diagnosis.warnings : []}
      confirm={() => void confirmAlign()} redraw={() => { setError(""); setStage("upload"); }} backToDraft={job && views.length === 3 ? () => { setError(""); setStage("align"); } : null}
      retry={() => void (stage === "review" ? publish() : fillGrid(undefined, !(job?.angles as Record<string, number> | undefined)?.["-1"]))} name={job?.publishedAs || myName} walking={ts?.walk?.status !== "done"} />;
  }

  return <section className="wk">
    <div className="wk-heading"><div><h1>生成角色 <span className="onboarding-badge">新手引導</span></h1><p>{departmentLabel}同仁，依序完成以下步驟，讓你的角色正式上線。</p></div><small>第一個角色免費 · 其後每套 100 平台幣</small></div>
    <ol className="persona-steps" aria-label="角色製作進度">{STEPS.map((label, index) => {
      const complete = index < stepIndex || stage === "done";
      const editable = canAll && job && !busy && stage !== "loading";
      const content = <><span className="step-number">{complete ? <Check size={13} /> : index + 1}</span><span className="step-label">{label}</span></>;
      return <li key={label} aria-current={index === stepIndex && stage !== "done" ? "step" : undefined} className={complete ? "done" : index === stepIndex ? "now" : ""}>{editable ? <button type="button" className="step-link" onClick={() => void goStage(index)} title="管理者：回到這一步編輯">{content}</button> : <div className="step-link">{content}</div>}</li>;
    })}</ol>
    <div className="wk-layout"><div className="wk-operation" aria-busy={Boolean(busy) || stage === "loading"}>
    {error && <div className="error" role="alert">{error}</div>}

    {stage === "loading" && <div className="preview wk-loading" role="status"><LoaderCircle className="spin" size={20} />{token ? "正在讀取你的製作進度…" : "請從設計需求系統登入後，進入角色頁開始製作。"}</div>}

    {stage === "upload" && <section className="control">
        <div className="section-head"><h2>{job ? "重新生成三視圖" : "上傳照片，生成角色"}</h2></div>
        <div className="field-label">個人照片 <span>必填 · 1 張</span></div>
        <button className="drop" onClick={() => input.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (!f) return; if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { setError("請拖入 PNG、JPG 或 WebP 圖片。"); return; } if (f.size > 10 * 1024 * 1024) { setError("照片太大（上限 10 MB）。"); return; } setError(""); setFile(f); }} disabled={Boolean(busy)}><span className="upload-icon"><Upload size={22} /></span><strong>{file ? file.name : "拖曳或點擊上傳個人照"}</strong><span>清楚的正面或半身照最準</span><small>PNG / JPG / WebP · 10 MB 以內</small></button>
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f && f.size <= 10 * 1024 * 1024) setFile(f); e.target.value = ""; }} />
        {preview && <div className="thumbs"><div><img src={preview} alt="個人照" /><button onClick={() => setFile(null)} aria-label="移除照片" disabled={Boolean(busy)} style={{ position: "absolute", right: -8, top: -8, zIndex: 2, width: 24, height: 24, minWidth: 24, padding: 0, margin: 0, borderRadius: "50%", border: "2px solid #fff", background: "#2b332e", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 0, cursor: "pointer", boxShadow: "0 1px 4px rgba(0,0,0,.35)" }}><X size={13} strokeWidth={3} style={{ display: "block", margin: 0 }} /></button></div></div>}
        <label className="field-label" htmlFor="char-notes">提示詞 <span>選填</span></label>
        <textarea id="char-notes" value={notes} maxLength={300} disabled={Boolean(busy)} placeholder="例如：短髮、戴黑框眼鏡、穿深藍襯衫" onChange={(e) => setNotes(e.target.value)} />
        <div className="prompt-foot"><span>帽子與眼鏡會直接畫在角色身上，不另外做配件。</span><span>{notes.length} / 300</span></div>
        <div className="rules" style={{ marginTop: 18 }}><Check size={15} /><span>已套用固定規範：三視圖（正面、右側、背面）、透明背景</span></div>
        <button className="generate" onClick={() => void generate()} disabled={Boolean(busy) || !file} style={{ marginTop: 18 }}>{busy ? <><LoaderCircle size={19} className="spin" /><span>{busy}…{elapsed} 秒（約 1～3 分鐘）</span></> : <><Sparkles size={19} /><span>{job ? "重新生成三視圖" : "生成三視圖"}</span></>}</button>
        <small className="cost">上傳照片後即可生成。每次生成都會記錄在「製作紀錄」。</small>
      </section>}

    {stage === "align" && views.length === 3 && <div className="preview" style={{ marginTop: 14 }}>
      <h2 className="wk-card-title">確認三視圖對位</h2><p className="persona-hint">已自動把三張圖縮成同高、腳底對齊、置中。紅線＝頭頂，綠線＝腳底，藍線＝中線。{diagnosis?.ok ? "檢查全部通過。" : ""}若頭和身體歪了，用下方滑桿微調；整體不對就回上一步重新生成。</p>
      {diagnosis && !diagnosis.ok && <ul className="persona-warn">{diagnosis.warnings.map((w) => <li key={w}>⚠ {w}</li>)}</ul>}
      <div className="wk-align-grid">
        {cells.map((cell, i) => <div key={i} className="wk-align-view">
          <GuideCanvas cell={cell} />
          <b style={{ display: "block", textAlign: "center", margin: "4px 0" }}>{names[i]}</b>
          <label className="cp-f" style={{ display: "block", fontSize: 12 }}>大小<input type="range" min={0.85} max={1.15} step={0.005} value={adj[i].scale} onChange={(e) => nudge(i, { scale: Number(e.target.value) })} style={{ width: "100%" }} /></label>
          <label className="cp-f" style={{ display: "block", fontSize: 12 }}>左右<input type="range" min={-0.08} max={0.08} step={0.002} value={adj[i].dx} onChange={(e) => nudge(i, { dx: Number(e.target.value) })} style={{ width: "100%" }} /></label>
          <label className="cp-f" style={{ display: "block", fontSize: 12 }}>上下<input type="range" min={-0.06} max={0.06} step={0.002} value={adj[i].dy} onChange={(e) => nudge(i, { dy: Number(e.target.value) })} style={{ width: "100%" }} /></label>
        </div>)}
      </div>
      <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
        <button className="generate" onClick={() => void confirmAlign()} disabled={Boolean(busy)}>{busy ? <LoaderCircle size={19} className="spin" /> : "對位正確，開始補其他角度"}</button>
        <button onClick={() => setStage("upload")} disabled={Boolean(busy)}>不滿意，重新生成三視圖{job ? `（已用 ${job.startRuns} 次）` : ""}</button>
      </div>
    </div>}

    {stage === "angles" && <div className="preview" style={{ marginTop: 14, textAlign: "center", padding: "36px 20px" }}>
      <LoaderCircle size={44} className="spin" style={{ margin: "0 auto" }} />
      <h3 style={{ margin: "14px 0 4px" }}>{busy ? "正在製作你的角色…" : failed.length ? "有幾個角度沒做成功" : "準備中…"}</h3>
      <p className="persona-hint">AI 正依你確認的三視圖，一次畫出其餘 8 個角度，約 1～3 分鐘，{canAll ? "完成會進入檢查畫面；不滿意的角度可單獨補算。" : "完成後會自動檢查並上線；若上線失敗，可在檢查畫面重試。"}{!busy && Object.keys(ai).length ? `已完成的 ${Object.keys(ai).length} 個角度都已存起來，只會補算缺的，不會重複計費。` : "做好的角度會即時存起來；中途離開，下次回來只補缺的。"}</p>
      <div style={{ height: 10, borderRadius: 99, background: "var(--soft)", overflow: "hidden", margin: "14px auto", maxWidth: 420 }}><div style={{ height: "100%", width: `${Object.keys(ai).length / 8 * 100}%`, background: "linear-gradient(90deg,#43d86c,#1aa844)", transition: "width .4s" }} /></div>
      <p style={{ fontWeight: 700 }}>已完成 {Object.keys(ai).length} / 8　{busy ? `（${elapsed} 秒）` : ""}</p>
      <div className="wk-angle-grid">{AI_ANGLES.map((deg) => <div key={deg} style={{ fontSize: 11 }}>{ai[deg] ? <Thumb canvas={ai[deg]} /> : <div style={{ aspectRatio: "1", background: "var(--soft)", borderRadius: 8, display: "grid", placeItems: "center" }}>{failed.includes(deg) ? "✕" : busy ? <LoaderCircle size={12} className="spin" /> : ""}</div>}{deg}°</div>)}</div>
      {!busy && <button className="generate" onClick={() => void (Object.keys(ai).length ? fillAngles() : fillGrid(undefined, !(job?.angles as Record<string, number> | undefined)?.["-1"]))}>{failed.length ? "重試" : "開始生成其餘角度"}</button>}
    </div>}

    {stage === "review" && <div className="preview" style={{ marginTop: 14 }}>
      <h2 className="wk-card-title">{canAll ? "檢查並上線" : "自動檢查並上線"}</h2>{!canAll && <p className="persona-hint">系統會自動上線；若沒有成功，可以檢查下方結果後再次按上線按鈕。</p>}<p className="persona-hint">拖動滑桿轉一圈檢查每個角度：頭、帽子、眼鏡、衣服是不是和三視圖一致，高度與腳底有沒有跳動。哪個角度壞了就單獨重算；都沒問題按「確認上線」。</p>
      {canAll && <label style={{ display: "block", fontSize: 12, marginBottom: 6 }}>角度品質（管理者測試）：<select value={quality} onChange={(e) => setQuality(e.target.value as "medium" | "high")}><option value="medium">medium（省錢）</option><option value="high">high（較細緻）</option></select>　<button onClick={() => void fillGrid(undefined, true)} disabled={Boolean(busy)}>用此品質整組重算 8 個角度</button></label>}
      <canvas ref={turnRef} width={320} height={320} style={{ width: 320, maxWidth: "100%", borderRadius: 14, display: "block", margin: "0 auto" }} />
      <input aria-label="旋轉角色檢查角度" type="range" min={0} max={ANGLES - 1} step={1} value={turn} onChange={(e) => setTurn(Number(e.target.value))} style={{ width: "100%", marginTop: 8 }} />
      <p style={{ textAlign: "center", fontWeight: 700 }}>{turn * 30}°</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 6 }}>{frames.map((f, k) => f ? <button key={k} onClick={() => setTurn(k)} style={{ border: k === turn ? "2px solid var(--green)" : "2px solid transparent", borderRadius: 8, padding: 2, background: "var(--surface)" }}><Thumb canvas={f} /><small>{k * 30}°</small></button> : null)}</div>
      {AI_ANGLES.includes(turn * 30) && <button onClick={() => void fillAngles(turn * 30)} disabled={Boolean(busy)}>{busy ? <LoaderCircle size={16} className="spin" /> : `重算 ${turn * 30}° 這個角度（已用 ${job?.angles[turn * 30] ?? 1} 次）`}</button>}
      {canAll && <label className="field-label" style={{ display: "block", marginTop: 12 }}>發佈給誰（管理者必選）<select value={target} onChange={(e) => setTarget(e.target.value)} style={{ display: "block", width: "100%", marginTop: 4, padding: 8, borderRadius: 10 }}><option value="">請選擇人物…</option>{targets.map((n) => <option key={n} value={n}>{n}</option>)}</select></label>}
      <button className="generate" onClick={() => void publish()} disabled={Boolean(busy)}>{busy ? <><LoaderCircle size={19} className="spin" />{busy}…</> : "確認無誤，上線到 3D 辦公室"}</button>
    </div>}

    {stage === "done" && <div className="preview" style={{ marginTop: 14 }}>
      <div className="section-head"><div className="preview-title"><span className="step"><Check size={14} /></span><h2>{job?.publishedAs ? `已上線 · 預設中（${job.publishedAs}）` : "這套已完成"}</h2></div></div>
      <p className="preview-bottom"><span>重新整理 3D 辦公室（約 1 分鐘內）就會看到新角色，首頁頭像框也會更新。要固定坐在某個位置，請到「我的座位」分頁；不選就在辦公室自由走動。</span></p>
      <div className="job-actions">
        {job && !job.publishedAs && <button className="generate" style={{ width: "auto", padding: "12px 20px" }} onClick={() => void makeMyDefault()} disabled={Boolean(busy)}>{busy ? <LoaderCircle size={19} className="spin" /> : <Check size={17} />}<span>把這套設為預設角色</span></button>}
        {job?.publishedAs && <button className="open-btn" onClick={() => { try { window.parent.postMessage({ type: "emcOpenUniverse", name: job.publishedAs }, "*"); } catch { /* 外層不收就算了 */ } }}>去辦公室看看 →</button>}
        <button className="open-btn" onClick={() => onNew?.()}>＋ 再新增一套角色</button>
      </div>
    </div>}
    </div><aside className="wk-aside" aria-label="製作說明">
      <section className="preview wk-guide">
        <h2 className="wk-card-title">接下來會發生什麼？</h2>
        <p className="persona-hint">{canAll ? "確認每一步的結果，再為同仁發佈角色。" : "確認三視圖的對位結果，剩下的交給系統。"}</p>
        <ol className="wk-guide-list">
          <li><span><PanelsTopLeft size={18} /></span><div><b>三視圖，自動對位</b><p>先生成正面、右側、背面，系統對齊頭頂與腳底，可自行微調。</p></div></li>
          <li><span><Box size={18} /></span><div><b>一次補齊其餘角度</b><p>確認三視圖後，補齊其他 8 個方向。不滿意的角度可單獨重算。</p></div></li>
          <li><span><Check size={18} /></span><div><b>{canAll ? "確認上線" : "自動檢查並上線"}</b><p>{canAll ? "檢查各角度並指定發佈對象，確認上線後更新角色與頭像。" : "角度齊全後自動上線，同步更新角色與頭像，不需要再按確認。"}</p></div></li>
          <li><span><DoorOpen size={18} /></span><div><b>進入 3D 辦公室</b><p>上線後繼續製作走路與跑步影格，完成後重新整理辦公室即可看到。</p><button type="button" className="open-btn" onClick={() => { try { window.parent.postMessage({ type: "emcOpenUniverse" }, "*"); } catch { /* 外層不收就算了 */ } }}>進入多元宇宙 <ArrowRight size={13} /></button></div></li>
        </ol>
        <button type="button" className="wk-seat-link" onClick={onSeat}><Armchair size={20} /><span><b>角色上線後，別忘了選座位</b><small>不選座位，也能在辦公室自由走動。</small></span><strong>我的座位 →</strong></button>
      </section>
    {(stage === "angles" || stage === "review" || stage === "done") && job && <Timeline stage={stage} ts={ts} busy={busy} elapsed={elapsed} viaApi={viaApi} notice={notice} auto={!canAll} />}
    {(stage === "angles" || stage === "review" || stage === "done") && job && <details className="wk-seat"><summary>等待的時候，先選好你想坐的位置</summary>
      <p className="persona-hint" style={{ margin: "0 0 10px" }}>上班時間你的角色會坐在這個位置；不選就在辦公室自由走動。點一下想坐的位置就設定好了，之後隨時可以到「我的座位」更改。</p>
      <SeatPicker token={token} canAll={canAll} defaultName={publishName} />
    </details>}
    </aside></div>
  </section>;
}

function GuideCanvas({ cell }: { cell: Canvas }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const t = ref.current; if (!t) return;
    const g = t.getContext("2d")!, k = t.width / SHEET_CELL;
    g.clearRect(0, 0, t.width, t.height); g.drawImage(cell, 0, 0, t.width, t.height);
    const line = (x0: number, y0: number, x1: number, y1: number, color: string) => { g.strokeStyle = color; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
    line(0, (SHEET_CELL - SHEET_FOOT - SHEET_HEIGHT) * k, t.width, (SHEET_CELL - SHEET_FOOT - SHEET_HEIGHT) * k, "#e64a5e");
    line(0, (SHEET_CELL - SHEET_FOOT) * k, t.width, (SHEET_CELL - SHEET_FOOT) * k, "#2bb468");
    line(t.width / 2, 0, t.width / 2, t.height, "#2f9dbf");
  }, [cell]);
  return <canvas ref={ref} width={200} height={200} style={{ width: "100%", display: "block" }} />;
}

function Thumb({ canvas }: { canvas: Canvas }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const t = ref.current; if (!t) return;
    const g = t.getContext("2d")!, m = measure(canvas); g.clearRect(0, 0, t.width, t.height);
    g.fillStyle = "#e4eaef"; g.fillRect(0, 0, t.width, t.height);
    if (m) g.drawImage(placeCell(canvas, m, 96, 88, 4), 0, 0);
  }, [canvas]);
  return <canvas ref={ref} width={96} height={96} style={{ width: "100%", display: "block", borderRadius: 8 }} />;
}
