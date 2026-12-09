import { useState } from "react";
import {
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
} from "antd";
import { Link } from "react-router-dom";
import { post } from "../api";
import { Item, queryUrl } from "../model";
import { LoadState, Page, Pager, RichText, useLoad, useTask } from "../ui";
export function Approvals() {
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(""),
    [decision, setDecision] = useState<{ id: string; status: string } | null>(
      null,
    ),
    [comments, setComments] = useState("");
  const task = useTask();
  const load = useLoad<Item[]>(
    () =>
      post("/Approve/GetApproveModVersionPageList", {
        Skip: (page - 1) * 20,
        Take: 20,
        Search: search,
      }),
    [page, search],
  );
  return (
    <Page title="Mod 版本审核">
      <Input.Search
        placeholder="搜索待审 Mod"
        enterButton="搜索"
        allowClear
        onSearch={(v) => {
          setSearch(v);
          setPage(1);
        }}
      />
      <LoadState {...load}>
        <Table
          rowKey={(r) =>
            r.Id || r.ApproveId || r.VersionId || r.ModVersion?.VersionId
          }
          dataSource={load.data || []}
          pagination={false}
          scroll={{ x: 750 }}
          columns={[
            {
              title: "Mod",
              render: (_, r: Item) => (
                <Link
                  to={queryUrl("/modDetail", {
                    ModId: r.ModVersion?.ModId || r.ModVersion?.Mod?.ModId,
                  })}
                >
                  {r.ModVersion?.Mod?.Name || "查看详情"}
                </Link>
              ),
            },
            {
              title: "版本",
              render: (_, r: Item) => r.ModVersion?.VersionNumber,
            },
            {
              title: "描述",
              render: (_, r: Item) => (
                <RichText text={r.ModVersion?.Description} />
              ),
            },
            { title: "时间", dataIndex: "CreatedAt" },
            {
              title: "操作",
              render: (_, r: Item) => (
                <Space>
                  <Button
                    onClick={() => {
                      setDecision({
                        id: r.VersionId || r.ModVersion?.VersionId,
                        status: "20",
                      });
                      setComments("通过");
                    }}
                  >
                    通过
                  </Button>
                  <Button
                    danger
                    onClick={() => {
                      setDecision({
                        id: r.VersionId || r.ModVersion?.VersionId,
                        status: "10",
                      });
                      setComments("驳回");
                    }}
                  >
                    驳回
                  </Button>
                </Space>
              ),
            },
          ]}
        />
        <Pager
          page={page}
          size={20}
          count={load.data?.length || 0}
          onChange={setPage}
        />
      </LoadState>
      <Modal
        open={!!decision}
        title={decision?.status === "20" ? "确认通过审核" : "驳回版本"}
        confirmLoading={task.busy}
        onCancel={() => setDecision(null)}
        onOk={() =>
          task.run(async () => {
            if (!decision?.id) throw new Error("缺少版本编号");
            await post("/Approve/ApproveMod", {
              VersionId: decision.id,
              Status: decision.status,
              Comments: comments,
            });
            setDecision(null);
            load.reload();
          }, "审核已提交")
        }
      >
        <Input.TextArea
          aria-label="审核意见"
          value={comments}
          onChange={(e) => setComments(e.target.value)}
          placeholder="审核意见"
        />
      </Modal>
    </Page>
  );
}
const roles = [
  { value: "45166589-67eb-4012-abcc-817a0fa12c0e", label: "Developer" },
  { value: "b156c735-fe7b-421a-4764-78867798ef42", label: "Auditors" },
  { value: "74c3d1d8-d156-4314-bfea-a3162c014117", label: "ModDev" },
];
export function Roles() {
  const [page, setPage] = useState(1),
    [mail, setMail] = useState(""),
    [role, setRole] = useState<string>(),
    [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const task = useTask();
  const load = useLoad<Item[]>(
    () =>
      post("/User/GetAllUserRole", {
        Skip: (page - 1) * 20,
        Take: 20,
        Mail: mail,
        RoleId: role || "",
      }),
    [page, mail, role],
  );
  return (
    <Page
      title="角色授权管理"
      extra={
        <Button type="primary" onClick={() => setOpen(true)}>
          添加用户角色
        </Button>
      }
    >
      <Input.Search
        placeholder="按用户邮箱搜索"
        enterButton="搜索"
        onSearch={(v) => {
          setMail(v);
          setPage(1);
        }}
      />
      <Select
        aria-label="角色筛选"
        placeholder="筛选角色"
        allowClear
        options={roles}
        onChange={(v) => {
          setRole(v);
          setPage(1);
        }}
      />
      <LoadState {...load}>
        <Table
          rowKey="Id"
          dataSource={load.data || []}
          pagination={false}
          columns={[
            {
              title: "用户邮箱",
              render: (_, r: Item) => r.UserEntity?.Mail || r.UserId,
            },
            {
              title: "角色",
              render: (_, r: Item) => (
                <Tag>
                  {r.RoleEntity?.RoleName ||
                    roles.find((x) => x.value === r.RoleId)?.label ||
                    r.RoleId}
                </Tag>
              ),
            },
            {
              title: "操作",
              render: (_, r: Item) => (
                <Popconfirm
                  title="确认移除此角色授权？"
                  onConfirm={() =>
                    task.run(async () => {
                      await post("/User/DeleteUserRole", { Id: r.Id });
                      load.reload();
                    }, "授权已删除")
                  }
                >
                  <Button danger disabled={task.busy}>
                    删除
                  </Button>
                </Popconfirm>
              ),
            },
          ]}
        />
        <Pager
          page={page}
          size={20}
          count={load.data?.length || 0}
          onChange={setPage}
        />
      </LoadState>
      <Modal
        title="添加用户角色"
        open={open}
        onCancel={() => setOpen(false)}
        confirmLoading={task.busy}
        onOk={() => form.submit()}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(v) =>
            task.run(async () => {
              await post("/User/AddUserRole", v);
              setOpen(false);
              form.resetFields();
              load.reload();
            }, "角色已添加")
          }
        >
          <Form.Item
            name="UserId"
            label="用户邮箱"
            rules={[
              { required: true },
              { type: "email", message: "请输入用户邮箱" },
            ]}
          >
            <Input />
          </Form.Item>
          <Form.Item
            name="RoleId"
            label="授权角色"
            rules={[{ required: true, message: "请选择角色" }]}
          >
            <Select options={roles} />
          </Form.Item>
        </Form>
      </Modal>
    </Page>
  );
}
