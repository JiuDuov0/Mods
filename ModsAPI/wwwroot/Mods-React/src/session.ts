import type { Session } from "./model";
const KEY = "modcat.react.session";
export function readSession(): Session | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "null");
  } catch {
    return null;
  }
}
export function saveSession(s: Session | null) {
  if (s) localStorage.setItem(KEY, JSON.stringify(s));
  else localStorage.removeItem(KEY);
  window.dispatchEvent(new Event("modcat-session"));
}
export function userId() {
  try {
    const t = readSession()?.Token.split(".")[1];
    if (!t) return "";
    const raw = t.replace(/-/g, "+").replace(/_/g, "/");
    return (
      JSON.parse(
        new TextDecoder().decode(
          Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)),
        ),
      ).UserId || ""
    );
  } catch {
    return "";
  }
}
