import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  Flex,
  Input,
  Popconfirm,
  Rate,
  Row,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  theme,
} from "antd";
import { PictureOutlined } from "@ant-design/icons";
import { Link, useNavigate } from "react-router-dom";
import { errorText, post } from "../api";
import { Game, Item, queryUrl, safeUrl } from "../model";
import { useStateContext } from "../state";
import { NoData, Page, useLoad, useTask } from "../ui";
const PAGE_SIZE = 12;

export function Games() {
  const [search, setSearch] = useState("");
  return (
    <Page title="选择游戏">
      <Input.Search
        placeholder="搜索游戏"
        allowClear
        enterButton="搜索"
        onSearch={setSearch}
      />
      <GameResults key={search} search={search} />
    </Page>
  );
}

function GameResults({ search }: { search: string }) {
  const { setGame } = useStateContext(),
    nav = useNavigate();
  const [games, setGames] = useState<Game[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hasMore, setHasMore] = useState(true);
  const offset = useRef(0);
  const gameIds = useRef(new Set<string>());
  const busy = useRef(false);
  const more = useRef(true);
  const generation = useRef(0);
  const grid = useRef<HTMLDivElement>(null);

  const loadMore = useCallback(async () => {
    if (busy.current || !more.current) return;
    busy.current = true;
    const request = generation.current;
    setLoading(true);
    setError("");
    try {
      const data = await post<Game[]>("/Game/GetGamePageList", {
        Skip: offset.current,
        Take: PAGE_SIZE,
        Search: search,
      });
      if (request !== generation.current) return;
      const fresh = data.filter((game) => {
        if (gameIds.current.has(game.GameId)) return false;
        gameIds.current.add(game.GameId);
        return true;
      });
      offset.current += data.length;
      more.current = data.length === PAGE_SIZE && fresh.length > 0;
      setGames((previous) => [...previous, ...fresh]);
      setHasMore(more.current);
    } catch (e) {
      if (request === generation.current) setError(errorText(e));
    } finally {
      if (request === generation.current) {
        busy.current = false;
        setLoading(false);
      }
    }
  }, [search]);

  useEffect(() => {
    loadMore();
    return () => {
      generation.current++;
      busy.current = false;
    };
  }, [loadMore]);
  useNearEnd(grid, games.length, !loading && !error && hasMore, loadMore);

  return (
    <>
      <Row gutter={[16, 16]} ref={grid}>
        {games.map((g) => (
          <Col xs={24} sm={12} lg={8} key={g.GameId}>
            <Card
              className="game-card"
              title={g.GameName}
              cover={
                <div className="game-card-cover">
                  <PictureOutlined aria-hidden="true" />
                  {safeUrl(g.Picture) && (
                    <img
                      src={safeUrl(g.Picture)}
                      alt={g.GameName}
                      onError={(event) => {
                        event.currentTarget.style.display = "none";
                      }}
                    />
                  )}
                </div>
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
      {!loading && !error && !games.length && <NoData />}
      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={<Button onClick={loadMore}>重试</Button>}
        />
      )}
      <div className="catalog-load-state" role="status" aria-live="polite">
        {loading ? (
          <Spin tip="正在加载更多游戏">
            <div className="catalog-loading" />
          </Spin>
        ) : !hasMore && games.length > 0 ? (
          <Typography.Text type="secondary">已加载全部游戏</Typography.Text>
        ) : null}
      </div>
    </>
  );
}
export function ModCards({
  items,
  mine = false,
  refresh,
  gridRef,
}: {
  items: Item[];
  mine?: boolean;
  refresh: () => void;
  gridRef?: React.Ref<HTMLDivElement>;
}) {
  const { session } = useStateContext(),
    nav = useNavigate(),
    task = useTask();
  const { token } = theme.useToken();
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
    <div className="mod-grid" ref={gridRef}>
      {items.map((m) => (
        <Card
          className="mod-card"
          key={m.ModId}
          style={{
            background: token.colorFillAlter,
            borderColor: token.colorBorder,
          }}
        >
          <div className="mod-card-content">
            <Link
              className="mod-card-cover"
              to={queryUrl("/modDetail", { ModId: m.ModId })}
              aria-label={`查看 ${m.Name} 的详情`}
            >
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
            </Link>
            <Link
              className="mod-card-title"
              to={queryUrl("/modDetail", { ModId: m.ModId })}
            >
              {m.Name}
            </Link>
            <div className="mod-card-meta">
              <Space wrap size={[12, 8]} className="mod-card-tags">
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
  const grid = useRef<HTMLDivElement>(null);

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

  useNearEnd(grid, items.length, !loading && !error && hasMore, loadMore);

  return (
    <>
      <ModCards items={items} mine={mine} refresh={refresh} gridRef={grid} />
      {!loading && !error && !items.length && <NoData />}
      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={<Button onClick={loadMore}>重试</Button>}
        />
      )}
      <div className="catalog-load-state" role="status" aria-live="polite">
        {loading ? (
          <Spin tip="正在加载更多 Mod">
            <div className="catalog-loading" />
          </Spin>
        ) : !hasMore && items.length > 0 ? (
          <Typography.Text type="secondary">已加载全部 Mod</Typography.Text>
        ) : null}
      </div>
    </>
  );
}

function useNearEnd(
  grid: React.RefObject<HTMLDivElement | null>,
  count: number,
  enabled: boolean,
  loadMore: () => void,
) {
  useEffect(() => {
    const element = grid.current;
    if (!element || !count || !enabled) return;
    let frame: number | null = null;
    const check = () => {
      frame = null;
      const cards = element.children;
      let rowTop = cards[cards.length - 1].getBoundingClientRect().top;
      for (let i = cards.length - 2; i >= 0; i--) {
        const top = cards[i].getBoundingClientRect().top;
        if (top < rowTop - 1) {
          rowTop = top;
          break;
        }
      }
      if (rowTop < window.innerHeight) loadMore();
    };
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(check);
    };
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(schedule);
    observer?.observe(element);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [grid, count, enabled, loadMore]);
}
