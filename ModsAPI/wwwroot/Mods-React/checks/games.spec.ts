import { expect, test, type Page } from "@playwright/test";

const headers = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
};
const games = Array.from({ length: 12 }, (_, i) => ({
  GameId: `g${i}`,
  GameName: i === 1 ? "名称较长的游戏".repeat(10) : `游戏 ${i}`,
  Picture:
    i === 0
      ? "http://127.0.0.1:4173/wide.svg"
      : i === 1
        ? "http://127.0.0.1:4173/square.svg"
        : i === 2
          ? "http://127.0.0.1:4173/missing.svg"
          : "",
}));

async function setup(page: Page) {
  const calls: { Skip: number; Search: string }[] = [];
  await page.route("**/wide.svg", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="200"><rect width="800" height="200" fill="blue"/></svg>',
    }),
  );
  await page.route("**/square.svg", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="red"/></svg>',
    }),
  );
  await page.route("**/missing.svg", (route) => route.fulfill({ status: 404 }));
  await page.route("https://modcat.top:8089/**", async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    const path = new URL(route.request().url()).pathname;
    let data: unknown = [];
    if (path.endsWith("/Game/GetGamePageList")) {
      const body = route.request().postDataJSON();
      calls.push(body);
      data = body.Search
        ? [games[0]]
        : body.Skip === 0
          ? games
          : [{ GameId: "next", GameName: "下一页游戏" }];
    }
    await route.fulfill({
      headers,
      json: { ResultCode: 200, ResultData: data },
    });
  });
  return calls;
}

for (const width of [240, 390, 768, 1440]) {
  test(`游戏封面及同排卡片在 ${width}px 等比例对齐`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await setup(page);
    await page.goto("/#/game");
    const cards = page.locator(".game-card");
    await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(12);
    await expect(cards.nth(0).locator("img")).toHaveJSProperty(
      "complete",
      true,
    );
    await expect(cards.nth(1).locator("img")).toHaveJSProperty(
      "complete",
      true,
    );
    await expect(cards.nth(2).locator("img")).toBeHidden();
    const layout = await page.evaluate(() => {
      const cards = [...document.querySelectorAll<HTMLElement>(".game-card")];
      const rect = (el: Element) => {
        const r = el.getBoundingClientRect();
        return { y: r.y, height: r.height, width: r.width, bottom: r.bottom };
      };
      return {
        scrollWidth: document.documentElement.scrollWidth,
        cards: cards.map((card) => ({
          card: rect(card),
          cover: rect(card.querySelector(".game-card-cover")!),
          button: rect(card.querySelector("button")!),
          fit: card.querySelector("img")
            ? getComputedStyle(card.querySelector("img")!).objectFit
            : null,
          overflow: [...card.querySelectorAll<HTMLElement>("*")].some(
            (el) =>
              el.getBoundingClientRect().right >
              card.getBoundingClientRect().right + 1,
          ),
        })),
      };
    });
    expect(layout.scrollWidth).toBeLessThanOrEqual(width + 1);
    const firstRow = layout.cards.filter(
      (card) => Math.abs(card.card.y - layout.cards[0].card.y) < 1,
    );
    expect(firstRow).toHaveLength(width < 576 ? 1 : width < 992 ? 2 : 3);
    for (const card of layout.cards) {
      expect(card.cover.width / card.cover.height).toBeCloseTo(16 / 9, 2);
      expect(card.overflow).toBe(false);
      if (card.fit) expect(card.fit).toBe("contain");
    }
    for (const card of firstRow) {
      expect(card.card.height).toBeCloseTo(firstRow[0].card.height, 0);
      expect(card.button.bottom).toBeCloseTo(firstRow[0].button.bottom, 0);
    }
  });
}

test("滚动自动加载游戏，搜索重置结果并可选择游戏", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  const calls = await setup(page);
  await page.goto("/#/game");
  await expect(page.locator(".game-card")).toHaveCount(12);
  expect(calls.map((call) => call.Skip)).toEqual([0]);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.getByText("下一页游戏")).toBeVisible();
  await expect(page.locator(".game-card")).toHaveCount(13);
  await expect(page.getByText("游戏 0", { exact: true })).toBeVisible();
  await expect(page.getByText("已加载全部游戏")).toBeVisible();
  expect(calls.at(-1)?.Skip).toBe(12);
  await page.getByPlaceholder("搜索游戏").fill("测试搜索");
  await page.getByRole("button", { name: /^搜\s*索$/ }).click();
  await expect(page.getByText("游戏 0", { exact: true })).toBeVisible();
  await expect(page.locator(".game-card")).toHaveCount(1);
  await expect(page.getByText("下一页游戏")).toHaveCount(0);
  expect(calls.at(-1)).toMatchObject({ Skip: 0, Search: "测试搜索" });
  await page.getByRole("button", { name: "浏览 Mod" }).click();
  await expect(page).toHaveURL(/#\/home$/);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("modcat.react.game") || "null")
            ?.GameId,
      ),
    )
    .toBe("g0");
});

test("加载下一页失败时保留结果并可重试", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await setup(page);
  let attempts = 0;
  await page.route("**/Game/GetGamePageList", async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    const body = route.request().postDataJSON();
    if (body.Skip === 0)
      return route.fulfill({
        headers,
        json: { ResultCode: 200, ResultData: games },
      });
    attempts++;
    return route.fulfill({
      headers,
      json:
        attempts === 1
          ? { ResultCode: 500, ResultMsg: "加载失败" }
          : {
              ResultCode: 200,
              ResultData: [{ GameId: "next", GameName: "下一页游戏" }],
            },
    });
  });
  await page.goto("/#/game");
  await expect(page.locator(".game-card")).toHaveCount(12);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.getByRole("alert")).toContainText("加载失败");
  await expect(page.locator(".game-card")).toHaveCount(12);
  expect(attempts).toBe(1);
  await page.getByRole("button", { name: /^重\s*试$/ }).click();
  await expect(page.getByText("下一页游戏")).toBeVisible();
  expect(attempts).toBe(2);
});

for (const width of [390, 1440]) {
  test(`${width}px 游戏列表剩余不足两行时加载且不重复请求`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 350 });
    const calls = await setup(page);
    await page.goto("/#/game");
    await expect(page.locator(".game-card")).toHaveCount(12);
    const target = await page.locator(".game-card").evaluateAll((cards) => {
      const rows = [
        ...new Set(
          cards.map((card) =>
            Math.round(card.getBoundingClientRect().top + window.scrollY),
          ),
        ),
      ];
      if (rows.length < 3) throw new Error("测试需要至少三行卡片");
      return rows.at(-2)!;
    });
    await page.evaluate(
      (top) => window.scrollTo(0, top - window.innerHeight - 80),
      target,
    );
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    expect(calls.map((call) => call.Skip)).toEqual([0]);
    await page.evaluate(
      (top) => window.scrollTo(0, top - window.innerHeight + 20),
      target,
    );
    await expect(page.getByText("下一页游戏")).toBeVisible();
    await expect(page.getByText("已加载全部游戏")).toBeVisible();
    await page.evaluate(() => {
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("resize"));
    });
    expect(calls.map((call) => call.Skip)).toEqual([0, 12]);
  });
}

test("搜索切换时忽略旧请求响应", async ({ page }) => {
  await setup(page);
  let release!: () => void;
  let started!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const oldStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route("**/Game/GetGamePageList", async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    const body = route.request().postDataJSON();
    if (!body.Search) {
      started();
      await pending;
    }
    await route.fulfill({
      headers,
      json: { ResultCode: 200, ResultData: body.Search ? [games[0]] : games },
    });
  });
  await page.goto("/#/game");
  await oldStarted;
  await page.getByPlaceholder("搜索游戏").fill("新搜索");
  await page.getByRole("button", { name: /^搜\s*索$/ }).click();
  await expect(page.locator(".game-card")).toHaveCount(1);
  const oldResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/Game/GetGamePageList") &&
      !response.request().postDataJSON()?.Search,
  );
  release();
  await oldResponse;
  await expect(page.locator(".game-card")).toHaveCount(1);
  await expect(page.getByText("游戏 0", { exact: true })).toBeVisible();
});
