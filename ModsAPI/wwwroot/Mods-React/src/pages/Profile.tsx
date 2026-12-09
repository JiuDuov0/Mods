import { useEffect, useState } from "react";
import {
  App,
  Avatar,
  Button,
  Descriptions,
  Form,
  Input,
  Modal,
  Space,
  Typography,
} from "antd";
import { Link, useSearchParams } from "react-router-dom";
import { sha256 } from "js-sha256";
import { post } from "../api";
import { Item, safeUrl } from "../model";
import { saveSession, userId } from "../session";
import { useStateContext } from "../state";
import { LoadState, Page, useLoad, useTask } from "../ui";
import Catalog from "./Catalog";
export function PublicProfile() {
  const [p] = useSearchParams(),
    id = p.get("UserId") || "";
  const load = useLoad<Item>(
    () =>
      id
        ? post("/User/GetUserByUserIdPublic", { UserId: id })
        : Promise.reject(new Error("缺少用户编号")),
    [id],
  );
  return (
    <Page title="作者主页">
      <LoadState {...load}>
        {load.data && (
          <>
            <Space>
              <Avatar size={64} src={safeUrl(load.data.HeadPic)} />
              <Typography.Title level={4}>
                {load.data.NickName}
              </Typography.Title>
            </Space>
            <Descriptions
              items={[
                {
                  key: "created",
                  label: "加入时间",
                  children: load.data.CreatedAt,
                },
                {
                  key: "email",
                  label: "反馈邮箱",
                  children: load.data.FeedBackMail || "未公开",
                },
              ]}
            />
            <Catalog mode="author" authorId={id} />
          </>
        )}
      </LoadState>
    </Page>
  );
}
export default function Profile() {
  const { session } = useStateContext();
  const load = useLoad<Item>(
    () => post("/User/GetUserByUserId"),
    [session?.Mail],
  );
  const [form] = Form.useForm(),
    task = useTask();
  const [open, setOpen] = useState(false),
    [password, setPassword] = useState(""),
    [token, setToken] = useState("");
  useEffect(() => {
    if (load.data) {
      form.setFieldsValue(load.data);
      setToken(load.data.Token || "");
    }
  }, [load.data, form]);
  return (
    <Page title="个人资料">
      <LoadState {...load}>
        {load.data && (
          <>
            <Space>
              <Avatar size={64} src={safeUrl(load.data.HeadPic)} />
              <Typography.Text>{load.data.Mail}</Typography.Text>
              <Link to="/changePassword">修改密码</Link>
            </Space>
            <Form
              layout="vertical"
              form={form}
              onFinish={(v) =>
                task.run(async () => {
                  const id = userId();
                  if (!id) throw new Error("登录状态无效，请重新登录");
                  await post("/User/UpdateUserInfo", {
                    UserId: id,
                    NickName: v.NickName,
                    HeadPic: v.HeadPic || "",
                    FeedBackMail: v.FeedBackMail || "",
                  });
                  if (session)
                    saveSession({
                      ...session,
                      NickName: v.NickName,
                      HeadPic: v.HeadPic,
                    });
                  load.reload();
                }, "资料已保存")
              }
            >
              <Form.Item
                name="NickName"
                label="昵称"
                rules={[{ required: true, message: "请输入昵称" }, { max: 30 }]}
              >
                <Input maxLength={30} />
              </Form.Item>
              <Form.Item
                name="HeadPic"
                label="头像 URL"
                rules={[{ type: "url", message: "请输入有效网址" }]}
              >
                <Input />
              </Form.Item>
              <Form.Item
                name="FeedBackMail"
                label="反馈邮箱"
                rules={[{ type: "email", message: "请输入有效邮箱" }]}
              >
                <Input />
              </Form.Item>
              <Button type="primary" htmlType="submit" loading={task.busy}>
                保存资料
              </Button>
            </Form>
            <Typography.Title level={4}>客户端授权</Typography.Title>
            <Input.Password
              aria-label="客户端 Token"
              value={token}
              readOnly
              placeholder="尚未获取授权 Token"
            />
            <Space wrap>
              <Button onClick={() => setOpen(true)}>获取 Token</Button>
              <Button
                disabled={!token}
                onClick={() =>
                  task.run(() => navigator.clipboard.writeText(token), "已复制")
                }
              >
                复制 Token
              </Button>
              <Button
                disabled={!token}
                onClick={() => {
                  window.location.href = `mintcat://oauth/callback?platform=modcat&access_token=${encodeURIComponent(token)}`;
                }}
              >
                唤起 MintCat
              </Button>
              <Button onClick={load.reload}>刷新资料</Button>
            </Space>
          </>
        )}
      </LoadState>
      <Modal
        title="验证账号密码"
        open={open}
        onCancel={() => {
          setOpen(false);
          setPassword("");
        }}
        confirmLoading={task.busy}
        onOk={() =>
          task.run(async () => {
            if (!password) throw new Error("请输入密码");
            const r = await post("/Login/CreateToken", {
              LoginAccount: session?.Mail,
              Password: sha256(password),
            });
            if (!r.Token) throw new Error("未获取到 Token");
            setToken(r.Token);
            setPassword("");
            setOpen(false);
          }, "已获取 Token")
        }
      >
        <Input.Password
          aria-label="验证密码"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
        />
      </Modal>
    </Page>
  );
}
