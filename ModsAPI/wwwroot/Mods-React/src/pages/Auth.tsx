import { App, Button, Form, Input, Space, Typography } from "antd";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { sha256 } from "js-sha256";
import { post } from "../api";
import { saveSession } from "../session";
import { Page, useTask } from "../ui";
export default function Auth({
  mode = "login",
}: {
  mode?: "login" | "register" | "reset";
}) {
  const [form] = Form.useForm();
  const { busy, run } = useTask();
  const nav = useNavigate(),
    location = useLocation();
  const { message } = App.useApp();
  const reset = mode === "reset",
    register = mode === "register";
  async function submit(v: any) {
    await run(async () => {
      if (reset) {
        await post("/Login/VerifyEmailCodeAndChangePassWord", {
          Mail: v.Mail,
          VerificationCode: v.Code,
          Password: sha256(v.Password),
        });
        saveSession(null);
        message.success("密码修改成功，请重新登录");
        nav("/");
        return;
      }
      const r = await post(
        register ? "/Login/UserRegister" : "/Login/UserLogin",
        {
          LoginAccount: v.Mail,
          Password: sha256(v.Password),
          ...(register ? { NickName: v.NickName } : {}),
        },
      );
      if (!r.Token) throw new Error("未取得登录凭据");
      saveSession({ ...r, Mail: v.Mail });
      message.success(register ? "注册成功" : "登录成功");
      const next = (location.state as any)?.from;
      nav(next && next !== "/" ? next : "/game", { replace: true });
    });
  }
  return (
    <Page title={reset ? "找回密码" : register ? "注册 ModCat" : "登录 ModCat"}>
      <Typography.Paragraph>
        使用 ModCat 账号管理订阅、发布 Mod 和查看个人资料。
      </Typography.Paragraph>
      <Form
        form={form}
        layout="vertical"
        onFinish={submit}
        requiredMark="optional"
      >
        <Form.Item
          name="Mail"
          label="邮箱"
          rules={[
            { required: true, message: "请输入邮箱" },
            { type: "email", message: "邮箱格式不正确" },
          ]}
        >
          <Input autoComplete="email" />
        </Form.Item>
        {register && (
          <Form.Item
            name="NickName"
            label="昵称"
            rules={[{ required: true, message: "请输入昵称" }, { max: 30 }]}
          >
            <Input maxLength={30} />
          </Form.Item>
        )}
        {reset && (
          <>
            <Button
              loading={busy}
              onClick={() =>
                run(async () => {
                  const v = await form.validateFields(["Mail"]);
                  await post("/Login/SendVerificationCode", { Mail: v.Mail });
                  message.success("验证码已发送，请检查邮箱");
                })
              }
            >
              发送验证码
            </Button>
            <Form.Item
              name="Code"
              label="验证码"
              rules={[
                { required: true, message: "请输入验证码" },
                { pattern: /^\d{6}$/, message: "请输入六位验证码" },
              ]}
            >
              <Input inputMode="numeric" maxLength={6} />
            </Form.Item>
          </>
        )}
        <Form.Item
          name="Password"
          label={reset ? "新密码" : "密码"}
          rules={[{ required: true, message: "请输入密码" }]}
        >
          <Input.Password
            autoComplete={
              mode === "login" ? "current-password" : "new-password"
            }
          />
        </Form.Item>
        {(reset || register) && (
          <Form.Item
            name="Confirm"
            label="确认密码"
            dependencies={["Password"]}
            rules={[
              { required: true, message: "请再次输入密码" },
              ({ getFieldValue }) => ({
                validator(_, v) {
                  return !v || getFieldValue("Password") === v
                    ? Promise.resolve()
                    : Promise.reject(new Error("两次密码不一致"));
                },
              }),
            ]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        )}
        <Button type="primary" htmlType="submit" loading={busy}>
          {reset ? "修改密码" : register ? "注册并登录" : "登录"}
        </Button>
      </Form>
      <Space wrap>
        <Link to="/">登录</Link>
        <Link to="/register">注册账号</Link>
        <Link to="/changePassword">忘记密码</Link>
        <Link to="/game">先浏览游戏</Link>
      </Space>
    </Page>
  );
}
