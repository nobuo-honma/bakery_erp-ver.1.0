# システム設計・アーキテクチャ（DEV-005〜DEV-009）

| 項目 | 内容 |
| --- | --- |
| 文書ID | DEV-005 / 006 / 007 / 008 / 009 |
| 版数 | 1.0 |
| 作成日 / 更新日 | 2026-12-27 |
| 作成者 / 確認者 / 承認者 | プロジェクト担当 / 未確認 / 未承認 |
| 変更概要 | 現行アプリ構造・認証/AI契約・未確認DB事項の記録 |

## DEV-005: フォルダー・コード設計

- `src/app/` — Next.js App Router 画面および `src/app/api/chat/route.ts`
- `src/components/` — 機能別 UI（`orders`, `production`, `inventory`, `shipments`, `ui`, `header.tsx`, `chat-assistant.tsx`）
- `src/contexts/AuthContext.tsx` — Supabase Auth セッション ＋ DB `user_profiles` 権限取得（Fail Closed）
- `src/lib/` — 業務ロジック（`lot-generator.ts`, `bom-calculator.ts`, `date-utils.ts`, `erp-transactions.ts`, `supabase.ts`, `validation.ts`）
- 日付処理は `src/lib/date-utils.ts` の JST ローカル基準関数を使用する。

## DEV-006: DB・ER 図・データ辞書

- 参考スキーマは `schema.sql`、差分は `supabase/migrations/` に格納。
- **注意**: 実 DB の RLS・GRANT・RPC・trigger・ownership・constraints は未確認であり、`schema.sql` から推定してはいけない。
- アプリが参照する権限契約（`user_profiles`）: `id`, `role` (`admin` / `viewer`), `is_active`, `can_view_health_info`, `display_name`。実 DB 適用は未確認（`docs/06-migration/README.md` 参照）。

## DEV-007: 認証・権限管理

- `createAuthenticatedSupabaseClient(accessToken)` を用い、サーバー API でも呼出者のトークンで DB にアクセスする。
- `user_profiles` が未存在・取得失敗・`is_active !== true` の場合は `viewer`・全特権 `false`（Fail Closed）。
- `canViewHealthInfo` は `role === 'admin'` から自動付与せず、`can_view_health_info === true` を明示要求する。

## DEV-008: 画面・UI 標準

- すべての UI 表示・エラーメッセージ・印刷帳票ラベルは日本語。
- 権限制限・実装保留・DB 未確認事項は画面上で曖昧にせず明示する。
- 編集・調整の不可逆操作や物理確認を伴う操作には確認導線を設ける。

## DEV-009: API・業務ロジック

- `POST /api/chat`: `Authorization: Bearer <token>` 必須、Supabase Auth `getUser()` ＋ `user_profiles.is_active` 検証、個人情報/健康情報テーブル除外、読取専用（ツールなし・SQL/RPC なし）、ローカル AI 優先。
- `cancelProductionPlanTx`: DB ステータスを再確認し、`planned` 以外は例外で拒否。
- GitHub Pages（静的エクスポート）では `POST /api/chat` は動作しないため、AI 利用時は Node.js サーバー実行環境を使用する。
