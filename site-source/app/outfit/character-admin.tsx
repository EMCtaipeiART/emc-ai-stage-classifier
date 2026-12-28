"use client";

import { useEffect, useState } from "react";
import { ChevronDown, LoaderCircle, Plus, RotateCw, UserRound } from "lucide-react";

// 角色工坊管理（管理者與 Machi）：看所有人的製作單，開啟繼續編輯、改發佈給誰、取消上線、刪除。
// D1 的 CURRENT_TIMESTAMP 是不帶時區的 UTC 字串，要換成台北時間顯示（MM-DD HH:mm）
const taipeiTime = (value: string) => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(" ", "T")}Z`).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

type Job = { id: string; account?: string; target?: string; ownerName: string; status: string; prompt: string; startRuns: number; anglesDone: number; costUsd: number; updatedAt: string; publishedAs: string };
const STATUS: Record<string, string> = { views3: "對位中", angles: "補角度／檢查中", published: "已完成" };

export default function CharacterAdmin({ token, onOpen, refreshKey, canAll = false, currentName = "", currentAccount = "" }: { token: string; onOpen: (id: string) => void; refreshKey: number; canAll?: boolean; currentName?: string; currentAccount?: string }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [targets, setTargets] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const headers = { "x-emc-editor-token": token };

  async function load() {
    try {
      const r = await fetch(canAll ? "/api/character?all=1" : "/api/character?mine=1", { headers, cache: "no-store" });
      const p = await r.json() as { jobs?: Job[]; targets?: string[]; error?: string };
      if (p.error) throw new Error(p.error);
      setJobs(p.jobs || []); setTargets(p.targets || []); setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "讀取失敗"); }
    finally { setLoaded(true); }
  }
  useEffect(() => { if (token) void load(); }, [token, refreshKey, canAll]);

  async function act(id: string, init: RequestInit, confirmText: string) {
    if (!window.confirm(confirmText)) return;
    setBusy(id); setError("");
    try {
      const r = await fetch(`/api/character/${id}`, { ...init, headers: { ...headers, "Content-Type": "application/json" } });
      const p = await r.json() as { error?: string };
      if (!r.ok || p.error) throw new Error(p.error || "操作失敗");
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "操作失敗"); }
    finally { setBusy(""); }
  }

  async function syncAvatar(id: string) {
    setBusy(id); setError("");
    try {
      const r = await fetch(`/api/character/${id}/default`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({}) });
      const p = await r.json() as { error?: string; avatarSaved?: boolean };
      if (!r.ok || p.error) throw new Error(p.error || "操作失敗");
      if (!p.avatarSaved) throw new Error("頭像沒有存進去（可能這個人不是設計師、或你沒有權限替他更新）。");
      window.alert("頭像已更新，首頁重新整理後就會看到。");
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "操作失敗"); }
    finally { setBusy(""); }
  }

  const renderJobs = (entries: Job[]) => <div className="library">{entries.map((job) => <article key={job.id} className="lib-card">
      <div className="lib-thumb"><JobThumb id={job.id} token={token} /></div>
      <div className="lib-main"><div className="lib-title"><strong>{job.target || job.ownerName || "（未指定）"}</strong>
        {job.publishedAs && <span className="badge-status completed">✓ 預設中</span>}<span className="badge-status">{STATUS[job.status] || job.status}</span>{canAll && job.ownerName && job.target && job.ownerName !== job.target && <span className="badge-status">建立者 {job.ownerName}</span>}</div>
        <small>角度 {job.anglesDone}/8 · 更新 {taipeiTime(job.updatedAt)}{canAll ? ` · 費用 US$${job.costUsd.toFixed(2)}` : ""}</small></div>
      <div className="lib-actions">{busy === job.id ? <LoaderCircle size={16} className="spin" /> : <>
        <button onClick={() => onOpen(job.id)}>{canAll ? "開啟／編輯" : "查看"}</button>
        {job.status === "published" && !job.publishedAs && <button className="primary" onClick={() => void act(`${job.id}/default`, { method: "POST", body: JSON.stringify({}) }, `把這套設為${job.target || "你"}的預設角色？3D 辦公室與頭像會換成這套。`)}>設為預設</button>}
        {job.status === "published" && job.publishedAs && <button onClick={() => void syncAvatar(job.id)}>更新頭像</button>}
        {job.status === "published" && job.publishedAs && <button onClick={() => { try { window.parent.postMessage({ type: "emcOpenUniverse", name: job.publishedAs }, "*"); } catch { /* 外層不收就算了 */ } }}>在元宇宙看</button>}
        {canAll && job.publishedAs && <><select aria-label="改發佈給" defaultValue="" onChange={(e) => { const name = e.target.value; e.target.value = ""; if (name) void act(job.id, { method: "PATCH", body: JSON.stringify({ action: "move", name }) }, `改成發佈給「${name}」？原本的「${job.publishedAs}」會退回舊造型。`); }}><option value="">改發佈給…</option>{targets.filter((n) => n !== job.publishedAs).map((n) => <option key={n} value={n}>{n}</option>)}</select>
          <button onClick={() => void act(job.id, { method: "PATCH", body: JSON.stringify({ action: "unpublish" }) }, `取消「${job.publishedAs}」的上線？3D 辦公室會退回舊造型。`)}>取消上線</button></>}
        {!(job.publishedAs && !canAll) && <button className="danger" onClick={() => void act(job.id, { method: "DELETE" }, `確定刪除這張製作單？圖片會一併刪除${job.publishedAs ? `，「${job.publishedAs}」也會取消上線` : ""}，無法復原。`)}>刪除</button>}</>}</div>
    </article>)}</div>;
  const mine = canAll ? jobs.filter((job) => currentAccount && job.account ? job.account === currentAccount : job.ownerName === currentName) : jobs;
  return <>
    <section className="history character-library">
      <div className="character-library-head"><span className="hub-ic"><UserRound size={18} /></span><div><h2>我的角色清單</h2><p>建立的角色會留在這裡，可以繼續製作、切換造型及管理預設角色。</p></div>{!mine.length && !error && <span className="empty-badge">{!token ? "請先登入" : loaded ? "尚未建立" : "讀取中…"}</span>}<div className="library-shortcuts"><button type="button" className="refresh" aria-label="新增一套角色" title="新增一套角色" onClick={() => onOpen("new")}><Plus size={15} /></button><button type="button" className="refresh" aria-label="重新整理角色清單" title="重新整理角色清單" onClick={() => void load()}><RotateCw size={14} /></button></div></div>
      {error && <div className="error" role="alert">{error}</div>}
      {mine.length > 0 && renderJobs(mine)}
    </section>
    {canAll && <details className="admin-area">
      <summary><span>管理者專區 <small>僅限具管理權限者顯示</small></span><ChevronDown size={14} /></summary>
      <section className="history">
        <div className="section-head"><h2>全部人員的角色製作單</h2><div className="library-toolbar"><button className="open-btn" onClick={() => onOpen("new")}>＋ 新增一套角色</button><button className="refresh" onClick={() => void load()}>重新整理</button></div></div>
        <p className="history-total">開啟製作單可重新編輯、代為發佈、改發佈對象、取消上線或刪除。</p>
        {!jobs.length ? <p className="empty-note">尚無角色製作單。</p> : renderJobs(jobs)}
      </section>
    </details>}
  </>;
}

/** 縮圖：圖片要帶登入 token，所以用 fetch 取回再顯示（沒有就空白）。 */
function JobThumb({ id, token }: { id: string; token: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let url = "", dead = false;
    fetch(`/api/character/${id}/asset/sheet.png`, { headers: { "x-emc-editor-token": token }, cache: "no-store" }).then((r) => r.ok ? r.blob() : Promise.reject(new Error("no"))).then((b) => { if (dead) return; url = URL.createObjectURL(b); setSrc(url); }).catch(() => undefined);
    return () => { dead = true; if (url) URL.revokeObjectURL(url); };
  }, [id, token]);
  return src ? <img src={src} alt="" /> : null;
}
