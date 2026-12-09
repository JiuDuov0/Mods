import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  Flex,
  Image,
  Input,
  Popconfirm,
  Rate,
  Row,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from "antd";
import { PictureOutlined } from "@ant-design/icons";
import { Link, useNavigate } from "react-router-dom";
import { errorText, post } from "../api";
import { Game, Item, queryUrl, safeUrl } from "../model";
import { useStateContext } from "../state";
import { LoadState, NoData, Page, Pager, useLoad, useTask } from "../ui";
export function Games() {
  const [page, setPage] = useState(1),
    [search, setSearch] = useState("");
  const { setGame } = useStateContext(),
    nav = useNavigate();
  const load = useLoad<Game[]>(
    () =>
      post("/Game/GetGamePageList", {
        Skip: (page - 1) * 12,
        Take: 12,
        Search: search,
      }),
    [page, search],
  );
  return (
    <Page title="选择游戏">
      <Input.Search
        placeholder="搜索游戏"
        allowClear
        enterButton="搜索"
        onSearch={(v) => {
          setSearch(v);
          setPage(1);
        }}
      />
      <LoadState {...load}>
        <Row gutter={[16, 16]}>
          {load.data?.map((g) => (
            <Col xs={24} sm={12} lg={8} key={g.GameId}>
              <Card
                title={g.GameName}
                cover={
                  safeUrl(g.Picture) ? (
                    <Image
                      src={safeUrl(g.Picture)}
                      alt={g.GameName}
                      preview={false}
                    />
                  ) : undefined
                }
                actions={[
                  <Button
                    type="primary"
                    onClick={() => {
                      setGame(g);
                      nav("/home");
                    }}
                  >
                    浏览 Mod
                  </Button>,
                ]}
              >
                <Typography.Text type="secondary">{g.GameId}</Typography.Text>
              </Card>
            </Col>
          ))}
        </Row>
        {!load.data?.length && <NoData />}
        <Pager
          page={page}
          size={12}
          count={load.data?.length || 0}
          onChange={setPage}
        />
      </LoadState>
    </Page>
  );
}
export function ModCards({
  items,
  mine = false,
  refresh,
}: {
  items: Item[];
  mine?: boolean;
  refresh: () => void;
}) {
  const { session } = useStateContext(),
    nav = useNavigate(),
    task = useTask();
  async function subscribe(m: Item) {
    if (!session) {
      nav("/");
      return;
    }
    await task.run(
      async () => {
        await post(
          m.IsMySubscribe ? "/User/UserUnsubscribeMod" : "/User/ModSubscribe",
          { ModId: m.ModId },
        );
        refresh();
      },
      m.IsMySubscribe ? "已取消订阅" : "订阅成功",
    );
  }
  return (
    <div className="mod-grid">
      {items.map((m) => (
        <Card className="mod-card" variant="borderless" key={m.ModId}>
          <div className="mod-card-content">
            <div className="mod-card-cover">
              <PictureOutlined aria-hidden="true" />
              {safeUrl(m.PicUrl) && (
                <img
                  src={safeUrl(m.PicUrl)}
                  alt={m.Name}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={(event) => {
                    event.currentTarget.style.display = "none";
                  }}
                />
              )}
            </div>
            <Link
              className="mod-card-title"
              to={queryUrl("/modDetail", { ModId: m.ModId })}
            >
              {m.Name}
            </Link>
            <div className="mod-card-meta">
              <Space wrap size={[0, 6]} className="mod-card-tags">
                {(m.ModTypeEntities || []).map((t: Item, i: number) => (
                  <Tag key={t.TypesId || i}>
                    {t.Types?.TypeName || t.TypeName || "标签"}
                  </Tag>
                ))}
              </Space>
              <Typography.Text type="secondary" className="mod-card-rating">
                <Rate disabled allowHalf value={m.AVGPoint || 0} />
              </Typography.Text>
              <Typography.Text type="secondary">
                下载 {m.DownloadCount || 0} 次
              </Typography.Text>
              {m.CreatorUserId && (
                <Typography.Text type="secondary">
                  <Link
                    className="mod-card-author"
                    to={queryUrl("/profile", { UserId: m.CreatorUserId })}
                  >
                    {m.CreatorNickName ||
                      m.CreatorEntity?.NickName ||
                      "查看作者"}
                  </Link>
                </Typography.Text>
              )}
            </div>
            <div className="mod-card-actions">
              {mine && (
                <Space wrap>
                  <Link to={queryUrl("/updateModInfo", { ModId: m.ModId })}>
                    编辑
                  </Link>
                  <Link to={queryUrl("/addNewVersion", { ModId: m.ModId })}>
                    新版本
                  </Link>
                  <Popconfirm
                    title="确认删除这个 Mod？"
                    onConfirm={() =>
                      task.run(async () => {
                        await post("/Mod/DeleteMod", { ModId: m.ModId });
                        refresh();
                      }, "已删除")
                    }
                  >
                    <Button danger disabled={task.busy}>
                      删除
                    </Button>
                  </Popconfirm>
                </Space>
              )}
              <Button
                className="mod-subscribe"
                block
                loading={task.busy}
                onClick={() => subscribe(m)}
              >
                {m.IsMySubscribe ? "取消订阅" : "订阅"}
              </Button>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}
export default function Catalog({
  mode = "home",
  authorId,
}: {
  mode?: "home" | "mine" | "subscriptions" | "author";
  authorId?: string;
}) {
  const { game, session } = useStateContext();
  const [search, setSearch] = useState(""),
    [revision, setRevision] = useState(0),
    [types, setTypes] = useState<string[]>([]);
  const tags = useLoad<Item[]>(
    () =>
      game
        ? post("/Mod/GetAllModTypes", { GameId: game.GameId })
        : Promise.resolve([]),
    [game?.GameId],
  );
  const route =
    mode === "mine"
      ? "/Mod/GetMyCreateMod"
      : mode === "subscriptions"
        ? "/User/UserAllSubscribeModPage"
        : mode === "author"
          ? "/Mod/GetModPageListByUserId"
          : "/Mod/ModListPage";
  if (!game)
    return (
      <Page title="先选择游戏">
        <Link to="/game">前往游戏列表</Link>
      </Page>
    );
  return (
    <Page
      title={
        mode === "mine"
          ? "我发布的 Mod"
          : mode === "subscriptions"
            ? "我的订阅"
            : mode === "author"
              ? "作者作品"
              : "探索 Mod"
      }
    >
      <div className="catalog-layout">
        <aside className="catalog-filter" aria-label="筛选 Mod">
          <Typography.Text strong className="catalog-filter-title">
            筛选 Mod
          </Typography.Text>
          <Input.Search
            className="catalog-filter-search"
            placeholder="搜索 Mod"
            allowClear
            enterButton="搜索"
            size="large"
            defaultValue={search}
            onSearch={setSearch}
          />
          <Select
            className="catalog-filter-types"
            mode="multiple"
            aria-label="Mod 类型"
            placeholder="筛选类型"
            allowClear
            value={types}
            loading={tags.loading}
            options={(tags.data || []).map((t) => ({
              value: t.TypesId,
              label: t.TypeName,
            }))}
            onChange={setTypes}
            size="large"
            style={{ width: "100%" }}
          />
          {tags.error && (
            <Alert
              className="catalog-filter-error"
              type="error"
              message={`标签加载失败：${tags.error}`}
              action={<Button onClick={tags.reload}>重试</Button>}
            />
          )}
        </aside>
        <div className="catalog-results">
          <CatalogResults
            key={JSON.stringify([
              route,
              game.GameId,
              authorId,
              session?.Mail,
              search,
              types,
              revision,
            ])}
            route={route}
            gameId={game.GameId}
            authorId={authorId}
            search={search}
            types={types}
            mine={mode === "mine"}
            refresh={() => setRevision((value) => value + 1)}
          />
        </div>
      </div>
    </Page>
  );
}

const PAGE_SIZE = 12;

function CatalogResults({
  route,
  gameId,
  authorId,
  search,
  types,
  mine,
  refresh,
}: {
  route: string;
  gameId: string;
  authorId?: string;
  search: string;
  types: string[];
  mine: boolean;
  refresh: () => void;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hasMore, setHasMore] = useState(true);
  const offset = useRef(0);
  const itemIds = useRef(new Set<string>());
  const busy = useRef(false);
  const more = useRef(true);
  const generation = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);

  const loadMore = useCallback(async () => {
    if (busy.current || !more.current) return;
    busy.current = true;
    const request = generation.current;
    setLoading(true);
    setError("");
    try {
      const data = await post<Item[]>(route, {
        Skip: offset.current,
        Take: PAGE_SIZE,
        Search: search,
        Types: types,
        GameId: gameId,
        ...(authorId ? { UserId: authorId } : {}),
      });
      if (request !== generation.current) return;
      const fresh = data.filter((item) => {
        if (itemIds.current.has(item.ModId)) return false;
        itemIds.current.add(item.ModId);
        return true;
      });
      offset.current += data.length;
      more.current = data.length === PAGE_SIZE && fresh.length > 0;
      setItems((previous) => [...previous, ...fresh]);
      setHasMore(more.current);
    } catch (e) {
      if (request === generation.current) setError(errorText(e));
    } finally {
      if (request === generation.current) {
        busy.current = false;
        setLoading(false);
      }
    }
  }, [route, gameId, authorId, search, types]);

  useEffect(() => {
    loadMore();
    return () => {
      generation.current++;
      busy.current = false;
    };
  }, [loadMore]);

  useEffect(() => {
    if (
      !sentinel.current ||
      loading ||
      error ||
      !hasMore ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { rootMargin: "400px 0px" },
    );
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [loadMore, items, loading, error, hasMore]);

  return (
    <>
      <ModCards items={items} mine={mine} refresh={refresh} />
      {!loading && !error && !items.length && <NoData />}
      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={<Button onClick={loadMore}>重试</Button>}
        />
      )}
      <div
        ref={sentinel}
        className="catalog-load-state"
        role="status"
        aria-live="polite"
      >
        {loading ? (
          <Spin tip="正在加载更多 Mod">
            <div className="catalog-loading" />
          </Spin>
        ) : !hasMore && items.length > 0 ? (
          <Typography.Text type="secondary">已加载全部 Mod</Typography.Text>
        ) : null}
      </div>
      {hasMore &&
        !loading &&
        !error &&
        typeof IntersectionObserver === "undefined" && (
          <Button onClick={loadMore}>加载更多</Button>
        )}
    </>
  );
}
