import { lazy, Suspense, useEffect, useState } from "react";
import {
  App as AntApp,
  Avatar,
  Button,
  Card,
  Col,
  ConfigProvider,
  Drawer,
  Flex,
  Layout,
  Menu,
  Result,
  Row,
  Select,
  Space,
  Spin,
  Typography,
  theme,
} from "antd";
import { MenuOutlined } from "@ant-design/icons";
import zhCN from "antd/locale/zh_CN";
import {
  HashRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { StateProvider, useStateContext } from "./state";
import { roleAllowed, safeUrl } from "./model";
import Auth from "./pages/Auth";
const Catalog = lazy(() => import("./pages/Catalog"));
const Games = lazy(() =>
  import("./pages/Catalog").then((m) => ({ default: m.Games })),
);
const Detail = lazy(() => import("./pages/Detail"));
const Editor = lazy(() => import("./pages/Editor"));
const AddVersion = lazy(() =>
  import("./pages/Editor").then((m) => ({ default: m.AddVersion })),
);
const UploadVersion = lazy(() =>
  import("./pages/Editor").then((m) => ({ default: m.UploadVersion })),
);
const Profile = lazy(() => import("./pages/Profile"));
const PublicProfile = lazy(() =>
  import("./pages/Profile").then((m) => ({ default: m.PublicProfile })),
);
const Approvals = lazy(() =>
  import("./pages/Admin").then((m) => ({ default: m.Approvals })),
);
const Roles = lazy(() =>
  import("./pages/Admin").then((m) => ({ default: m.Roles })),
);
const Statistics = lazy(() => import("./pages/Statistics"));
const Mintcat = lazy(() => import("./pages/Mintcat"));
function Guard({
  roles,
  children,
}: {
  roles?: string[];
  children: React.ReactNode;
}) {
  const { session } = useStateContext(),
    location = useLocation();
  if (!session)
    return (
      <Navigate
        to="/"
        replace
        state={{ from: location.pathname + location.search }}
      />
    );
  if (roles && !roleAllowed(session.Role, roles))
    return (
      <Result
        status="403"
        title="没有访问权限"
        subTitle="此页面仅向相应角色开放。"
        extra={<Link to="/home">返回首页</Link>}
      />
    );
  return <>{children}</>;
}
function Shell({
  mode,
  setMode,
}: {
  mode: string;
  setMode: (v: string) => void;
}) {
  const { session, logout, game } = useStateContext(),
    nav = useNavigate(),
    location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const items = [
    { key: "/game", label: "游戏" },
    { key: "/home", label: "探索 Mod" },
    { key: "/downloadmintcat", label: "MintCat 客户端" },
    ...(session
      ? [
          { key: "/createMod", label: "发布 Mod" },
          { key: "/myCreateMods", label: "我的发布" },
          { key: "/mySubscribeMods", label: "我的订阅" },
          { key: "/myProfile", label: "个人资料" },
        ]
      : [{ key: "/", label: "登录" }]),
    ...(roleAllowed(session?.Role, ["Developer", "Auditors"])
      ? [{ key: "/approveModVersion", label: "审核" }]
      : []),
    ...(roleAllowed(session?.Role, ["Developer"])
      ? [
          { key: "/roleAuthorization", label: "角色管理" },
          { key: "/statistics", label: "统计" },
        ]
      : []),
  ];
  return (
    <Layout>
      <Layout.Header>
        <Flex align="center" gap="middle" style={{ height: "100%" }}>
          <Button
            aria-label="打开菜单"
            icon={<MenuOutlined />}
            onClick={() => setMenuOpen(true)}
          />
          <Link to="/home" className="shell-brand">
            ModCat
          </Link>
        </Flex>
      </Layout.Header>
      <Drawer
        title="菜单"
        placement="left"
        width="min(378px, 100vw)"
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
      >
        <Menu
          mode="inline"
          selectedKeys={[location.pathname]}
          items={items}
          onClick={({ key }) => {
            setMenuOpen(false);
            nav(key);
          }}
        />
        <div className="menu-settings">
          <Typography.Text strong>外观</Typography.Text>
          <Select
            aria-label="外观"
            value={mode}
            onChange={setMode}
            style={{ width: "100%" }}
            options={[
              { value: "system", label: "跟随系统" },
              { value: "light", label: "浅色" },
              { value: "dark", label: "深色" },
            ]}
          />
          {session && (
            <Space wrap>
              <Avatar src={safeUrl(session.HeadPic)} />
              <Typography.Text>
                {session.NickName || session.Mail}
              </Typography.Text>
              <Button
                onClick={() => {
                  logout();
                  setMenuOpen(false);
                  nav("/");
                }}
              >
                退出登录
              </Button>
            </Space>
          )}
        </div>
      </Drawer>
      <Layout.Content>
        <Row justify="center">
          <Col xs={24} lg={22} xxl={20}>
            <Suspense
              fallback={
                <Spin tip="正在加载页面">
                  <Card loading />
                </Spin>
              }
            >
              <Routes>
                <Route path="/" element={<Auth key="login" />} />
                <Route
                  path="/register"
                  element={<Auth key="register" mode="register" />}
                />
                <Route
                  path="/changePassword"
                  element={<Auth key="reset" mode="reset" />}
                />
                <Route path="/game" element={<Games />} />
                <Route
                  path="/home"
                  element={<Catalog key={`home-${game?.GameId}`} />}
                />
                <Route
                  path="/modDetail"
                  element={<Detail key={location.search} />}
                />
                <Route
                  path="/profile"
                  element={<PublicProfile key={location.search} />}
                />
                <Route
                  path="/myCreateMods"
                  element={
                    <Guard>
                      <Catalog key={`mine-${game?.GameId}`} mode="mine" />
                    </Guard>
                  }
                />
                <Route
                  path="/mySubscribeMods"
                  element={
                    <Guard>
                      <Catalog
                        key={`sub-${game?.GameId}`}
                        mode="subscriptions"
                      />
                    </Guard>
                  }
                />
                <Route
                  path="/createMod"
                  element={
                    <Guard>
                      <Editor key={`new-${game?.GameId}`} />
                    </Guard>
                  }
                />
                <Route
                  path="/updateModInfo"
                  element={
                    <Guard>
                      <Editor edit key={`edit-${location.search}`} />
                    </Guard>
                  }
                />
                <Route
                  path="/addNewVersion"
                  element={
                    <Guard>
                      <AddVersion />
                    </Guard>
                  }
                />
                <Route
                  path="/addVersionFile"
                  element={
                    <Guard>
                      <UploadVersion />
                    </Guard>
                  }
                />
                <Route
                  path="/myProfile"
                  element={
                    <Guard>
                      <Profile />
                    </Guard>
                  }
                />
                <Route
                  path="/approveModVersion"
                  element={
                    <Guard roles={["Developer", "Auditors"]}>
                      <Approvals />
                    </Guard>
                  }
                />
                <Route
                  path="/roleAuthorization"
                  element={
                    <Guard roles={["Developer"]}>
                      <Roles />
                    </Guard>
                  }
                />
                <Route
                  path="/statistics"
                  element={
                    <Guard roles={["Developer"]}>
                      <Statistics />
                    </Guard>
                  }
                />
                <Route path="/downloadmintcat" element={<Mintcat />} />
                <Route
                  path="*"
                  element={
                    <Result
                      status="404"
                      title="页面不存在"
                      extra={<Link to="/home">返回首页</Link>}
                    />
                  }
                />
              </Routes>
            </Suspense>
          </Col>
        </Row>
      </Layout.Content>
      <Layout.Footer>
        <Typography.Text type="secondary">
          ModCat · 游戏与 Mod 社区
        </Typography.Text>
      </Layout.Footer>
    </Layout>
  );
}
export default function App() {
  const [mode, setMode] = useState(
      () => localStorage.getItem("modcat.react.theme") || "system",
    ),
    [dark, setDark] = useState(
      () => matchMedia("(prefers-color-scheme: dark)").matches,
    );
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const fn = () => setDark(mq.matches);
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, []);
  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm:
          mode === "dark" || (mode === "system" && dark)
            ? theme.darkAlgorithm
            : theme.defaultAlgorithm,
      }}
    >
      <AntApp>
        <HashRouter>
          <StateProvider>
            <Shell
              mode={mode}
              setMode={(v) => {
                localStorage.setItem("modcat.react.theme", v);
                setMode(v);
              }}
            />
          </StateProvider>
        </HashRouter>
      </AntApp>
    </ConfigProvider>
  );
}
