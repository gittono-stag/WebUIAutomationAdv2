// Import

import { Builder, By, until } from 'selenium-webdriver';
import chrome from 'selenium-webdriver/chrome.js';
import firefox from 'selenium-webdriver/firefox.js';
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { fileURLToPath } from 'url';

// Test Config
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BASE_URL = 'https://www.saucedemo.com/';
const USERNAME = 'standard_user';
const PASSWORD = 'secret_sauce';
const BROWSERS = ['chrome', 'firefox'];

// Set true saat generate baseline biar output sesuai snapshot ui terbaru
// bisa dinonaktifkan tp nanti snapshotnya jd ga yang terupdate,eh betul gitu gak ya kak ???
const UPDATE_BASELINE = process.env.UPDATE_BASELINE === '1';

async function buildDriver(browser) {
  if (browser === 'chrome') {
    const options = new chrome.Options();
    options.addArguments('--incognito');

    const driver = await new Builder()
      .forBrowser('chrome')
      .setChromeOptions(options)
      .build();

    // Penting untuk visual test: ukuran konsisten
    await driver.manage().window().setRect({ width: 1280, height: 720 });
    return driver;
  }

  if (browser === 'firefox') {
    const options = new firefox.Options();
    options.addArguments('-private');

    const driver = await new Builder()
      .forBrowser('firefox')
      .setFirefoxOptions(options)
      .build();

    await driver.manage().window().setRect({ width: 1280, height: 720 });
    return driver;
  }

  throw new Error(`Unsupported browser: ${browser}`);
}

// Compare hsl output visual
function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// set sensitivity perbedaan pixel yg di allow
async function visualCompare(driver, baselinePath, diffPath, opts = {}) {
  const {
    threshold = 0.1,
    maxDiffPixels = 0
  } = opts;

  ensureDir(path.dirname(baselinePath));
  ensureDir(path.dirname(diffPath));

  const screenshot = await driver.takeScreenshot();
  const actualBuffer = Buffer.from(screenshot, 'base64');

  // Create/update baseline
  if (UPDATE_BASELINE || !fs.existsSync(baselinePath)) {
    fs.writeFileSync(baselinePath, actualBuffer);
    return { mismatch: 0, baselineCreated: true };
  }

  const baselineBuffer = fs.readFileSync(baselinePath);

  const img1 = PNG.sync.read(baselineBuffer);
  const img2 = PNG.sync.read(actualBuffer);

  // Dimensi harus sama (biasanya karena window size berbeda)
  if (img1.width !== img2.width || img1.height !== img2.height) {
    fs.writeFileSync(diffPath, actualBuffer);
    throw new Error(
      `Visual mismatch: dimension differs. Baseline=${img1.width}x${img1.height}, Actual=${img2.width}x${img2.height}.`
    );
  }

  const diff = new PNG({ width: img1.width, height: img1.height });

  const mismatch = pixelmatch(
    img1.data,
    img2.data,
    diff.data,
    img1.width,
    img1.height,
    { threshold }
  );

  if (mismatch > maxDiffPixels) {
    fs.writeFileSync(diffPath, PNG.sync.write(diff));
  } else {
    if (fs.existsSync(diffPath)) fs.unlinkSync(diffPath);
  }

  return { mismatch, baselineCreated: false };
}

// POM
class BasePage {
  constructor(driver) {
    this.driver = driver;
  }

  async open(url) {
    await this.driver.get(url);
  }

  async waitLocated(locator, timeout = 10000) {
    return await this.driver.wait(until.elementLocated(locator), timeout);
  }

  async waitVisible(locator, timeout = 10000) {
    const el = await this.waitLocated(locator, timeout);
    await this.driver.wait(until.elementIsVisible(el), timeout);
    return el;
  }

  async type(locator, text, timeout = 10000) {
    const el = await this.waitVisible(locator, timeout);
    await el.clear();
    await el.sendKeys(text);
  }

  async click(locator, timeout = 10000) {
    const el = await this.waitVisible(locator, timeout);
    await el.click();
  }

  async waitUrlContains(partialUrl, timeout = 10000) {
    await this.driver.wait(until.urlContains(partialUrl), timeout);
  }
}

class LoginPage extends BasePage {
  username = By.css('[data-test="username"]');
  password = By.css('[data-test="password"]');
  loginBtn = By.css('[data-test="login-button"]');
  loginContainer = By.css('#login_button_container');

  async openLogin() {
    await this.open(BASE_URL);
    await this.waitVisible(this.loginContainer, 10000);
  }

  async login(user, pass) {
    await this.type(this.username, user);
    await this.type(this.password, pass);
    await this.click(this.loginBtn);
    await this.waitUrlContains('inventory.html', 10000);
  }
}

class InventoryPage extends BasePage {
  cart = By.css('[data-test="shopping-cart-link"]');
  sort = By.css('[data-test="product-sort-container"]');
  items = By.css('.inventory_item_name');

  // Elemen yang relatif stabil untuk memastikan page siap
  inventoryContainer = By.css('#inventory_container');

  async waitReady() {
    await this.waitVisible(this.inventoryContainer, 10000);
    await this.driver.wait(until.elementsLocated(this.items), 10000);
  }

  async isCartVisible() {
    const el = await this.waitVisible(this.cart, 10000);
    return el.isDisplayed();
  }

  async sortAZ() {
    await this.click(this.sort);
    await this.click(By.css('option[value="az"]'));
    await this.driver.wait(until.elementsLocated(this.items), 10000);
  }

  async getItemNames() {
    await this.driver.wait(until.elementsLocated(this.items), 10000);
    const els = await this.driver.findElements(this.items);
    return Promise.all(els.map(el => el.getText()));
  }
}

// Run Testing
describe('SauceDemo - Single File POM + Visual Testing (2 pages)', function () {
  this.timeout(180000);

  for (const browser of BROWSERS) {
    describe(`Browser: ${browser}`, function () {
      let driver;
      let loginPage;
      let inventoryPage;

      beforeEach(async function () {
        driver = await buildDriver(browser);
        loginPage = new LoginPage(driver);
        inventoryPage = new InventoryPage(driver);
      });

      afterEach(async function () {
        if (driver) await driver.quit();
      });

      it('Login sukses', async function () {
        await loginPage.openLogin();
        await loginPage.login(USERNAME, PASSWORD);

        const visible = await inventoryPage.isCartVisible();
        assert.ok(visible);
      });

      it('Sort produk A-Z', async function () {
        await loginPage.openLogin();
        await loginPage.login(USERNAME, PASSWORD);

        await inventoryPage.sortAZ();
        const names = await inventoryPage.getItemNames();

        const sorted = [...names].sort((a, b) => a.localeCompare(b));
        assert.deepStrictEqual(names, sorted);
      });

// Membandingkan UI sekarang vs baseline
// Cek perubahan UI
      it('Visual Testing - Login Page', async function () {
        await loginPage.openLogin();

        const baseline = path.join(__dirname, 'baselines', browser, 'login.png');
        const diff = path.join(__dirname, 'diffs', browser, 'login.diff.png');

// set sensitivity perbedaan pixel yg di allow
        const { mismatch } = await visualCompare(driver, baseline, diff, {
          threshold: 0.1,
          maxDiffPixels: 0
        });

        assert.strictEqual(mismatch, 0, `Login page mismatch pixels: ${mismatch}`);
      });

      it('Visual Testing - Inventory Page (After Login)', async function () {
        await loginPage.openLogin();
        await loginPage.login(USERNAME, PASSWORD);

        // Pastikan halaman inventory sudah stabil sebelum screenshot
        await inventoryPage.waitReady();

        const baseline = path.join(__dirname, 'baselines', browser, 'inventory.png');
        const diff = path.join(__dirname, 'diffs', browser, 'inventory.diff.png');

        const { mismatch } = await visualCompare(driver, baseline, diff, {
          threshold: 0.1,
          maxDiffPixels: 0
        });

        assert.strictEqual(mismatch, 0, `Inventory page mismatch pixels: ${mismatch}`);
      });
    });
  }
});
