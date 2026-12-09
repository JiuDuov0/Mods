import { Button, Collapse, Space, Typography } from "antd";
import { post } from "../api";
import { MINTCAT_URL, safeUrl } from "../model";
import { Page, useTask } from "../ui";
export default function Mintcat() {
  const task = useTask();
  return (
    <Page title="MintCat 客户端">
      <Typography.Paragraph>
        MintCat 是虚幻引擎游戏的 Mod 管理器，可使用个人资料中的授权功能连接
        ModCat。
      </Typography.Paragraph>
      <Space wrap>
        <Button
          type="primary"
          href={safeUrl(MINTCAT_URL)}
          target="_blank"
          rel="noopener noreferrer"
        >
          下载最新版 MintCat
        </Button>
        <Button
          loading={task.busy}
          onClick={() =>
            task.run(
              () => post("/Login/Mintcat", {}),
              "服务器安装包已准备好，请点击下载链接",
            )
          }
        >
          更新服务器安装包
        </Button>
        <Typography.Link
          href="https://mintcat.v1st.net/"
          target="_blank"
          rel="noopener noreferrer"
        >
          官方网站
        </Typography.Link>
      </Space>
      <Collapse
        items={[
          {
            key: "install",
            label: "安装与卸载",
            children: (
              <Typography.Paragraph>
                下载官方安装程序并按提示安装。卸载时运行安装目录中的
                uninstall.exe，或使用系统的应用管理。
              </Typography.Paragraph>
            ),
          },
          {
            key: "new",
            label: "新用户：连接 mod.io",
            children: (
              <Typography.Paragraph>
                打开 MintCat 设置，通过“打开 mod.io”访问{" "}
                <Typography.Link
                  href="https://mod.io/me/access"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  mod.io 授权页面
                </Typography.Link>
                ，按客户端提示完成授权。
              </Typography.Paragraph>
            ),
          },
          {
            key: "old",
            label: "老用户：导入配置",
            children: (
              <Typography.Paragraph>
                首次启动可能检测到旧版 MINT 配置。确认导入前检查已有数据；若已有
                MintCat 配置且不希望覆盖，请取消导入。
              </Typography.Paragraph>
            ),
          },
        ]}
        defaultActiveKey={["install"]}
      />
    </Page>
  );
}
