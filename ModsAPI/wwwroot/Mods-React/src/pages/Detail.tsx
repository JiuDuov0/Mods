import { useEffect, useRef, useState } from "react";
import {
  Alert,
  App,
  Button,
  Descriptions,
  Flex,
  Image,
  Input,
  Modal,
  Progress,
  Rate,
  Space,
  Table,
  Tag,
  Typography,
} from "antd";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { getBlob, post, errorText } from "../api";
import { Item, queryUrl, safeUrl } from "../model";
import { useStateContext } from "../state";
import { clearDownload, downloadFile, hasDownload } from "../download";
import { LoadState, Page, RichText, useLoad, useTask } from "../ui";
export default function Detail() {
  const [params] = useSearchParams(),
    id = params.get("ModId") || "";
  const { session, game } = useStateContext(),
    nav = useNavigate(),
    { message } = App.useApp();
  const load = useLoad<Item>(
    () =>
      id
        ? post("/Mod/ModDetail", { ModId: id })
        : Promise.reject(new Error("缺少 ModId")),
    [id, session?.Mail],
  );
  const point = useLoad<Item | null>(
    () =>
      session
        ? post("/Mod/GetModPointByModId", { ModId: id }, true)
        : Promise.resolve(null),
    [id, session?.Mail],
  );
  const [rating, setRating] = useState(0),
    [ratingOpen, setRatingOpen] = useState(false),
    [preview, setPreview] = useState<string | null>(null);
  const [down, setDown] = useState(""),
    [percent, setPercent] = useState(0),
    [paused, setPaused] = useState<string[]>([]);
  const abort = useRef<AbortController | null>(null);
  const task = useTask();
  useEffect(
    () => () => {
      abort.current?.abort();
    },
    [id],
  );
  useEffect(() => {
    let live = true;
    Promise.all(
      (load.data?.ModVersionEntities || []).map(async (v: Item) =>
        (await hasDownload(v.FilesId)) ? v.FilesId : null,
      ),
    ).then((ids) => {
      if (live) setPaused(ids.filter(Boolean));
    });
    return () => {
      live = false;
    };
  }, [load.data]);
  async function download(v: Item, restart = false) {
    if (abort.current) return;
    const controller = new AbortController();
    abort.current = controller;
    setDown(v.FilesId);
    setPercent(0);
    try {
      if (restart) await clearDownload(v.FilesId);
      await downloadFile(
        v.FilesId,
        `${load.data?.Name || "mod"}-${v.VersionNumber}${v.Files?.FilesType || ".zip"}`,
        controller.signal,
        setPercent,
      );
      setPaused((a) => a.filter((x) => x !== v.FilesId));
      message.success("下载完成");
    } catch (e) {
      setPaused((a) => Array.from(new Set([...a, v.FilesId])));
      if (controller.signal.aborted) message.info("已暂停；可继续下载");
      else message.error(errorText(e));
    } finally {
      abort.current = null;
      setDown("");
    }
  }
  async function showPreview(v: Item) {
    await task.run(async () => {
      const r = await getBlob("/Files/DownloadFileGet", {
        params: { fileId: v.FilesId, noCount: true },
      });
      const s = await r.data.text();
      try {
        setPreview(JSON.stringify(JSON.parse(s), null, 2));
      } catch {
        setPreview(s);
      }
    });
  }
  const m = load.data;
  return (
    <Page
      title={m?.Name || "Mod 详情"}
      extra={<Button onClick={() => nav(-1)}>返回</Button>}
    >
      <LoadState {...load}>
        {m && (
          <>
            <section className="detail-hero" aria-label="Mod 概览">
              {safeUrl(m.PicUrl) && (
                <Image
                  src={safeUrl(m.PicUrl)}
                  alt={m.Name}
                  width="100%"
                  classNames={{
                    root: "detail-cover",
                    image: "detail-cover-image",
                  }}
                  referrerPolicy="no-referrer"
                />
              )}
              <div className="detail-overview">
                <Descriptions
                  column={{ xs: 1, sm: 2, lg: 4 }}
                  items={[
                    {
                      key: "author",
                      label: "作者",
                      children: (
                        <Link
                          to={queryUrl("/profile", { UserId: m.CreatorUserId })}
                        >
                          {m.CreatorEntity?.NickName ||
                            m.CreatorNickName ||
                            "未知"}
                        </Link>
                      ),
                    },
                    {
                      key: "count",
                      label: "下载",
                      children: m.DownloadCount || 0,
                    },
                    { key: "time", label: "创建时间", children: m.CreatedAt },
                    {
                      key: "rate",
                      label: "平均评分",
                      children: (
                        <Rate disabled allowHalf value={m.AVGPoint || 0} />
                      ),
                    },
                  ]}
                />
                <div className="detail-overview-footer">
                  <Space wrap size={[8, 8]} className="detail-tags">
                    {(m.ModTypeEntities || []).map((t: Item, i: number) => (
                      <Tag key={i}>{t.Types?.TypeName || t.TypeName}</Tag>
                    ))}
                  </Space>
                  <Space wrap className="detail-actions">
                    {safeUrl(m.VideoUrl) && (
                      <Typography.Link
                        href={safeUrl(m.VideoUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        观看介绍视频
                      </Typography.Link>
                    )}
                    <Button
                      type="primary"
                      loading={task.busy}
                      onClick={() => {
                        if (!session) {
                          nav("/");
                          return;
                        }
                        task.run(
                          async () => {
                            await post(
                              m.IsMySubscribe
                                ? "/User/UserUnsubscribeMod"
                                : "/User/ModSubscribe",
                              { ModId: id },
                            );
                            load.reload();
                          },
                          m.IsMySubscribe ? "已取消订阅" : "订阅成功",
                        );
                      }}
                    >
                      {m.IsMySubscribe ? "取消订阅" : "订阅"}
                    </Button>
                    <Button
                      onClick={() => {
                        if (!session) {
                          nav("/");
                          return;
                        }
                        setRating(point.data?.Point || 0);
                        setRatingOpen(true);
                      }}
                    >
                      评分
                    </Button>
                  </Space>
                </div>
              </div>
            </section>
            <Typography.Title level={4}>Mod 描述</Typography.Title>
            <RichText text={m.Description} />
            {!!m.ModDependenceEntities?.length && (
              <>
                <Typography.Title level={4}>前置依赖</Typography.Title>
                <Space direction="vertical">
                  {m.ModDependenceEntities.map((d: Item, i: number) =>
                    d.DependenceModVersion ? (
                      <Link
                        key={i}
                        to={queryUrl("/modDetail", {
                          ModId: d.DependenceModVersion.ModId,
                        })}
                      >
                        {d.DependenceModVersion.Mod?.Name || "依赖 Mod"} ·{" "}
                        {d.DependenceModVersion.VersionNumber}
                      </Link>
                    ) : (
                      <Typography.Link
                        key={i}
                        href={safeUrl(d.ModIOURL)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {d.ModIOURL || "未提供依赖信息"}
                      </Typography.Link>
                    ),
                  )}
                </Space>
              </>
            )}
            <Typography.Title level={4}>版本与下载</Typography.Title>
            {down && (
              <Flex vertical gap="small">
                <Progress percent={percent} />
                <Button onClick={() => abort.current?.abort()}>暂停下载</Button>
              </Flex>
            )}
            <Table
              rowKey="VersionId"
              dataSource={m.ModVersionEntities || []}
              scroll={{ x: 700 }}
              columns={[
                { title: "版本", dataIndex: "VersionNumber" },
                {
                  title: "描述",
                  render: (_, v: Item) => <RichText text={v.Description} />,
                },
                { title: "更新日期", dataIndex: "CreatedAt" },
                {
                  title: "文件",
                  render: (_, v: Item) => (
                    <Space wrap>
                      <Button
                        disabled={!v.FilesId || !!down}
                        loading={down === v.FilesId}
                        onClick={() => download(v)}
                      >
                        {paused.includes(v.FilesId) ? "继续下载" : "下载"}
                      </Button>
                      {paused.includes(v.FilesId) && (
                        <Button
                          disabled={!!down}
                          onClick={() => download(v, true)}
                        >
                          重新开始
                        </Button>
                      )}
                      {(m.GameId === "drgchcode" ||
                        game?.GameId === "drgchcode") && (
                        <Button
                          disabled={!v.FilesId}
                          loading={task.busy}
                          onClick={() => showPreview(v)}
                        >
                          预览代码
                        </Button>
                      )}
                    </Space>
                  ),
                },
              ]}
              pagination={false}
            />
          </>
        )}
      </LoadState>
      <Modal
        title="我的评分"
        open={ratingOpen}
        confirmLoading={task.busy}
        onCancel={() => setRatingOpen(false)}
        onOk={() =>
          task.run(async () => {
            if (!rating) throw new Error("请选择评分");
            await post(
              point.data ? "/Mod/UpdateModPoint" : "/Mod/AddModPoint",
              point.data
                ? {
                    ModPointId: point.data.ModPointId,
                    UserId: point.data.UserId,
                    ModId: id,
                    Point: rating,
                  }
                : { ModId: id, Point: rating },
            );
            setRatingOpen(false);
            point.reload();
            load.reload();
          }, "评分已保存")
        }
      >
        <Rate value={rating} onChange={setRating} />
      </Modal>
      <Modal
        title="代码预览"
        open={preview !== null}
        onCancel={() => setPreview(null)}
        footer={
          <Button
            onClick={() =>
              task.run(
                () => navigator.clipboard.writeText(preview || ""),
                "已复制",
              )
            }
          >
            复制代码
          </Button>
        }
        width="80%"
      >
        <Input.TextArea
          readOnly
          value={preview || ""}
          autoSize={{ minRows: 15, maxRows: 28 }}
        />
      </Modal>
    </Page>
  );
}
