# Web Tools Lab

複数の Web 制作で役立つツールをまとめて開発・公開するためのモノレポ雛形です。TypeScript / npm ワークスペースを前提に、CLI とライブラリを同居させやすい構成にしています。

## 事前準備
- Node.js 20 以上を推奨
- npm 9 以上（ワークスペース対応）

## 初回セットアップ
```bash
npm install
```
これでルートの devDependencies が入り、`packages/` 配下の各ツールもリンクされます。

コード整形 / Lint:
```bash
npm run format   # Biome で自動整形
npm run lint     # Biome lint
```

## ディレクトリ構成
- `packages/` … 各ツール（CLI/ライブラリ）を配置するワークスペース
  - `tool-template/` … 新規ツール作成時のベースとなる最小構成の TypeScript CLI
  - `screenshot-diff/` … 2つの URL をデスクトップ/モバイルで撮り比べ、差分 PNG を作るツール
- `tsconfig.base.json` … 全パッケージ共通のコンパイル設定
- `scripts/` … ルートから呼べるユーティリティスクリプト群

## テンプレートを試す
```bash
npm run build --workspace tool-template
node packages/tool-template/dist/cli.js --help
```
開発中はウォッチビルドも利用できます。
```bash
npm run dev --workspace tool-template
```

## 付属ツール: スクリーンショット差分 (`packages/screenshot-diff/bin/screenshot-diff.js`)
- 2つの URL をデスクトップ/モバイルで撮影し、差分 PNG を生成する Playwright ベースのスクリプト。
- 実行例: `npm run screenshot:diff -- https://example.com http://localhost:4321`
- 環境変数で URL やビューポート、待機時間、出力先 (`OUT_DIR` デフォルト tmp) を調整可能。
- `window.__SCREENSHOT_READY__` をページ側で定義すれば、撮影前に任意の処理をフックできます（タブ切替・カルーセル停止など）。
- 出力ファイル例: `desktop-shot1.png`, `mobile-shot1.png`, `desktop-shot1-shot2-diff.png`

パッケージとしても利用できます:
- ルートで `npm run screenshot:diff -- <urlA> <urlB>`
- 直接: `npm exec screenshot-diff -- <urlA> <urlB>`（ワークスペースリンクを利用）

## 新しいツールを追加する手順（例）
1. テンプレートをコピー
   ```bash
   cp -R packages/tool-template packages/my-new-tool
   rm -rf packages/my-new-tool/dist
   ```
2. `packages/my-new-tool/package.json` の `name` と `bin` を変更
3. `packages/my-new-tool/src/` 内を実装
4. ビルド & 動作確認
   ```bash
   npm run build --workspace my-new-tool
   node packages/my-new-tool/dist/cli.js
   ```

## 今後足せるもの（メモ）
- ESLint / Prettier / Vitest の設定共有
- CI（GitHub Actions）でのビルド・テスト
- 公開用 npm アカウント設定や自動リリース

この README とテンプレートを起点に、必要なツールを追加していってください。
