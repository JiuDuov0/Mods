import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Empty,
  Flex,
  Pagination,
  Spin,
  Typography,
} from "antd";
import DOMPurify from "dompurify";
import { errorText } from "./api";
export function useTask() {
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function run<T>(work: () => Promise<T>, success?: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await work();
      if (success) message.success(success);
      return result;
    } catch (e) {
      message.error(errorText(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, run };
}
export function useLoad<T>(fn: () => Promise<T>, deps: any[]) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const id = ++seq.current;
    setLoading(true);
    setData(null);
    setError("");
    fn()
      .then((v) => {
        if (seq.current === id) setData(v);
      })
      .catch((e) => {
        if (seq.current === id) setError(errorText(e));
      })
      .finally(() => {
        if (seq.current === id) setLoading(false);
      });
    return () => {
      seq.current++;
    };
  }, [...deps, tick]);
  return {
    data,
    setData,
    error,
    loading,
    reload: useCallback(() => setTick((x) => x + 1), []),
  };
}
export function LoadState({
  loading,
  error,
  reload,
  children,
}: {
  loading: boolean;
  error: string;
  reload: () => void;
  children: React.ReactNode;
}) {
  if (loading)
    return (
      <Spin tip="正在加载">
        <Card loading />
      </Spin>
    );
  if (error)
    return (
      <Alert
        type="error"
        showIcon
        message={error}
        action={<Button onClick={reload}>重试</Button>}
      />
    );
  return <>{children}</>;
}
export function Page({
  title,
  extra,
  children,
}: {
  title: string;
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card
      title={<Typography.Title level={3}>{title}</Typography.Title>}
      extra={extra}
    >
      <Flex vertical gap="large">
        {children}
      </Flex>
    </Card>
  );
}
export function RichText({ text }: { text?: string }) {
  const cleaned = DOMPurify.sanitize((text || "").replace(/\n/g, "<br>"), {
    ALLOWED_TAGS: [
      "p",
      "br",
      "b",
      "strong",
      "i",
      "em",
      "u",
      "ul",
      "ol",
      "li",
      "blockquote",
      "code",
      "pre",
      "h1",
      "h2",
      "h3",
      "h4",
      "a",
    ],
    ALLOWED_ATTR: ["href", "title"],
    ALLOW_DATA_ATTR: false,
  });
  return (
    <Typography>
      <div dangerouslySetInnerHTML={{ __html: cleaned }} />
    </Typography>
  );
}
export function Pager({
  page,
  size,
  count,
  onChange,
}: {
  page: number;
  size: number;
  count: number;
  onChange: (n: number) => void;
}) {
  return (
    <Flex gap="small" align="center" wrap>
      <Button disabled={page === 1} onClick={() => onChange(page - 1)}>
        上一页
      </Button>
      <Typography.Text>
        第 {page} 页 · 本页 {count} 条
      </Typography.Text>
      <Button disabled={count < size} onClick={() => onChange(page + 1)}>
        下一页
      </Button>
    </Flex>
  );
}
export function NoData() {
  return <Empty description="暂无数据" />;
}
