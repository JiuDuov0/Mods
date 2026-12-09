import { useState } from "react";
import { Button, DatePicker, Form, InputNumber, Table, Tabs } from "antd";
import dayjs from "dayjs";
import ReactECharts from "echarts-for-react";
import { post } from "../api";
import { LoadState, Page, useLoad } from "../ui";
export default function Statistics() {
  const [range, setRange] = useState({
    start: dayjs().subtract(6, "day").format("YYYY-MM-DD"),
    end: dayjs().format("YYYY-MM-DD"),
    days: 7,
  });
  const load = useLoad<Record<string, number>[]>(
    () =>
      Promise.all([
        post("/Statistics/GetDailyLoginCount", {
          start: range.start,
          end: range.end,
        }),
        post("/Statistics/GetDailyLostUserCount", { days: range.days }),
        post("/Statistics/GetApiRequestCounts", {
          start: range.start,
          end: range.end,
        }),
      ]),
    [range],
  );
  return (
    <Page title="数据统计">
      <Form
        layout="inline"
        initialValues={{
          dates: [dayjs(range.start), dayjs(range.end)],
          days: 7,
        }}
        onFinish={(v) =>
          setRange({
            start: v.dates[0].format("YYYY-MM-DD"),
            end: v.dates[1].format("YYYY-MM-DD"),
            days: v.days,
          })
        }
      >
        <Form.Item
          name="dates"
          label="日期范围"
          rules={[{ required: true, message: "请选择日期" }]}
        >
          <DatePicker.RangePicker allowClear={false} />
        </Form.Item>
        <Form.Item
          name="days"
          label="流失统计天数"
          rules={[{ required: true }]}
        >
          <InputNumber min={1} max={30} />
        </Form.Item>
        <Button htmlType="submit" type="primary">
          查询
        </Button>
      </Form>
      <LoadState {...load}>
        <Tabs
          items={["每日活跃用户", "累计流失用户", "接口请求次数"].map(
            (label, i) => {
              const data = Object.entries(load.data?.[i] || {}).map(
                ([name, count]) => ({ name, count }),
              );
              return {
                key: String(i),
                label,
                children: (
                  <>
                    <ReactECharts
                      option={{
                        tooltip: { trigger: "axis" },
                        xAxis: {
                          type: "category",
                          data: data.map((d) => d.name),
                        },
                        yAxis: { type: "value" },
                        dataZoom: [{ type: "inside" }, { type: "slider" }],
                        series: [
                          {
                            type: i === 2 ? "bar" : "line",
                            data: data.map((d) => d.count),
                          },
                        ],
                      }}
                    />
                    <Table
                      rowKey="name"
                      dataSource={data}
                      columns={[
                        { title: i === 2 ? "接口" : "日期", dataIndex: "name" },
                        {
                          title: "数量",
                          dataIndex: "count",
                          sorter: (a, b) => a.count - b.count,
                        },
                      ]}
                      pagination={{ pageSize: 10 }}
                    />
                  </>
                ),
              };
            },
          )}
        />
      </LoadState>
    </Page>
  );
}
