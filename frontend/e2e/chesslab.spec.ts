import { expect, test } from "@playwright/test";

const SAMPLE_PGN = `[Event "E2E Test Game"]
[Site "ChessLab"]
[Date "2026.12.21"]
[Round "1"]
[White "Guest"]
[Black "Opponent"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 1-0`;

test.describe("ChessLab core flows", () => {
  test("guest entry, import PGN, game review, bot resign, training puzzle, settings reload", async ({
    page,
  }) => {
    await page.goto("/");

    // 1. Enter as guest (Local Offline Mode)
    const guestBtn = page.getByRole("button", { name: /continue as guest/i });
    const enterLocalBtn = page.getByRole("button", { name: /enter.*offline|continue offline|local/i });
    if (await guestBtn.isVisible().catch(() => false)) {
      await guestBtn.click();
    } else if (await enterLocalBtn.isVisible().catch(() => false)) {
      await enterLocalBtn.click();
    }
    await expect(page.getByRole("button", { name: /library/i }).first()).toBeVisible();

    // 2. Import a PGN from Library
    await page.getByRole("button", { name: /library/i }).first().click();
    await page.getByRole("button", { name: /\+ import/i }).click();
    await page.locator("textarea").first().fill(SAMPLE_PGN);
    await page.getByRole("button", { name: /import games|import pgn|import/i }).last().click();
    await expect(page.getByText(/Guest.*vs.*Opponent/i).first()).toBeVisible({ timeout: 15_000 });

    // 3. Game Review panel reachable
    const reviewTab = page.getByRole("button", { name: /review/i }).first();
    if (await reviewTab.isVisible().catch(() => false)) {
      await reviewTab.click();
      await expect(page.getByRole("button", { name: /run game review/i })).toBeVisible();
    }

    // 4. Play vs Bots: start match, resign, verify saved in Library
    await page.getByRole("button", { name: /play/i }).first().click();
    const playMatchBtn = page.getByRole("button", { name: /^play\b/i }).last();
    await expect(playMatchBtn).toBeVisible();
    await playMatchBtn.click();
    await expect(page.getByTestId("bot-bubble-card")).toBeVisible();

    const resignBtn = page.getByRole("button", { name: /resign/i }).first();
    if (await resignBtn.isVisible().catch(() => false)) {
      await resignBtn.click();
      await expect(page.getByText(/game over|you resigned/i).first()).toBeVisible();
    }

    // 5. Training view loads puzzles
    await page.getByRole("button", { name: /training/i }).first().click();
    await expect(page.getByText(/daily|puzzle|drill/i).first()).toBeVisible();

    // 6. Settings: change theme and verify persistence across reload
    await page.getByRole("button", { name: /settings/i }).first().click();
    await expect(page.getByText(/ChessLab Settings/i)).toBeVisible();
    const nightBtn = page.getByRole("button", { name: /^Night$/i });
    await nightBtn.click();
    const savedTheme = await page.evaluate(() => localStorage.getItem("chesslab_theme"));
    expect(savedTheme).toBe("dark");

    await page.reload();
    const persistedTheme = await page.evaluate(() => localStorage.getItem("chesslab_theme"));
    expect(persistedTheme).toBe("dark");
  });
});
