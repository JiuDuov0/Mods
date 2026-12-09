import axios, { AxiosError, AxiosRequestConfig } from "axios";
import { API_BASE, Envelope } from "./model";
import { readSession, saveSession } from "./session";
export const client = axios.create({ baseURL: API_BASE, timeout: 180000 });
export const refreshClient = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
});
let refreshPromise: Promise<string> | null = null;
export function unwrap<T>(data: Envelope<T>, allowNull = false): T {
  if (!data || typeof data.ResultCode !== "number")
    throw new Error("服务器返回了无法识别的数据");
  if (
    data.ResultCode !== 200 ||
    data.ResultData === false ||
    (!allowNull && data.ResultData == null)
  )
    throw new Error(
      data.ResultMsg && data.ResultMsg !== "success"
        ? data.ResultMsg
        : "操作未完成，请检查数据后重试",
    );
  return data.ResultData;
}
export function refreshSession() {
  if (!refreshPromise) {
    const old = readSession();
    refreshPromise = (async () => {
      let invalid = false;
      try {
        if (!old?.Refresh_Token) {
          invalid = true;
          throw new Error("登录已过期，请重新登录");
        }
        const r = await refreshClient.post("/Login/RefreshToken", {
          Token: old.Token,
          RefreshToken: old.Refresh_Token,
        });
        invalid = [400, 401, 403].includes(r.data?.ResultCode);
        const next = unwrap<any>(r.data);
        if (!next?.Token || !next.Refresh_Token) {
          invalid = true;
          throw new Error("登录已过期，请重新登录");
        }
        if (readSession()?.Token !== old.Token)
          throw new Error("登录状态已变更，请重试");
        saveSession({
          ...old,
          ...next,
          NickName: next.NickName ?? old.NickName,
          Role: next.Role ?? old.Role,
          HeadPic: next.HeadPic ?? old.HeadPic,
        });
        return next.Token;
      } catch (e: any) {
        if (
          (invalid || [400, 401, 403].includes(e?.response?.status)) &&
          readSession()?.Token === old?.Token
        )
          saveSession(null);
        throw e;
      }
    })().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}
client.interceptors.request.use((c) => {
  const s = readSession();
  if (s) c.headers.set("Authorization", `Bearer ${s.Token}`);
  return c;
});
client.interceptors.response.use((r) => {
  if (r.data?.ResultCode === 401)
    return Promise.reject(
      new AxiosError(
        r.data.ResultMsg || "登录过期",
        "401",
        r.config,
        r.request,
        { ...r, status: 401 },
      ),
    );
  return r;
});
client.interceptors.response.use(
  (r) => r,
  async (error) => {
    const c = error.config;
    const authRoute =
      /\/Login\/(UserLogin|UserRegister|RefreshToken|SendVerificationCode|VerifyEmailCodeAndChangePassWord)/.test(
        c?.url || "",
      );
    if (
      error.response?.status === 401 &&
      c &&
      !c._retried &&
      !authRoute &&
      readSession()
    ) {
      c._retried = true;
      const sent = String(c.headers?.Authorization || "").replace(
        /^Bearer /i,
        "",
      );
      const current = readSession()!;
      const token =
        current.Token !== sent ? current.Token : await refreshSession();
      c.headers.Authorization = `Bearer ${token}`;
      return client(c);
    }
    throw error;
  },
);
export async function post<T = any>(
  url: string,
  data: any = {},
  allowNull = false,
) {
  const r = await client.post<Envelope<T>>(url, data);
  return unwrap(r.data, allowNull);
}
export function errorText(e: any) {
  return e?.response?.data?.ResultMsg || e?.message || "请求失败，请稍后重试";
}
export async function getBlob(url: string, config: AxiosRequestConfig = {}) {
  const r = await client.get<Blob>(url, { ...config, responseType: "blob" });
  if (r.data.size < 1024 * 1024) {
    try {
      const parsed = JSON.parse(await r.data.text());
      if (typeof parsed.ResultCode === "number") {
        unwrap(parsed);
        throw new Error("接口未返回文件");
      }
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
    }
  }
  return r;
}
