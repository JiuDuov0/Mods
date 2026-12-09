export type Item = Record<string, any>;
export interface Session {
  Mail: string;
  Token: string;
  Refresh_Token: string;
  NickName?: string;
  HeadPic?: string;
  Role?: string;
}
export interface Game {
  GameId: string;
  GameName: string;
  Icon?: string;
  Picture?: string;
}
export interface Envelope<T> {
  ResultCode: number;
  ResultMsg?: string;
  ResultData: T;
}
declare global {
  interface Window {
    MODCAT_CONFIG?: { apiBaseUrl?: string; mintcatDownloadUrl?: string };
  }
}
export const API_BASE = (
  import.meta.env.VITE_API_BASE_URL ||
  window.MODCAT_CONFIG?.apiBaseUrl ||
  "/api"
).replace(/\/$/, "");
export const MINTCAT_URL =
  window.MODCAT_CONFIG?.mintcatDownloadUrl ||
  "https://github.com/iriscats/mintcat/releases/latest";
export function safeUrl(value?: string): string | undefined {
  if (!value) return;
  try {
    const u = new URL(value, location.origin);
    return ["http:", "https:"].includes(u.protocol) ? u.href : undefined;
  } catch {
    return;
  }
}
export function queryUrl(path: string, query: Record<string, string>) {
  return path + "?" + new URLSearchParams(query).toString();
}
export function roleAllowed(role: string | undefined, allowed: string[]) {
  return allowed.some((x) => (role ?? "").includes(x));
}
