import { expect, test, type Page } from "@playwright/test";
test.setTimeout(30000);

const headers = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
};
const mods = (start: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({
    ModId: `m${start + i}`,
    Name: `Mod ${start + i}`,
  }));

async function setup(
  page: Page,
  list: (body: {
    Skip: number;
    Search: string;
    Types: string[];
  }) => Promise<{ status?: number; data?: unknown }>,
) {
  await page.addInitScript(() =>
    localStorage.setItem(
      "modcat.react.game",
      JSON.stringify({ GameId: "g1", GameName: "测试游戏" }),
    ),
  );
  await page.route("https://modcat.top:8089/**", async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    const path = new URL(route.request().url()).pathname;
    const result = path.endsWith("/Mod/ModListPage")
      ? await list(route.request().postDataJSON())
      : {
          data: path.endsWith("/Mod/GetAllModTypes")
            ? [{ TypesId: "t1", TypeName: "工具" }]
            : [],
        };
    await route.fulfill({
      status: result.status || 200,
      headers,
      json: result.status
        ? { ResultMsg: "加载失败" }
        : { ResultCode: 200, ResultData: result.data },
    });
  });
}

test("滚动加载、重试及筛选重置", async ({ page }) => {
  const calls: { Skip: number; Search: string; Types: string[] }[] = [];
  let failed = false;
  await setup(page, async (body) => {
    calls.push(body);
    if (body.Search || body.Types.length) return { data: mods(90, 1) };
    if (body.Skip === 12 && !failed) {
      failed = true;
      return { status: 500 };
    }
    return { data: body.Skip === 0 ? mods(0, 12) : mods(12, 3) };
  });
  await page.goto("/#/home");
  await expect(
    page.getByRole("heading", { name: "探索 Mod", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("测试游戏", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Mod 0", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Mod 11", exact: true })
    .scrollIntoViewIfNeeded();
  await expect(page.getByText("加载失败", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Mod 0", exact: true }),
  ).toHaveCount(1);
  await page.getByRole("button", { name: /^重\s*试$/ }).click();
  await expect(
    page.getByRole("link", { name: "Mod 14", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("已加载全部 Mod")).toBeVisible();
  expect(calls.map((call) => call.Skip)).toEqual([0, 12, 12]);
  await page.getByPlaceholder("搜索 Mod").fill("新关键词");
  await page.getByRole("button", { name: /^搜\s*索$/ }).click();
  await expect(
    page.getByRole("link", { name: "Mod 90", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Mod 0", exact: true }),
  ).toHaveCount(0);
  expect(calls.at(-1)).toMatchObject({ Skip: 0, Search: "新关键词" });
  await page.getByLabel("Mod 类型").click();
  await page.getByTitle("工具", { exact: true }).click();
  await expect.poll(() => calls.at(-1)?.Types).toEqual(["t1"]);
  expect(calls.at(-1)?.Skip).toBe(0);
});

for (const width of [390, 1440]) {
  test(`${width}px 剩余不足两行时才加载，且不会重复请求`, async ({ page }) => {
    await page.setViewportSize({ width, height: 350 });
    const calls: number[] = [];
    let release: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await setup(page, async ({ Skip }) => {
      calls.push(Skip);
      if (Skip === 12) {
        await pending;
        return { data: mods(12, 1) };
      }
      return {
        data: mods(0, 12).map((mod, index) => ({
          ...mod,
          Name: index % 4 === 0 ? mod.Name + "长标题".repeat(16) : mod.Name,
        })),
      };
    });
    await page.goto("/#/home");
    await expect(page.locator(".mod-card")).toHaveCount(12);
    const target = await page.locator(".mod-card").evaluateAll((cards) => {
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
    expect(calls).toEqual([0]);
    await page.evaluate(
      (top) => window.scrollTo(0, top - window.innerHeight + 20),
      target,
    );
    await expect.poll(() => calls).toEqual([0, 12]);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("resize"));
    });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    expect(calls).toEqual([0, 12]);
    release?.();
    await expect(
      page.getByRole("link", { name: "Mod 12", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("已加载全部 Mod")).toBeVisible();
    expect(calls).toEqual([0, 12]);
  });
}

test("视口变大后重新计算两行阈值", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 350 });
  const calls: number[] = [];
  await setup(page, async ({ Skip }) => {
    calls.push(Skip);
    return { data: Skip === 0 ? mods(0, 12) : mods(12, 1) };
  });
  await page.goto("/#/home");
  await expect(page.locator(".mod-card")).toHaveCount(12);
  const target = await page
    .locator(".mod-card")
    .nth(10)
    .evaluate((card) => card.getBoundingClientRect().top + window.scrollY);
  await page.evaluate(
    (top) => window.scrollTo(0, top - window.innerHeight - 100),
    target,
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  expect(calls).toEqual([0]);
  await page.setViewportSize({ width: 390, height: 550 });
  await expect.poll(() => calls).toEqual([0, 12]);
});

test("首屏不足两行时自动填充", async ({ page }) => {
  await page.setViewportSize({ width: 4000, height: 900 });
  const calls: number[] = [];
  await setup(page, async ({ Skip }) => {
    calls.push(Skip);
    return { data: Skip === 0 ? mods(0, 12) : mods(12, 1) };
  });
  await page.goto("/#/home");
  await expect.poll(() => calls).toEqual([0, 12]);
  await expect(page.getByText("已加载全部 Mod")).toBeVisible();
});

test("旧筛选请求的响应不会覆盖新结果", async ({ page }) => {
  let release: (() => void) | undefined;
  let markStarted: (() => void) | undefined;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await setup(page, async (body) => {
    if (!body.Search) {
      markStarted?.();
      await pending;
      return { data: mods(0, 1) };
    }
    return { data: mods(90, 1) };
  });
  await page.goto("/#/home");
  await started;
  await page.getByPlaceholder("搜索 Mod").fill("新关键词");
  await page.getByRole("button", { name: /^搜\s*索$/ }).click();
  await expect(
    page.getByRole("link", { name: "Mod 90", exact: true }),
  ).toBeVisible();
  const oldResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/Mod/ModListPage") &&
      !response.request().postDataJSON().Search,
  );
  release?.();
  await oldResponse;
  await expect(
    page.getByRole("link", { name: "Mod 0", exact: true }),
  ).toHaveCount(0);
});

test("窄屏菜单、主题和筛选可用", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await setup(page, async () => ({ data: mods(0, 1) }));
  await page.goto("/#/home");
  await page.getByRole("button", { name: "打开菜单" }).click();
  await page.getByLabel("外观").click();
  await page.getByTitle("深色", { exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("modcat.react.theme")))
    .toBe("dark");
  await page.getByRole("menuitem", { name: "游戏", exact: true }).click();
  await expect(page.getByRole("heading", { name: "选择游戏" })).toBeVisible();
  await page.goto("/#/home");
  await expect(
    page
      .getByRole("complementary", { name: "筛选 Mod" })
      .getByPlaceholder("搜索 Mod"),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(321);
});

test("封面及占位图可进入详情，标签间保留间距", async ({ page }) => {
  await setup(page, async () => ({
    data: [
      {
        ModId: "m1",
        Name: "有封面",
        PicUrl: "http://127.0.0.1:4173/mock-cover.png",
        ModTypeEntities: [
          { TypesId: "t1", TypeName: "工具" },
          { TypesId: "t2", TypeName: "视觉" },
        ],
      },
      { ModId: "m2", Name: "无封面" },
      {
        ModId: "m3",
        Name: "封面失效",
        PicUrl: "http://127.0.0.1:4173/broken-cover.png",
      },
    ],
  }));
  await page.route("**/mock-cover.png", (route) =>
    route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==",
        "base64",
      ),
    }),
  );
  await page.route("**/broken-cover.png", (route) =>
    route.fulfill({ status: 404 }),
  );
  await page.goto("/#/home");
  const tags = page.locator(".mod-card").first().locator(".ant-tag");
  await expect(tags).toHaveCount(2);
  const first = await tags.nth(0).boundingBox();
  const second = await tags.nth(1).boundingBox();
  expect(second!.x - (first!.x + first!.width)).toBeGreaterThanOrEqual(12);
  for (const [name, id] of [
    ["有封面", "m1"],
    ["无封面", "m2"],
    ["封面失效", "m3"],
  ]) {
    const cover = page.getByRole("link", { name: `查看 ${name} 的详情` });
    if (id === "m3") await expect(cover.locator("img")).toBeHidden();
    if (id === "m2") {
      await cover.focus();
      await page.keyboard.press("Enter");
    } else await cover.click();
    await expect(page).toHaveURL(new RegExp(`#/modDetail\\?ModId=${id}$`));
    await page.goto("/#/home");
  }
});

for (const width of [
  240, 280, 320, 375, 479, 767, 768, 1024, 1079, 1080, 1440, 1920,
]) {
  test(`卡片和筛选栏在 ${width}px 自适应`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await setup(page, async () => ({
      data: [
        {
          ModId: "m1",
          Name: "短标题",
          PicUrl: "http://127.0.0.1:4173/mock-image.png",
          AVGPoint: 4,
          CreatorUserId: "u1",
          CreatorNickName: "作者",
          ModTypeEntities: [{ TypesId: "t1", TypeName: "工具" }],
        },
        {
          ModId: "m2",
          Name: "很长的标题".repeat(15),
          AVGPoint: 3,
          CreatorUserId: "u2",
          CreatorNickName: "long-author-name".repeat(8),
          ModTypeEntities: Array.from({ length: 10 }, (_, i) => ({
            TypesId: `t${i}`,
            TypeName: i === 0 ? "特长标签".repeat(30) : `类型${i}`,
          })),
        },
        {
          ModId: "m3",
          Name: "另一张卡片",
          PicUrl: "http://127.0.0.1:4173/invalid-image.png",
        },
      ],
    }));
    await page.route("**/mock-image.png", (route) =>
      route.fulfill({
        contentType: "image/png",
        body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==",
          "base64",
        ),
      }),
    );
    await page.route("**/invalid-image.png", (route) =>
      route.fulfill({ status: 404 }),
    );
    await page.goto("/#/home");
    await expect(page.locator(".mod-card")).toHaveCount(3);
    const layout = await page.evaluate(() => {
      const filter = document.querySelector<HTMLElement>(".catalog-filter")!;
      const results = document.querySelector<HTMLElement>(".catalog-results")!;
      const cards = [...document.querySelectorAll<HTMLElement>(".mod-card")];
      const rect = (element: Element) => {
        const r = element.getBoundingClientRect();
        return {
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
          bottom: r.bottom,
        };
      };
      return {
        scrollWidth: document.documentElement.scrollWidth,
        main: rect(document.querySelector("main")!),
        filter: rect(filter),
        results: rect(results),
        cards: cards.map((card) => ({
          card: rect(card),
          cover: rect(card.querySelector(".mod-card-cover")!),
          imageFit: getComputedStyle(
            card.querySelector<HTMLImageElement>("img") ||
              card.querySelector<HTMLElement>(".mod-card-cover")!,
          ).objectFit,
          button: rect(card.querySelector(".mod-subscribe")!),
          content: rect(card.querySelector(".mod-card-content")!),
          buttonBackground: getComputedStyle(
            card.querySelector<HTMLElement>(".mod-subscribe")!,
          ).backgroundColor,
          borderWidth: getComputedStyle(card).borderWidth,
          shadow: getComputedStyle(card).boxShadow,
          overflow: [...card.querySelectorAll<HTMLElement>("*")].some(
            (element) =>
              element.getBoundingClientRect().right >
              card.getBoundingClientRect().right + 1,
          ),
        })),
      };
    });
    expect(layout.scrollWidth).toBeLessThanOrEqual(width + 1);
    expect(layout.main.x).toBe(0);
    const mainPadding = width < 768 ? 12 : 24;
    expect(layout.filter.x).toBeLessThanOrEqual(mainPadding + 25);
    if (width >= 1080) {
      expect(layout.filter.width).toBeGreaterThanOrEqual(280);
      expect(
        layout.results.x - (layout.filter.x + layout.filter.width),
      ).toBeGreaterThanOrEqual(35);
      expect(layout.filter.y).toBeCloseTo(layout.results.y, 0);
    } else {
      expect(layout.filter.bottom).toBeLessThanOrEqual(layout.results.y);
    }
    const row = layout.cards.filter(
      (card) => Math.abs(card.card.y - layout.cards[0].card.y) < 1,
    );
    if (width < 768) expect(row).toHaveLength(1);
    else expect(row.length).toBeGreaterThanOrEqual(2);
    for (const card of layout.cards) {
      expect(card.cover.width / card.cover.height).toBeCloseTo(16 / 9, 2);
      expect(card.button.width).toBeCloseTo(card.content.width, 0);
      expect(card.button.height).toBeGreaterThanOrEqual(44);
      expect(card.buttonBackground).toBe("rgba(0, 0, 0, 0)");
      expect(card.borderWidth).toBe("1px");
      expect(card.shadow).not.toBe("none");
      expect(card.overflow).toBe(false);
    }

    expect(layout.cards[0].imageFit).toBe("cover");
    for (const card of row) {
      expect(card.card.height).toBeCloseTo(row[0].card.height, 0);
      expect(card.button.bottom).toBeCloseTo(row[0].button.bottom, 0);
      expect(card.cover.height).toBeCloseTo(row[0].cover.height, 0);
    }
    await expect(page.getByPlaceholder("搜索 Mod")).toBeVisible();
    await expect(page.getByLabel("Mod 类型")).toBeVisible();
    await expect(page.locator(".mod-card").nth(2).locator("img")).toBeHidden();
  });
}

for (const mode of ["light", "dark"]) {
  test(`${mode} 模式下卡片文字层级与悬浮颜色`, async ({ page }) => {
    await page.addInitScript(
      (theme) => localStorage.setItem("modcat.react.theme", theme),
      mode,
    );
    await setup(page, async () => ({
      data: [
        {
          ModId: "m1",
          Name: "测试标题",
          AVGPoint: 4,
          DownloadCount: 9,
          CreatorUserId: "u1",
          CreatorNickName: "作者",
          ModTypeEntities: [{ TypesId: "t1", TypeName: "工具" }],
        },
      ],
    }));
    await page.goto("/#/home");
    const title = page.getByRole("link", { name: "测试标题", exact: true });
    await expect(title).toBeVisible();
    const styles = await page.locator(".mod-card").evaluate((card) => {
      const title = card.querySelector<HTMLElement>(".mod-card-title")!;
      const tags = card.querySelector<HTMLElement>(".mod-card-tags")!;
      const rating = card.querySelector<HTMLElement>(".mod-card-rating")!;
      const download = [
        ...card.querySelectorAll<HTMLElement>(".mod-card-meta .ant-typography"),
      ].find((item) => item.textContent?.includes("下载"))!;
      const author = card.querySelector<HTMLElement>(".mod-card-author")!;
      return {
        titleColor: getComputedStyle(title).color,
        cardBackground: getComputedStyle(card).backgroundColor,
        parentBackground: getComputedStyle(
          card.closest(".ant-card")!.parentElement!.closest(".ant-card")!,
        ).backgroundColor,
        borderColor: getComputedStyle(card).borderColor,
        titleSize: parseFloat(getComputedStyle(title).fontSize),
        metaSize: parseFloat(getComputedStyle(download).fontSize),
        positions: [tags, rating, download, author].map(
          (element) => element.getBoundingClientRect().top,
        ),
      };
    });
    expect(styles.titleColor).not.toBe("rgb(22, 119, 255)");
    expect(styles.cardBackground).not.toBe(styles.parentBackground);
    expect(styles.borderColor).not.toBe("rgba(0, 0, 0, 0)");
    expect(styles.titleSize).toBeGreaterThan(styles.metaSize);
    expect(styles.positions).toEqual(
      [...styles.positions].sort((a, b) => a - b),
    );
    await title.hover();
    await expect(title).toHaveCSS("color", "rgb(22, 119, 255)");
  });
}
