# BAKERY-ERP（災害備蓄用パン 製造・HACCP統合管理システム）

Next.js (App Router) + TypeScript + Supabase で構築された、災害備蓄用パンの受注・製造計画・在庫・入出荷・トレーサビリティ・HACCP衛生記録・AI分析チャットを統合管理するERPシステムです。

## 主な機能

- **中核業務**:
  - ダッシュボード (`/`)：在庫アラート、本日の製造・出荷予定、進行中受注、期限アラート、HACCP未入力状況、横断検索
  - 受注管理 (`/orders`)：受注登録・編集・ガントチャート型製造進捗・必要資材計算
  - 製造管理 (`/production`)：受注紐付け/在庫製造計画、Lot番号・賞味期限自動計算、完了処理、月間スケジュール印刷
  - 在庫管理 (`/inventory`)：原材料・資材在庫、製品Lot別在庫、先々在庫予測、CSV入出力、棚卸調整履歴
  - 入荷管理 (`/arrivals`)：発注不足分析、製造シミュレーター、入荷予定・入荷確定処理、発注書印刷
  - 出荷管理 (`/shipments`)：Lot別ピッキング出荷・在庫減算、出荷管理票印刷
  - トレーサビリティ (`/traceability`)：Lot番号による製造実績・使用原料・加熱記録・官能検査・出荷先追跡
  - マスタ管理 (`/master`)：製品・品目・BOM・出荷先マスタ
- **HACCP・衛生・品質管理 (`/haccp` ほか)**:
  - 清掃チェック (`YO-21`: `/area-cleaning-checks`)、清掃・点検 (`YO-22`: `/cleaning-checks`)
  - 施設設備 (`YO-26`: `/facility-checks`)、製造施設 (`YO-27`: `/manufacturing-checks`)
  - 廃棄物 (`YO-41`: `/waste-checks`)、計量器点検 (`/scale-checks`)
  - 原材料受入 (`YO-14`: `/material-receiving`)、エコパック製品チェック (`YO-4`: `/ecopack-checks`)
  - 官能検査 (`YO-30`: `/sensory-tests`)、加熱殺菌記録 (`/fuji-steamy`)
  - キープサンプル (`/keep-samples`)、来場者記録 (`/visitor-logs`)
  - 製品説明書 (`/product-descriptions`)、製造工程フロー (`/manufacturing-flows`)、監査ログ (`/audit-logs`)
- **AI分析アシスタント**:
  - `POST /api/chat` + 右下フローティングチャット (`ChatAssistant`) による業務データ照会

## 2026年12月27日版 改修方針・現在地

- **工程状況**: STEP 4-E 完了、STEP 4-F-1（統合レビュー修正中）。アプリ側ガードを反映済みですが、**実DB（production / staging）の RLS・GRANT・RPC・trigger・ownership・constraints・`user_profiles` 適用状態は未確認**です。
- **認証・認可（Fail Closed）**: 固定パスワード・`localStorage` ログインフラグを撤去し、Supabase Auth（個別メール・パスワード）＋ DB `user_profiles` 参照へ移行しています。認証・DB・権限確認に失敗した場合は Fail Closed（原則拒否）とします。
- **情報分類**: 監査ログ・特別取消関連は `admin` のみ、個人情報は原則 `admin` のみ、健康関連情報（来場者記録の熱・吐き気・下痢）は `can_view_health_info` による明示許可制として分離しています。
- **AI方針（ローカルAI基本・読取専用）**: `POST /api/chat` は認証・有効アカウント確認必須、依頼者の権限範囲内データのみ参照、業務データ変更・任意SQL・任意RPC禁止です。外部AI送信は `ALLOW_EXTERNAL_AI=true` の明示承認時のみ有効です。
- **通常取消と特別取消の分離**: 製造計画の通常取消は `planned` のみ許可。`in_progress` / `completed` の取消・完了済Lot一括書換え・原材料自動返却はアプリ側で抑止し、DB側の再認証・影響プレビューdigest・期限・一回性検証が整うまで実装保留としています。
- **在庫調整・監査ログ**: 在庫の個別調整には現物物理確認チェックを必須化。監査ログは Append-only・特別取消記録と関連PDFは最低5年保持（全ログ・全バックアップへの自動拡大なし）の方針を画面に明示しています。

## 技術スタック

- **Frontend / App**: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, shadcn/ui, Lucide React
- **Backend / DB**: Supabase (`@supabase/supabase-js`) + PostgreSQL RPC / Migrations (`supabase/migrations/`)
- **AI**: Vercel AI SDK (`ai`, `@ai-sdk/react`, `@ai-sdk/openai`, `@ai-sdk/google`)

## セットアップ

### 1. 依存関係のインストール

```bash
npm ci
```

### 2. 環境変数 (`.env.local`)

`.env.example` を参照して設定してください（秘密情報を Git にコミットしないこと）。

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
LOCAL_AI_BASE_URL=http://localhost:11434/v1
LOCAL_AI_MODEL=your-local-model
LOCAL_AI_API_KEY=
ALLOW_EXTERNAL_AI=false
# 外部AI送信が別途承認された場合のみ設定
# GOOGLE_GENERATIVE_AI_API_KEY=your-gemini-api-key
```

> GitHub Pages では静的エクスポートで公開するため、サーバー側の `POST /api/chat` を使う AI チャット機能は無効になります。AI チャットを利用する場合は、Vercel や Node.js サーバー等の Next.js サーバー実行環境にデプロイしてください。

### 3. 開発・検証コマンド

```bash
npm run dev       # 開発サーバー起動 (http://localhost:3000)
npx tsc --noEmit  # 型チェック
npm run lint      # ESLint チェック
npm test          # 単体テスト実行
npm run build     # 本番ビルド
```

## データベース構成

- 参考スキーマ: `schema.sql`（**実DB状態の証明としては使用しないこと**）
- 差分マイグレーション: `supabase/migrations/`（実DBへの適用は個別承認が必要）
- 承認待ちドラフト: `docs/06-migration/README.md`（未適用）

## ドキュメント体系（DEV-001〜DEV-015）

新任担当者は以下の順で参照してください。

- `docs/00-project/README.md` — プロジェクト概要・開発ルール・Phase 0〜8・Decision Record・未決事項 (DEV-001)
- `docs/01-current-state/README.md` — 現行状態（実装済みアプリ側ガードと実DB未確認事項の切り分け）
- `docs/02-requirements/README.md` — 権限制御・情報分類・取消方針・保持期間・AI方針
- `docs/03-architecture/README.md` — システム設計・DB/API契約・UI標準 (DEV-005〜DEV-009)
- `docs/04-development-manual/README.md` — 環境構築・Git運用・作業記録テンプレート (DEV-002〜DEV-004)
- `docs/05-test/README.md` — テスト標準・合否観点マトリクス (DEV-010)
- `docs/06-migration/README.md` — データ移行・`user_profiles` 承認待ちドラフト (DEV-014)
- `docs/07-release/README.md` — デプロイ・リリース判定・切戻し (DEV-011)
- `docs/08-operations/README.md` — バックアップ・障害対応・変更履歴・担当交代チェックリスト (DEV-012 / DEV-013 / DEV-015)
