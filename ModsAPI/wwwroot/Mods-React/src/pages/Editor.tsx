import { useEffect, useRef, useState } from "react";
import {
  Alert,
  App,
  Button,
  Form,
  Input,
  Popconfirm,
  Progress,
  Select,
  Space,
  Steps,
  Table,
  Typography,
  Upload,
} from "antd";
import { UploadOutlined } from "@ant-design/icons";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { client, post, unwrap } from "../api";
import { Item, queryUrl, safeUrl, roleAllowed } from "../model";
import { useStateContext } from "../state";
import { LoadState, Page, useLoad, useTask } from "../ui";
export function buildModPayload(
  v: Item,
  dependencies: Item[],
  gameId: string,
  id?: string,
) {
  const common = {
    Description: v.Description,
    VideoUrl: v.VideoUrl || "",
    PicUrl: v.PicUrl || "",
    GameId: gameId,
    ModTypeEntities: (v.Types || []).map((TypesId: string) => ({ TypesId })),
    ModDependenceEntities: dependencies.map((d) => ({
      ModDependenceId: d.ModDependenceId,
      ModId: id || d.ModId,
      DependenceModVersionId: d.DependenceModVersionId || null,
      ModIOURL: d.ModIOURL || null,
    })),
  };
  return id
    ? {
        ...common,
        ModId: id,
        GameIdmodio: v.GameIdmodio || "",
        ModIdmodio: v.ModIdmodio || "",
      }
    : {
        ...common,
        Name: v.Name,
        ModVersionEntities: [
          { VersionNumber: v.VersionNumber, Description: v.VersionDescription },
        ],
      };
}
const required = [{ required: true, message: "请填写此项" }];
function Dependencies({
  value,
  onChange,
  exclude,
}: {
  value: Item[];
  onChange: (v: Item[]) => void;
  exclude?: string;
}) {
  const [search, setSearch] = useState(""),
    [selected, setSelected] = useState(""),
    [version, setVersion] = useState(""),
    [url, setUrl] = useState("");
  const found = useLoad<Item[]>(
    () =>
      search
        ? post("/Mod/ModListPageSearch", { Skip: 0, Take: 100, Search: search })
        : Promise.resolve([]),
    [search],
  );
  const versions =
    found.data?.find((m) => m.ModId === selected)?.ModVersionEntities || [];
  const { message } = App.useApp();
  return (
    <>
      <Input.Search
        placeholder="搜索前置 Mod"
        enterButton="搜索依赖"
        onSearch={setSearch}
      />
      {found.error && <Alert type="error" message={found.error} />}
      <Select
        aria-label="依赖 Mod"
        placeholder="选择依赖 Mod"
        loading={found.loading}
        value={selected || undefined}
        onChange={(v) => {
          setSelected(v);
          setVersion("");
        }}
        options={(found.data || [])
          .filter((m) => m.ModId !== exclude)
          .map((m) => ({ value: m.ModId, label: m.Name }))}
      />
      <Select
        aria-label="依赖版本"
        placeholder="选择版本"
        value={version || undefined}
        onChange={setVersion}
        options={versions.map((v: Item) => ({
          value: v.VersionId,
          label: v.VersionNumber,
        }))}
      />
      <Button
        disabled={!version}
        onClick={() => {
          if (value.some((d) => d.DependenceModVersionId === version)) {
            message.warning("已添加该版本");
            return;
          }
          onChange([
            ...value,
            {
              ModId: selected,
              DependenceModVersionId: version,
              Label: `${found.data?.find((m) => m.ModId === selected)?.Name} · ${versions.find((v: Item) => v.VersionId === version)?.VersionNumber}`,
            },
          ]);
          setSelected("");
          setVersion("");
        }}
      >
        添加站内依赖
      </Button>
      <Input
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="或填写 mod.io 前置依赖链接"
      />
      <Button
        disabled={!url}
        onClick={() => {
          if (!safeUrl(url)) {
            message.error("请输入有效的 HTTP(S) 链接");
            return;
          }
          if (value.some((d) => d.ModIOURL === url)) return;
          onChange([...value, { ModIOURL: url, Label: url }]);
          setUrl("");
        }}
      >
        添加外部依赖
      </Button>
      <Table
        size="small"
        rowKey={(d) =>
          d.ModDependenceId || d.DependenceModVersionId || d.ModIOURL
        }
        dataSource={value}
        pagination={false}
        columns={[
          {
            title: "前置依赖",
            render: (_, d: Item) =>
              d.Label ||
              d.DependenceModVersion?.Mod?.Name ||
              d.ModIOURL ||
              d.DependenceModVersionId,
          },
          {
            title: "操作",
            render: (_, d: Item) => (
              <Button onClick={() => onChange(value.filter((x) => x !== d))}>
                移除
              </Button>
            ),
          },
        ]}
      />
    </>
  );
}
export default function Editor({ edit = false }: { edit?: boolean }) {
  const [params] = useSearchParams(),
    id = edit ? params.get("ModId") || "" : undefined;
  const { game } = useStateContext();
  const [form] = Form.useForm(),
    [deps, setDeps] = useState<Item[]>([]);
  const nav = useNavigate(),
    task = useTask();
  const detail = useLoad<Item | null>(
    () =>
      edit
        ? id
          ? post("/Mod/GetModDetailUpdate", { ModId: id })
          : Promise.reject(new Error("缺少 ModId"))
        : Promise.resolve(null),
    [id, edit],
  );
  const effectiveGame = detail.data?.GameId || game?.GameId || "";
  const tags = useLoad<Item[]>(
    () =>
      effectiveGame
        ? post("/Mod/GetAllModTypes", { GameId: effectiveGame })
        : Promise.resolve([]),
    [effectiveGame],
  );
  useEffect(() => {
    if (detail.data) {
      const d = detail.data;
      let bv = d.VideoUrl || "";
      if (bv.includes("bvid=")) {
        try {
          bv = new URL(bv, location.origin).searchParams.get("bvid") || "";
        } catch {
          bv = "";
        }
      }
      form.setFieldsValue({
        ...d,
        Description: (d.Description || "").replace(/<\/?br\s*\/?\s*>/gi, "\n"),
        Types: (d.ModTypeEntities || []).map(
          (t: Item) => t.TypesId || t.Types?.TypesId,
        ),
        VideoUrl: bv,
      });
      setDeps(d.ModDependenceEntities || []);
    }
  }, [detail.data, form]);
  if (!effectiveGame && !edit)
    return (
      <Page title="发布 Mod">
        <Link to="/game">请先选择游戏</Link>
      </Page>
    );
  return (
    <Page title={edit ? "编辑 Mod" : "发布新 Mod"}>
      <Steps
        current={0}
        items={[
          { title: edit ? "修改信息" : "填写信息" },
          { title: "上传版本文件" },
        ]}
      />
      <LoadState {...detail}>
        <Form
          layout="vertical"
          form={form}
          onFinish={(v) =>
            task.run(
              async () => {
                const result = await post(
                  edit ? "/Mod/UpdateModInfo" : "/Mod/CreateMod",
                  buildModPayload(v, deps, effectiveGame, id),
                );
                if (edit) {
                  nav("/myCreateMods");
                  return;
                }
                const versionId = result.ModVersionEntities?.[0]?.VersionId;
                if (!versionId)
                  throw new Error(
                    "已提交，但服务器未返回版本编号，请在我发布的 Mod 中查看",
                  );
                nav(queryUrl("/addVersionFile", { VersionId: versionId }));
              },
              edit ? "修改成功" : "Mod 已创建",
            )
          }
          initialValues={{ Types: [] }}
        >
          <Form.Item
            name="Name"
            label="Mod 名称"
            rules={edit ? [] : [...required, { max: 50 }]}
          >
            <Input maxLength={50} disabled={edit} />
          </Form.Item>
          <Form.Item name="Description" label="Mod 描述" rules={required}>
            <Input.TextArea autoSize={{ minRows: 5, maxRows: 15 }} />
          </Form.Item>
          <Form.Item
            name="VideoUrl"
            label="Bilibili 视频 BV 号"
            rules={[
              {
                pattern: /^BV[a-zA-Z0-9]+$/,
                message: "请输入 BV 号，不是完整网址",
              },
            ]}
          >
            <Input placeholder="可选，例如 BV…" />
          </Form.Item>
          <Form.Item
            name="PicUrl"
            label="封面图片 URL"
            rules={[{ type: "url", message: "请输入有效网址" }, { max: 200 }]}
          >
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item
            name="Types"
            label="Mod 类型"
            rules={[
              {
                required: true,
                type: "array",
                min: 1,
                message: "至少选择一个类型",
              },
            ]}
          >
            <Select
              mode="multiple"
              loading={tags.loading}
              options={(tags.data || []).map((t) => ({
                value: t.TypesId,
                label: t.TypeName,
              }))}
            />
          </Form.Item>
          {tags.error && (
            <Alert
              type="error"
              message={tags.error}
              action={<Button onClick={tags.reload}>重新加载类型</Button>}
            />
          )}
          <Typography.Title level={4}>前置依赖</Typography.Title>
          <Space direction="vertical" size="middle">
            <Dependencies value={deps} onChange={setDeps} exclude={id} />
          </Space>
          {!edit && (
            <>
              <Form.Item
                name="VersionNumber"
                label="初始版本号"
                rules={[...required, { max: 10 }]}
              >
                <Input maxLength={10} />
              </Form.Item>
              <Form.Item
                name="VersionDescription"
                label="版本描述"
                rules={required}
              >
                <Input.TextArea rows={4} />
              </Form.Item>
            </>
          )}
          {edit && effectiveGame === "drg" && (
            <>
              <Form.Item name="GameIdmodio" label="mod.io 游戏 ID">
                <Input />
              </Form.Item>
              <Form.Item name="ModIdmodio" label="mod.io Mod ID">
                <Input />
              </Form.Item>
            </>
          )}
          <Form.Item>
            <Button type="primary" htmlType="submit" loading={task.busy}>
              {edit ? "保存修改" : "创建并上传文件"}
            </Button>
          </Form.Item>
        </Form>
      </LoadState>
    </Page>
  );
}
export function AddVersion() {
  const [params] = useSearchParams(),
    id = params.get("ModId");
  const nav = useNavigate(),
    task = useTask();
  return (
    <Page title="添加新版本">
      {!id ? (
        <Alert type="error" message="缺少 ModId" />
      ) : (
        <Form
          layout="vertical"
          onFinish={(v) =>
            task.run(async () => {
              const r = await post("/Mod/ModAddVersion", { ModId: id, ...v });
              if (!r.VersionId) throw new Error("未返回版本编号");
              nav(queryUrl("/addVersionFile", { VersionId: r.VersionId }));
            }, "版本已添加")
          }
        >
          <Form.Item
            name="VersionNumber"
            label="版本号"
            rules={[...required, { max: 10 }]}
          >
            <Input maxLength={10} />
          </Form.Item>
          <Form.Item name="Description" label="版本描述" rules={required}>
            <Input.TextArea rows={5} />
          </Form.Item>
          <Button htmlType="submit" type="primary" loading={task.busy}>
            添加版本并上传文件
          </Button>
        </Form>
      )}
    </Page>
  );
}
export function UploadVersion() {
  const { session } = useStateContext();
  const maxMB = roleAllowed(session?.Role, ["Developer", "Auditors"]) ? 50 : 1;
  const [params] = useSearchParams(),
    version = params.get("VersionId");
  const [file, setFile] = useState<File | null>(null),
    [percent, setPercent] = useState(0);
  const task = useTask(),
    nav = useNavigate(),
    { message } = App.useApp();
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  return (
    <Page title="上传版本文件">
      <Steps
        current={1}
        items={[{ title: "填写信息" }, { title: "上传版本文件" }]}
      />
      {!version ? (
        <Alert type="error" message="缺少 VersionId" />
      ) : (
        <>
          <Typography.Paragraph>
            支持 ZIP、RAR、JSON、TXT，当前账号最大 {maxMB}{" "}
            MB。请选择当前版本对应的文件。
          </Typography.Paragraph>
          <Upload
            accept=".zip,.rar,.json,.txt"
            maxCount={1}
            disabled={task.busy}
            fileList={
              file
                ? [{ uid: "selected", name: file.name, status: undefined }]
                : []
            }
            beforeUpload={(f) => {
              if (!f.size) {
                message.error("不能上传空文件");
                return Upload.LIST_IGNORE;
              }
              if (!/\.(zip|rar|json|txt)$/i.test(f.name)) {
                message.error("不支持此文件格式");
                return Upload.LIST_IGNORE;
              }
              if (f.size > maxMB * 1024 * 1024) {
                message.error("当前账号文件不能超过 " + maxMB + " MB");
                return Upload.LIST_IGNORE;
              }
              setFile(f);
              return false;
            }}
            onRemove={() => {
              setFile(null);
              return true;
            }}
          >
            <Button icon={<UploadOutlined />}>选择文件</Button>
          </Upload>
          <Progress percent={percent} />
          <Space>
            <Button
              type="primary"
              disabled={!file}
              loading={task.busy}
              onClick={() =>
                task.run(async () => {
                  if (!file) return;
                  const body = new FormData();
                  body.append("VersionId", version);
                  body.append("file", file);
                  abort.current = new AbortController();
                  setPercent(0);
                  try {
                    const r = await client.post("/Files/UploadMod", body, {
                      timeout: 300000,
                      signal: abort.current.signal,
                      onUploadProgress: (e) => {
                        if (e.total)
                          setPercent(Math.round((e.loaded / e.total) * 100));
                      },
                    });
                    unwrap(r.data);
                    nav("/myCreateMods");
                  } finally {
                    abort.current = null;
                  }
                }, "上传成功")
              }
            >
              上传文件
            </Button>
            {task.busy && (
              <Button onClick={() => abort.current?.abort()}>取消上传</Button>
            )}
          </Space>
        </>
      )}
    </Page>
  );
}
