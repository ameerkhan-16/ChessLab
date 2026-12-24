import { expect, Page, test } from "@playwright/test";

const SAMPLE_PGN = `[Event "E2E Test Game"]
[Site "ChessLab"]
[Date "2026.12.21"]
[Round "1"]
[White "Guest"]
[Black "Opponent"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 1-0`;

async function clickVisibleButton(page: Page, name: RegExp) {
  const btn = page.getByRole("button", { name }).locator("visible=true").first();
  await expect(btn).toBeVisible({ timeout: 15_000 });
  await btn.click();
}

test.describe("ChessLab core flows", () => {
  test("guest entry, import PGN, game review, bot resign, training puzzle, settings reload", async ({
    page,
  }) => {
    await page.goto("/");

    // 1. Enter as guest (Local Offline Mode)
    const guestBtn = page.getByRole("button", { name: /skip \/ continue as guest/i });
    await expect(guestBtn).toBeVisible({ timeout: 15_000 });
    await guestBtn.click();
    await expect(
      page.getByRole("button", { name: /library/i }).locator("visible=true").first()
    ).toBeVisible({ timeout: 15_000 });

    // 2. Import invalid text -> shows "No valid PGN games found", then valid PGN
    await clickVisibleButton(page, /library/i);
    await clickVisibleButton(page, /\+ import/i);
    await page.locator("textarea").first().fill("this is not chess text at all");
    await page.getByRole("button", { name: /import into library/i }).click();
    await expect(page.getByText(/No valid PGN games found/i).first()).toBeVisible({
      timeout: 10_000,
    });

    await page.locator("textarea").first().fill(SAMPLE_PGN);
    await page.getByRole("button", { name: /import into library/i }).click();

    // Import switches to Analysis and adds the game to the game selector <select>
    await expect(
      page.locator("option", { hasText: /Guest.*vs.*Opponent/i }).first()
    ).toBeAttached({ timeout: 15_000 });

    // 3. Game Review panel reachable (strict)
    const reviewTab = page.getByRole("button", { name: /^review$/i }).locator("visible=true").first();
    await expect(reviewTab).toBeVisible({ timeout: 15_000 });
    await reviewTab.click();
    await expect(page.getByText(/game review/i).first()).toBeVisible({ timeout: 15_000 });
    const backBtn = page.getByRole("button", { name: /^back$/i }).locator("visible=true").first();
    await expect(backBtn).toBeVisible({ timeout: 10_000 });
    await backBtn.click();

    // 4. Play vs Bots: start match, confirm resign, verify bot message + Library result
    await clickVisibleButton(page, /^play$/i);
    const playMatchBtn = page
      .locator("main")
      .getByRole("button", { name: /^play\b|start match/i })
      .locator("visible=true")
      .first();
    await expect(playMatchBtn).toBeVisible({ timeout: 15_000 });
    await playMatchBtn.click();
    const botBubble = page.getByTestId("bot-bubble-card");
    await expect(botBubble).toBeVisible({ timeout: 15_000 });

    const resignBtn = page.getByRole("button", { name: /resign/i }).locator("visible=true").first();
    await expect(resignBtn).toBeVisible({ timeout: 10_000 });
    await resignBtn.click();

    // Confirmation dialog before resigning
    await expect(page.getByText(/Resign this game\?/i)).toBeVisible({ timeout: 10_000 });
    const confirmResignBtn = page
      .locator("div.fixed")
      .getByRole("button", { name: /^Resign$/i });
    await expect(confirmResignBtn).toBeVisible();
    await confirmResignBtn.click();

    await expect(page.getByText(/game over|you resigned/i).first()).toBeVisible({
      timeout: 10_000,
    });
    const botText = (await botBubble.textContent()) || "";
    expect(botText.toLowerCase()).not.toContain("checkmate");

    const backToBotsBtn = page
      .getByRole("button", { name: /back to bots|^back$/i })
      .locator("visible=true")
      .first();
    await expect(backToBotsBtn).toBeVisible({ timeout: 10_000 });
    await backToBotsBtn.click();

    // Verify resigned game saved in Library with 0-1 or 1-0 result
    await clickVisibleButton(page, /library/i);
    await expect(
      page.locator("main").getByText(/\b(0-1|1-0)\b/).locator("visible=true").first()
    ).toBeVisible({
      timeout: 15_000,
    });

    // 5. Training view loads puzzles
    await clickVisibleButton(page, /^training$/i);
    await expect(page.getByText(/daily|puzzle|drill/i).first()).toBeVisible({ timeout: 15_000 });

    // 6. Settings: invalid server URL shows inline error, theme persists across reload
    const settingsBtn = page.getByRole("button", { name: /settings/i }).locator("visible=true").first();
    await expect(settingsBtn).toBeVisible();
    await settingsBtn.click();
    await expect(page.getByText(/ChessLab Settings/i)).toBeVisible();

    const serverInput = page.locator('input[placeholder*="Server URL"]');
    await expect(serverInput).toBeVisible();
    await serverInput.fill("not-a-url");
    await page.getByRole("button", { name: /^Apply$/i }).click();
    await expect(page.locator('[role="alert"]').first()).toBeVisible({ timeout: 5_000 });

    await page.getByRole("button", { name: /^Night$/i }).click();
    expect(await page.evaluate(() => localStorage.getItem("chesslab_theme"))).toBe("dark");

    await page.reload();
    expect(await page.evaluate(() => localStorage.getItem("chesslab_theme"))).toBe("dark");
  });
});
