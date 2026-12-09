import React, { Component, ErrorInfo } from "react";
import ReactDOM from "react-dom/client";
import { Button, Result } from "antd";
import "antd/dist/reset.css";
import "./styles.css";
import "dayjs/locale/zh-cn";
import App from "./App";
class Boundary extends Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(_error: Error, _info: ErrorInfo) {}
  render() {
    return this.state.failed ? (
      <Result
        status="error"
        title="页面加载失败"
        subTitle="请刷新重试；若仍失败，请联系管理员。"
        extra={<Button onClick={() => location.reload()}>刷新</Button>}
      />
    ) : (
      this.props.children
    );
  }
}
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Boundary>
      <App />
    </Boundary>
  </React.StrictMode>,
);
