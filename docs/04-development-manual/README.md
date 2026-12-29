# 開発マニュアル・Git運用・作業記録（DEV-002〜DEV-004）

| 項目 | 内容 |
| --- | --- |
| 文書ID | DEV-002 / 003 / 004 |
| 版数 | 1.0 |
| 作成日 / 更新日 | 2026-12-27 |
| 作成者 / 確認者 / 承認者 | プロジェクト担当 / 未確認 / 未承認 |
| 変更概要 | 環境構築、秘密情報管理、Git運用、個別承認境界、作業記録テンプレート |

## DEV-002: 開発環境構築

- 必要ツール: Node.js（LTS 推奨、現検証環境 v22）、Git、VS Code。
- パッケージ管理は **npm** に統一（`npm ci`）。`bun.lock` は使用しない。
- 起動: `npm run dev`（`http://localhost:3000`）
- 品質検証: `npx tsc --noEmit` / `npm run lint` / `npm test` / `npm run build`
- 作成者以外が手順を再実行し、迷った箇所・所要時間・失敗箇所を記録して改訂する。

## DEV-003: 環境変数・秘密情報管理

`.env.example` をコピーして `.env.local` を作成する。**秘密情報（`service_role key`、API キー等）を Git・チャット・障害報告・文書に記載しない。**

- `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `LOCAL_AI_BASE_URL` / `LOCAL_AI_MODEL` / `LOCAL_AI_API_KEY`（ローカル AI 基本）
- `ALLOW_EXTERNAL_AI`（既定 `false`。`true` は別途審査・明示承認後のみ）
- `GOOGLE_GENERATIVE_AI_API_KEY` / `GEMINI_API_KEY`（外部 AI 承認時のみ）
- `NEXT_PUBLIC_DEPLOY_TARGET`（GitHub Pages 静的出力時のみ `github-pages`）

漏えい時は速やかにキーを失効・ローテーションし、影響範囲と監査ログを確認する。

## DEV-004: Git 運用・承認境界

- 1 PR = 1 目的、commit ID と Decision Record / 要件 ID を紐付ける。
- `main` への直接 push・強制上書きは避け、Pull Request とレビューを経由する。
- **個別承認が必要な操作**: 本番 / staging DB 接続・変更、`db push` / `migration up` / `db reset` / `migration repair` / SQL 適用、外部 AI 送信有効化、秘密情報変更。

## 作業記録テンプレート

| 項目 | 記録内容 |
| --- | --- |
| 作業ID・要件ID | 対象機能、関連 Decision Record |
| 目的・範囲 | 何を・なぜ変更するか。対象外は何か |
| 環境 | OS、ツール版、branch、commit、開発/検証/本番 |
| 承認 | 承認者、日時、対象操作・対象環境 |
| 変更対象 | ファイル、DB、migration、API、画面、帳票 |
| 影響分析 | 権限、個人/健康情報、AI、監査、在庫/Lot、移行 |
| 試験 | ケース、期待値、実結果、証跡、未解決事項 |
| 戻し方 | 条件、手順、判断者、データ保全 |
| 引継ぎ | 次作業、担当、期限、注意点 |
