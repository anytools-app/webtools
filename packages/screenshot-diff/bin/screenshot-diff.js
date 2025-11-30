#!/usr/bin/env node
/**
 * Generic screenshot diff tool (desktop + mobile).
 *
 * 使い方:
 *   # 最もシンプルな例（URLを引数で指定）
 *   node scripts/screenshot-diff.js https://example.com http://localhost:4321
 *
 *   # 環境変数で上書きも可能
 *   SHOT1_URL="https://example.com/" \
 *   SHOT2_URL="http://localhost:4321/" \
 *   node scripts/screenshot-diff.js
 *
 * 出力 (OUT_DIR 配下、デフォルト tmp):
 *   - <shot1-name>-desktop.png
 *   - <shot2-name>-desktop.png
 *   - <shot1-name>-desktop-<shot2-name>-desktop-diff.png
 *   - <shot1-name>-mobile.png
 *   - <shot2-name>-mobile.png
 *   - <shot1-name>-mobile-<shot2-name>-mobile-diff.png
 *
 * 環境変数:
 *   OUT_DIR              : 出力ディレクトリ (default: tmp)
 *   SHOT1_URL            : 1つ目のURL (引数優先)
 *   SHOT2_URL            : 2つ目のURL (引数優先)
 *   SHOT1_NAME           : 1つ目の名前 (default: shot1)
 *   SHOT2_NAME           : 2つ目の名前 (default: shot2)
 *   HEADLESS             : "1" / "true" ならヘッドレス (default: true)
 *   DESKTOP_WIDTH        : デスクトップ幅 (default: 1440)
 *   DESKTOP_HEIGHT       : デスクトップ高さ (default: 900)
 *   MOBILE_WIDTH         : モバイル幅 (default: 390)
 *   MOBILE_HEIGHT        : モバイル高さ (default: 844)
 *   PRE_SCROLL_WAIT_MS   : スクロール前の待機 (default: 1500)
 *   EXTRA_WAIT_MS        : 撮影前の追加待機 (default: 3000)
 *   NETWORK_IDLE_MS      : networkidle 待ちタイムアウト (default: 5000)
 *   DIFF_THRESHOLD       : pixelmatch の threshold (default: 0.1)
 *
 * オプション（ページ側フック）:
 *   ページが window.__SCREENSHOT_READY__ (sync/async) を定義していれば、
 *   スクショ撮影前に呼ばれる。カルーセル固定やタブ切り替えなどに使える。
 */

import fs from 'fs'
import { mkdirSync } from 'fs'
import { chromium } from 'playwright'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'

// ---------- 設定まわり ----------

const OUT_DIR = process.env.OUT_DIR || 'tmp'

const argvUrls = process.argv.slice(2)
const shot1UrlFromArg = argvUrls[0]
const shot2UrlFromArg = argvUrls[1]

const shot1Url = shot1UrlFromArg || process.env.SHOT1_URL || 'https://example.com/'
const shot2Url = shot2UrlFromArg || process.env.SHOT2_URL || 'http://localhost:4321/'

const shot1Name = process.env.SHOT1_NAME || 'shot1'
const shot2Name = process.env.SHOT2_NAME || 'shot2'

// 必要ならここに shot2 用の proxy 設定を入れる
const SHOTS = [
  {
    name: shot1Name,
    url: shot1Url,
    // shot1 には通常 proxy は不要
    proxyAssetsFrom: undefined,
    proxyPathPrefixes: [],
  },
  {
    name: shot2Name,
    url: shot2Url,
    // WordPress → 新環境移行系で「ローカルから本番にアセットを引っ張りたい」場合に使う
    proxyAssetsFrom: process.env.SHOT2_PROXY_FROM || undefined,
    proxyPathPrefixes: ['/wp-content/', '/wp-includes/'],
  },
]

const HEADLESS_ENV = process.env.HEADLESS
const HEADLESS = HEADLESS_ENV === undefined ? true : HEADLESS_ENV === '1' || HEADLESS_ENV === 'true'

const VIEWPORTS = [
  {
    key: 'desktop',
    width: Number(process.env.DESKTOP_WIDTH || 1440),
    height: Number(process.env.DESKTOP_HEIGHT || 900),
  },
  {
    key: 'mobile',
    width: Number(process.env.MOBILE_WIDTH || 390),
    height: Number(process.env.MOBILE_HEIGHT || 844),
  },
]

const PRE_SCROLL_WAIT_MS = Number(process.env.PRE_SCROLL_WAIT_MS || 1500)
const EXTRA_WAIT_MS = Number(process.env.EXTRA_WAIT_MS || 3000)
const NETWORK_IDLE_MS = Number(process.env.NETWORK_IDLE_MS || 5000)
const DIFF_THRESHOLD = Number(process.env.DIFF_THRESHOLD || 0.1)

// ---------- ブラウザ側ユーティリティ ----------

async function installOptionalProxy(page, shot) {
  if (!shot.proxyAssetsFrom || !shot.proxyPathPrefixes?.length) return

  await page.route('**/*', (route) => {
    const req = route.request()
    try {
      const url = new URL(req.url())
      const isLocalHost = url.hostname === 'localhost' || url.hostname === '127.0.0.1'

      if (!isLocalHost) return route.continue()

      const prefix = shot.proxyPathPrefixes.find((p) => url.pathname.includes(p))
      if (!prefix) return route.continue()

      const idx = url.pathname.indexOf(prefix)
      const proxiedPath = url.pathname.slice(idx)
      const proxiedUrl = `${shot.proxyAssetsFrom}${proxiedPath}${url.search}`
      return route.continue({ url: proxiedUrl })
    } catch {
      return route.continue()
    }
  })
}

async function humanLikeScroll(page) {
  await page.waitForTimeout(PRE_SCROLL_WAIT_MS)

  await page.evaluate(async () => {
    const step = 600
    const doc = document.documentElement
    const body = document.body
    const scrollHeight = (body && body.scrollHeight) || (doc && doc.scrollHeight) || 0

    const maxY = Math.max(scrollHeight - window.innerHeight, 0)
    const limit = maxY || scrollHeight

    for (let y = 0; y <= limit; y += step) {
      window.scrollTo(0, y)
      await new Promise((r) => setTimeout(r, 200))
    }

    window.scrollTo(0, limit)
    await new Promise((r) => setTimeout(r, 300))
    window.scrollTo(0, 0)
  })
}

async function disableAnimations(page) {
  await page.addStyleTag({
    content: `
      *,
      *::before,
      *::after {
        animation: none !important;
        transition-duration: 0s !important;
        transition-delay: 0s !important;
        scroll-behavior: auto !important;
      }
    `,
  })
}

async function callReadyHookIfAny(page, shotName, viewportKey) {
  try {
    const hasHook = await page.evaluate(() => {
      const w = window
      return typeof w.__SCREENSHOT_READY__ === 'function'
    })
    if (!hasHook) return

    console.log(`[${shotName}/${viewportKey}] calling window.__SCREENSHOT_READY__`)

    await page.evaluate(async () => {
      const w = window
      const fn = w.__SCREENSHOT_READY__
      const result = fn && fn()
      if (result && typeof result.then === 'function') {
        await result
      }
    })
  } catch (e) {
    console.warn(`[${shotName}/${viewportKey}] __SCREENSHOT_READY__ hook failed:`, e)
  }
}

// ---------- スクショ ----------

async function capture(shot, viewport, outPath) {
  const browser = await chromium.launch({ headless: HEADLESS })
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
  })
  const page = await context.newPage()

  page.on('console', (msg) =>
    console.log(`[${shot.name}/${viewport.key} console:${msg.type()}] ${msg.text()}`),
  )
  page.on('pageerror', (err) => console.error(`[${shot.name}/${viewport.key} pageerror]`, err))

  await installOptionalProxy(page, shot)

  console.log(
    `[${shot.name}/${viewport.key}] goto: ${shot.url} (${viewport.width}x${viewport.height})`,
  )
  await page.goto(shot.url, { waitUntil: 'domcontentloaded' })

  try {
    await page.waitForLoadState('networkidle', { timeout: NETWORK_IDLE_MS })
  } catch {
    console.log(`[${shot.name}/${viewport.key}] networkidle timeout (continued anyway)`)
  }

  await disableAnimations(page)
  await humanLikeScroll(page)

  await page.setViewportSize({
    width: viewport.width,
    height: viewport.height,
  })
  await page.evaluate(() => {
    window.dispatchEvent(new Event('resize'))
  })

  await callReadyHookIfAny(page, shot.name, viewport.key)

  try {
    await page.waitForLoadState('networkidle', { timeout: NETWORK_IDLE_MS })
  } catch {
    // ignore
  }
  await page.waitForTimeout(EXTRA_WAIT_MS)

  await page.screenshot({ path: outPath, fullPage: true })
  await browser.close()
  console.log(`[${shot.name}/${viewport.key}] Captured: ${outPath}`)
}

// ---------- 画像 diff ----------

function padToSameSize(imgA, imgB) {
  const width = Math.max(imgA.width, imgB.width)
  const height = Math.max(imgA.height, imgB.height)

  const makePadded = (img) => {
    if (img.width === width && img.height === height) return img

    const padded = new PNG({ width, height })
    for (let i = 0; i < padded.data.length; i += 4) {
      padded.data[i] = 255
      padded.data[i + 1] = 255
      padded.data[i + 2] = 255
      padded.data[i + 3] = 255
    }
    PNG.bitblt(img, padded, 0, 0, img.width, img.height, 0, 0)
    return padded
  }

  return [makePadded(imgA), makePadded(imgB)]
}

function diffImages(aPath, bPath, diffPath) {
  const imgA = PNG.sync.read(fs.readFileSync(aPath))
  const imgB = PNG.sync.read(fs.readFileSync(bPath))

  const [normA, normB] = padToSameSize(imgA, imgB)
  const { width, height } = normA

  const diff = new PNG({ width, height })
  const mismatched = pixelmatch(normA.data, normB.data, diff.data, width, height, {
    threshold: DIFF_THRESHOLD,
  })

  fs.writeFileSync(diffPath, PNG.sync.write(diff))
  console.log(`Diff saved: ${diffPath} (mismatched pixels: ${mismatched})`)
}

// ---------- エントリポイント ----------

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })

  console.log('HEADLESS:', HEADLESS)
  console.log(
    'SHOTS:',
    SHOTS.map((s) => ({ name: s.name, url: s.url })),
  )
  console.log('VIEWPORTS:', VIEWPORTS)

  for (const viewport of VIEWPORTS) {
    const shot1Path = `${OUT_DIR}/${viewport.key}-${shot1Name}.png`
    const shot2Path = `${OUT_DIR}/${viewport.key}-${shot2Name}.png`

    // 同じ viewport 内の2ショットを平行で撮影して時間短縮
    await Promise.all([
      capture(SHOTS[0], viewport, shot1Path),
      capture(SHOTS[1], viewport, shot2Path),
    ])

    const diffPath = `${OUT_DIR}/${viewport.key}-${shot1Name}-${shot2Name}-diff.png`
    diffImages(shot1Path, shot2Path, diffPath)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
