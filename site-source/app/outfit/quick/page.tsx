"use client";

import { useEffect, useState } from "react";
import CharacterWorkshop from "../character-workshop";
import "./quick.css";

// 簡單版角色製作：給小遊戲入口的視窗嵌入（emc-art.com 的 assets/player-gate.js）。
// 和角色頁共用同一個 CharacterWorkshop（同一張製作單、同一套上線流程），只換成一次一件事的畫面，而且只能做自己的角色。
const TOKEN_KEY = "emcEditorToken";

export default function QuickCharacterPage() {
  const [token, setToken] = useState("");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  useEffect(() => {
    const wanted = location.hash.match(/[#&]theme=(dark|light)/)?.[1] as "light" | "dark" | undefined;
    if (wanted) setTheme(wanted);
    const match = location.hash.match(/[#&]t=([^&]+)/);
    let value = "";
    try {
      if (match) { value = decodeURIComponent(match[1]); sessionStorage.setItem(TOKEN_KEY, value); } else value = sessionStorage.getItem(TOKEN_KEY) || "";
    } catch { value = match ? decodeURIComponent(match[1]) : ""; }
    if (match) history.replaceState(null, "", location.pathname);   // token 不留在網址上
    if (value) setToken(value); else window.parent.postMessage({ type: "emcQuick", state: "login" }, "*");
  }, []);
  return <main className="quick" data-theme={theme}><CharacterWorkshop simple token={token} departmentLabel="" onSeat={() => undefined} /></main>;
}
