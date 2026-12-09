import { get, set, del } from "idb-keyval";
import { API_BASE } from "./model";
import { getBlob } from "./api";
import { readSession } from "./session";
export interface Checkpoint {
  offset: number;
  total: number;
  etag: string;
  chunks: Blob[];
  name: string;
}
const key = (id: string) =>
  `modcat-download:${API_BASE}:${readSession()?.Mail || "guest"}:${id}`;
export async function clearDownload(id: string) {
  await del(key(id));
}
export async function hasDownload(id: string) {
  try {
    return !!(await get(key(id)));
  } catch {
    return false;
  }
}
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]/g, "_");
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function range(v: string | undefined) {
  const m = v?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
  return m ? { start: +m[1], end: +m[2], total: +m[3] } : null;
}
export async function downloadFile(
  id: string,
  name: string,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  const cacheKey = key(id);
  let checkpoint: Checkpoint | undefined;
  try {
    checkpoint = await get(cacheKey);
  } catch {
    /* Storage may be unavailable; full download still works. */
  }
  const initial = await getBlob("/Files/DownloadFileGet", {
    params: { fileId: id, noCount: !!checkpoint },
    headers: { Range: "bytes=0-0" },
    signal,
  });
  const firstRange = range(initial.headers["content-range"]);
  const etag = initial.headers.etag;
  if (initial.status === 200) {
    saveBlob(initial.data, name);
    await del(cacheKey).catch(() => {});
    progress(100);
    return;
  }
  if (!firstRange || !etag) {
    const full = await getBlob("/Files/DownloadFileGet", {
      params: { fileId: id, noCount: true },
      signal,
      onDownloadProgress: (e) => {
        if (e.total) progress(Math.floor((e.loaded / e.total) * 100));
      },
    });
    if (full.status !== 200) throw new Error("服务器未返回完整文件");
    saveBlob(full.data, name);
    await del(cacheKey).catch(() => {});
    progress(100);
    return;
  }
  if (
    !checkpoint ||
    checkpoint.etag !== etag ||
    checkpoint.total !== firstRange.total
  )
    checkpoint = { offset: 0, total: firstRange.total, etag, chunks: [], name };
  const cp = checkpoint;
  while (cp.offset < cp.total) {
    signal.throwIfAborted();
    const end = Math.min(cp.offset + 2 * 1024 * 1024 - 1, cp.total - 1);
    const r = await getBlob("/Files/DownloadFileGet", {
      params: { fileId: id, noCount: true },
      headers: { Range: `bytes=${cp.offset}-${end}` },
      signal,
    });
    const part = range(r.headers["content-range"]);
    if (
      r.status !== 206 ||
      !part ||
      part.start !== cp.offset ||
      part.end !== end ||
      part.total !== cp.total ||
      r.headers.etag !== cp.etag ||
      r.data.size !== end - cp.offset + 1
    )
      throw new Error("文件或分片响应发生变化，请重新开始下载");
    cp.chunks.push(r.data);
    cp.offset = end + 1;
    await set(cacheKey, cp).catch(() => {});
    progress(Math.floor((cp.offset / cp.total) * 100));
  }
  saveBlob(new Blob(cp.chunks), cp.name);
  await del(cacheKey).catch(() => {});
}
