"use client";

import { useEffect, useRef } from "react";
import { Camera, Check, LoaderCircle } from "lucide-react";
import { SHEET_CELL, type Adjust, type Canvas } from "@/lib/character-image";

export type QuickProps = {
  stage: "loading" | "upload" | "align" | "angles" | "review" | "done"; busy: string; elapsed: number; error: string; pct: number; line: string;
  preview: string; notes: string; setNotes: (v: string) => void; pickFile: (f: File) => void;
  generate: () => void; runsLeft: number | null; again: boolean; cells: Canvas[]; adj: Adjust[]; nudge: (i: number, patch: Partial<Adjust>) => void; warnings: string[];
  confirm: () => void; redraw: () => void; backToDraft: (() => void) | null; retry: () => void; name: string; walking: boolean;
};
const tell = (state: string, extra: object = {}) => window.parent.postMessage({ type: "emcQuick", state, ...extra }, "*");
const TAGS = ["短髮", "長髮", "戴眼鏡", "戴帽子", "穿襯衫", "穿帽 T"];
const VIEWS = ["正面", "側面", "背面"];

export default function QuickView(p: QuickProps) {
  const file = useRef<HTMLInputElement>(null);
  const drawing = p.stage === "upload" && Boolean(p.busy);
  const building = (p.stage === "angles" && Boolean(p.busy)) || (p.stage === "review" && (Boolean(p.busy) || !p.error));
  const making = drawing || building || (p.stage === "align" && Boolean(p.busy));
  const pct = drawing ? Math.min(95, p.elapsed / 120 * 100) : p.pct;
  const expired = /登入已(失效|過期)|TOKEN_EXPIRED/.test(p.error);
  const state = expired ? "login" : p.stage === "done" ? "ready" : making ? "making" : p.stage === "align" ? "ask" : p.stage === "angles" || p.stage === "review" ? "ask" : "idle";
  // 告訴外層遊戲目前做到哪（縮小時的進度、做好了要不要換上）
  useEffect(() => { tell(state, { pct: Math.round(pct), name: p.name }); }, [state, Math.round(pct), p.name]);
  const step = p.stage === "upload" || p.stage === "loading" ? 0 : p.stage === "align" ? 1 : p.stage === "done" ? 3 : 2;

  return <div className="q">
    <ol className="q-steps" aria-label="製作步驟">{["選照片", "看草稿", "完成"].map((t, i) => <li key={t} className={i < step ? "ok" : i === step ? "on" : ""} aria-current={i === step ? "step" : undefined}><i>{i < step ? <Check size={14} strokeWidth={3.5} /> : i + 1}</i>{t}</li>)}</ol>
    {p.error && !expired && <p className="q-err" role="alert">{p.error}</p>}

    {p.stage === "loading" && <div className="q-wait"><LoaderCircle className="q-spin" size={34} /><p>載入中…</p></div>}

    {p.stage === "upload" && !drawing && <>
      <h1>{p.again ? "換一張照片，或補充說明" : "放一張你的照片"}</h1>
      <button type="button" className={"q-photo" + (p.preview ? " has" : "")} onClick={() => file.current?.click()}>
        {p.preview ? <><img src={p.preview} alt="你選的照片" /><span className="q-change">換一張</span></> : <><Camera size={46} strokeWidth={1.8} /><b>拍照或選照片</b><small>看得清楚臉、半身以上最像</small></>}
      </button>
      <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) p.pickFile(f); e.target.value = ""; }} />
      <label className="q-label" htmlFor="q-notes">想特別交代的（可以不填）</label>
      <div className="q-tags">{TAGS.map((t) => { const on = p.notes.split("、").includes(t); return <button type="button" key={t} aria-pressed={on} onClick={() => p.setNotes((on ? p.notes.split("、").filter((x) => x !== t) : [...p.notes.split("、").filter(Boolean), t]).join("、"))}>{t}</button>; })}</div>
      <input id="q-notes" className="q-text" value={p.notes} maxLength={300} placeholder="例如：黑框眼鏡、深藍襯衫" onChange={(e) => p.setNotes(e.target.value)} />
      <div className="q-foot"><button type="button" className="q-go" disabled={!p.preview} onClick={p.generate}>{p.again ? "重新畫草稿" : "開始畫我的人物"}</button>
        {p.backToDraft ? <button type="button" className="q-link" onClick={p.backToDraft}>不重畫，用剛才的草稿</button> : <p className="q-note">第一個人物免費，之後每個 100 平台幣。照片會交給 AI 畫成人物。</p>}</div>
    </>}

    {(drawing || building || (p.stage === "align" && Boolean(p.busy))) && <div className="q-wait">
      <div className="q-stand">{p.cells[0] ? <Pic cell={p.cells[0]} /> : p.preview ? <img src={p.preview} alt="" /> : null}</div>
      <h1>{drawing ? "正在畫草稿" : "正在完成你的人物"}</h1>
      <p>{p.line}</p>
      <div className="q-bar" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.max(4, pct)}%` }} /></div>
      <p className="q-note">{drawing ? "大約 1～3 分鐘，畫好要請你看一下" : "大約 2～5 分鐘，做好會自動上線"}</p>
      <button type="button" className="q-go soft" onClick={() => tell("minimize")}>先回去玩，好了叫我</button>
      <p className="q-note">遊戲頁面不要關掉，人物才會繼續做</p>
    </div>}

    {p.stage === "align" && !p.busy && <>
      <h1>這樣像你嗎？</h1>
      <div className="q-views">{p.cells.map((c, i) => <figure key={i}><Pic cell={c} /><figcaption>{VIEWS[i]}</figcaption></figure>)}</div>
      <details className="q-tune" open={p.warnings.length > 0}><summary>三張大小不一樣？微調</summary>
        {p.warnings.map((w) => <p key={w} className="q-note">{w}</p>)}
        {p.cells.map((_, i) => <fieldset key={i}><legend>{VIEWS[i]}</legend>
          <label>大小<input type="range" min={0.85} max={1.15} step={0.005} value={p.adj[i].scale} onChange={(e) => p.nudge(i, { scale: Number(e.target.value) })} /></label>
          <label>左右<input type="range" min={-0.08} max={0.08} step={0.002} value={p.adj[i].dx} onChange={(e) => p.nudge(i, { dx: Number(e.target.value) })} /></label>
          <label>上下<input type="range" min={-0.06} max={0.06} step={0.002} value={p.adj[i].dy} onChange={(e) => p.nudge(i, { dy: Number(e.target.value) })} /></label>
        </fieldset>)}
      </details>
      <div className="q-foot"><button type="button" className="q-go" onClick={p.confirm}>就是這個樣子</button>
        {p.runsLeft === 0 ? <p className="q-note">重畫次數用完了</p> : <button type="button" className="q-link" onClick={p.redraw}>不像，重新畫{p.runsLeft ? `（還可以 ${p.runsLeft} 次）` : ""}</button>}</div>
    </>}

    {(p.stage === "angles" || p.stage === "review") && !building && <div className="q-wait">
      <div className="q-stand">{p.cells[0] && <Pic cell={p.cells[0]} />}</div><h1>差一點就好了</h1><p>{p.error ? "剛才那一步沒有成功，畫好的部分都有留著" : "上次停在這裡，接著畫完就能用"}</p>
      <button type="button" className="q-go" onClick={p.retry}>{p.error ? "再試一次" : "接著畫完"}</button>
    </div>}

    {p.stage === "done" && <div className="q-wait">
      <div className="q-stand win">{p.cells[0] && <Pic cell={p.cells[0]} />}</div>
      <h1>{p.name ? `${p.name}，` : ""}人物做好了</h1><p>每款遊戲和元宇宙都會換上這個人物</p>
      <button type="button" className="q-go" onClick={() => tell("use", { name: p.name })}>換上，開始玩</button>
      <p className="q-note">{p.walking ? "走路的動作還在畫，完成後會自動換上" : "想換造型，到設計系統的「角色」頁"}</p>
    </div>}
  </div>;
}

function Pic({ cell }: { cell: Canvas }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { const t = ref.current; if (!t) return; const g = t.getContext("2d")!; g.imageSmoothingQuality = "high"; g.clearRect(0, 0, t.width, t.height); g.drawImage(cell, SHEET_CELL * 0.14, 0, SHEET_CELL * 0.72, SHEET_CELL, 0, 0, t.width, t.height); }, [cell]);
  return <canvas ref={ref} width={346} height={480} />;
}
