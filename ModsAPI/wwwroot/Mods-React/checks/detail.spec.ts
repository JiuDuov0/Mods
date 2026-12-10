import { expect, test, type Page } from "@playwright/test";

const headers = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
};

async function setup(
  page: Page,
  options: {
    image?: boolean;
    logged?: boolean;
    theme?: string;
    versions?: number;
  } = {},
) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  await page.addInitScript(
    ({ logged, theme }) => {
      localStorage.setItem("modcat.react.theme", theme);
      if (logged)
        localStorage.setItem(
          "modcat.react.session",
          JSON.stringify({
            Mail: "test@example.com",
            Token: "e30.eyJVc2VySWQiOiJ1MSJ9.signature",
            Refresh_Token: "refresh",
            Role: "User",
          }),
        );
    },
    { logged: options.logged ?? true, theme: options.theme ?? "light" },
  );
  await page.route("**/detail-cover.png", (route) =>
    route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==",
        "base64",
      ),
    }),
  );
  await page.route("https://modcat.top:8089/**", async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/Files/DownloadFileGet"))
      return route.fulfill({
        headers: { ...headers, "content-type": "application/zip" },
        body: "test file",
      });
    const body = route.request().postDataJSON();
    calls.push({ path, body });
    const data = path.endsWith("/Mod/ModDetail")
      ? {
          ModId: "m1",
          Name: "测试 Mod",
          PicUrl: options.image ? "http://127.0.0.1:4173/detail-cover.png" : "",
          VideoUrl: "https://example.com/video",
          CreatorUserId: "u1",
          CreatorNickName: "作者名称".repeat(18),
          DownloadCount: 123,
          CreatedAt: "2026-12-09",
          AVGPoint: 4,
          Description: "测试描述",
          ModTypeEntities: [
            { TypesId: "t1", TypeName: "工具" },
            { TypesId: "t2", TypeName: "视觉" },
            { TypesId: "t3", TypeName: "超长标签".repeat(30) },
          ],
          ModVersionEntities: Array.from(
            { length: options.versions ?? 0 },
            (_, i) => ({
              VersionId: `v${i + 1}`,
              VersionNumber: `1.${i + 1}`,
              FilesId: `f${i + 1}`,
              Files: { FilesType: ".zip" },
              Description: `版本 ${i + 1}`,
            }),
          ),
        }
      : path.endsWith("/Mod/GetModPointByModId")
        ? null
        : true;
    await route.fulfill({
      headers,
      json: { ResultCode: 200, ResultData: data },
    });
  });
  return calls;
}

for (const width of [240, 390, 768, 1440, 1920]) {
  test(`详情概览与加高封面适配 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await setup(page, { image: true, theme: width === 390 ? "dark" : "light" });
    await page.goto("/#/modDetail?ModId=m1");
    const overview = page.getByRole("region", { name: "Mod 概览" });
    const image = overview.getByAltText("测试 Mod");
    await expect(image).toBeVisible();
    await expect(overview.getByText("作者", { exact: true })).toBeVisible();
    await expect(overview.getByText("123", { exact: true })).toBeVisible();
    await expect(
      overview.getByText("2026-12-09", { exact: true }),
    ).toBeVisible();
    await expect(overview.getByText("平均评分", { exact: true })).toBeVisible();
    await expect(overview.getByText("工具", { exact: true })).toBeVisible();
    await expect(
      overview.getByRole("link", { name: "观看介绍视频" }),
    ).toHaveAttribute("href", "https://example.com/video");
    await expect(
      overview.getByRole("button", { name: /^订\s*阅$/ }),
    ).toBeVisible();
    await expect(
      overview.getByRole("button", { name: /^评\s*分$/ }),
    ).toBeVisible();
    const bounds = await page.evaluate(() => {
      const cover = document.querySelector<HTMLElement>(".detail-cover")!;
      const image = cover.querySelector("img")!;
      const summary = document.querySelector<HTMLElement>(".detail-overview")!;
      return {
        width: document.documentElement.scrollWidth,
        cover: cover.getBoundingClientRect().toJSON(),
        summary: summary.getBoundingClientRect().toJSON(),
        fit: getComputedStyle(image).objectFit,
      };
    });
    expect(bounds.width).toBeLessThanOrEqual(width + 1);
    expect(bounds.cover.height).toBeGreaterThanOrEqual(240);
    if (width >= 1440) expect(bounds.cover.height).toBeGreaterThan(240);
    expect(bounds.fit).toBe("contain");
    expect(bounds.cover.bottom).toBeLessThanOrEqual(bounds.summary.top);
  });
}

test("版本超过十条时全部显示并可下载最后一个版本", async ({ page }) => {
  await setup(page, { versions: 12 });
  await page.goto("/#/modDetail?ModId=m1");
  const table = page.locator(".ant-table-wrapper");
  await expect(
    table.locator(".ant-table-tbody > tr.ant-table-row"),
  ).toHaveCount(12);
  await expect(table.locator(".ant-pagination")).toHaveCount(0);
  const lastRow = table.locator(".ant-table-row").last();
  await expect(lastRow.getByText("1.12", { exact: true })).toBeVisible();
  const request = page.waitForRequest((req) =>
    new URL(req.url()).pathname.endsWith("/Files/DownloadFileGet"),
  );
  const download = page.waitForEvent("download");
  await lastRow.getByRole("button", { name: /^下\s*载$/ }).click();
  expect(new URL((await request).url()).searchParams.get("fileId")).toBe("f12");
  expect((await download).suggestedFilename()).toBe("测试 Mod-1.12.zip");
});

test("概览保留图片预览、订阅和评分操作", async ({ page }) => {
  const calls = await setup(page, { image: true });
  await page.goto("/#/modDetail?ModId=m1");
  await page.getByAltText("测试 Mod").click();
  await expect(page.locator(".ant-image-preview-img")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^订\s*阅$/ }).click();
  await expect
    .poll(() =>
      calls.some(
        (call) =>
          call.path.endsWith("/User/ModSubscribe") && call.body.ModId === "m1",
      ),
    )
    .toBe(true);
  await page.getByRole("button", { name: /^评\s*分$/ }).click();
  const dialog = page.getByRole("dialog", { name: "我的评分" });
  await dialog.locator(".ant-rate-star").nth(3).click();
  await dialog.getByRole("button", { name: "确 定" }).click();
  await expect
    .poll(
      () => calls.find((call) => call.path.endsWith("/Mod/AddModPoint"))?.body,
    )
    .toMatchObject({ ModId: "m1", Point: 4 });
});

test("无封面时概览正常显示，未登录操作跳转登录", async ({ page }) => {
  await setup(page, { image: false, logged: false });
  await page.goto("/#/modDetail?ModId=m1");
  await expect(
    page.getByRole("region", { name: "Mod 概览" }).getByText("平均评分"),
  ).toBeVisible();
  await expect(page.locator(".detail-cover")).toHaveCount(0);
  await page.getByRole("button", { name: /^评\s*分$/ }).click();
  await expect(page).toHaveURL(/#\/$/);
});
