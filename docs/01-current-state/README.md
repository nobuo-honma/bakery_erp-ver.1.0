# 現行状態整理（DEV-001 補足）

| 項目 | 内容 |
| --- | --- |
| 文書ID | DEV-001-STATE |
| 版数 | 1.0 |
| 更新日 | 2026-12-28 |
| 作成者 / 確認者 / 承認者 | プロジェクト担当 / 未確認 / 未承認 |
| 変更概要 | 実装済みアプリ側ガード、利便性アップデート、実DB・インフラ未確認事項の切り分け |

## 1. アプリ側で実装済みの事項

- 固定パスワード認証および `localStorage("app_logged_in")` によるログイン判定を撤去し、Supabase Auth ＋ `user_profiles` 参照（Fail Closed）へ改修（`src/contexts/AuthContext.tsx`, `src/components/header.tsx`, `src/lib/supabase.ts`）。
- `POST /api/chat` に Bearer トークン検証・有効アカウント確認・呼出者クライアントでのデータ読取・個人情報/健康情報除外・ローカル AI 優先・`ALLOW_EXTERNAL_AI=true` 時のみ外部 AI 許可のガードを実装（`src/app/api/chat/route.ts`, `src/components/chat-assistant.tsx`）。
- `cancelProductionPlanTx` を `planned` のみに限定し、`in_progress` / `completed` の取消・完了済 Lot 一括書換え・原材料自動返却をアプリ側で抑止（`src/lib/erp-transactions.ts`, `src/app/production/page.tsx`, `src/components/production/ProductionDialogs.tsx`）。
- 在庫個別調整および一括棚卸保存に物理確認済みチェックを必須化（`src/components/inventory/InventoryDialogs.tsx`, `src/app/inventory/page.tsx`）。
- 監査ログ（`/audit-logs`）を `admin` 限定（Fail Closed）とし、Append-only・5年保持方針を表示。
- 来場者記録（`/visitor-logs`）を `admin` 限定とし、健康項目（熱・吐き気・下痢）を `can_view_health_info` による明示許可制として検索列・一覧・印刷 PDF・編集モーダル・保存ペイロードすべてで分離。
- 操作マニュアル（`/manual`）に 2026年12月27日版方針・障害報告テンプレートを反映。
- 2026-12-28 利便性・品質強化（`src/lib/bakery-domain.ts`, `src/__tests__/domain.test.ts`）:
  - 日付文字列処理を `src/lib/date-utils.ts`（JSTローカル基準）へ統一し、`toISOString().split('T')[0]` 残存箇所を解消。
  - 非ブロッキング通知・確認ダイアログ（`FeedbackProvider` / `useFeedback`）を導入（出荷画面・一括棚卸から順次移行）。
  - 出荷引当画面に「必要残存賞味期限フィルタ」とワンクリック「FEFO仮引当提案」・残存期限バッジを追加。
  - 製品在庫画面に「賞味期限エイジング区分サマリ＆フィルタ（4年以上 / 3〜4年 / 1〜3年 / 1年未満 / 期限超過）」を追加。
  - 入荷・発注画面の不足推奨パネルにリードタイム逆算推奨発注日と最小発注単位丸め（MOQ）を表示し、下書き反映（人が確認・確定）へ整備。
  - 製造管理モーダルに BOM 展開ベースの「仕込み計量シート（印刷対応）」と実績入力時の「歩留まり率（%）・差異」表示を追加。
  - トレーサビリティ画面に URL `?lot=` 自動検索、カメラ QR 読取（非対応環境は日本語フォールバック）、監査一括パック印刷(PDF)を追加。
  - ヘッダーに `Ctrl+K` / `Cmd+K` 横断検索・クイック移動（`CommandPalette`、個人情報/健康情報/監査ログ除外・Fail Closed）を追加。
  - ダッシュボードにロール別表示タブ（全体 / 営業・事務 / 製造 / 倉庫）および「製造完了Lotの未入力HACCP・未取込加熱CSV」検知パネルを追加。
  - 業務ロジック単体テスト（`npm test`）を整備。

## 2. 実DB・インフラ未確認事項（完了扱い禁止）

- production / staging Supabase に対する接続・変更・SQL 適用は未実施。
- `user_profiles` テーブルの実在・スキーマ・RLS 状態は未確認。
- 既存 `cancel_production_plan` RPC や `haccp_audit_logs` の trigger・Append-only 制約・`GRANT`・`SECURITY DEFINER`・`owner` 権限は未確認。
- 特別取消・緊急解除に必要な DB 側の再認証・対象・影響プレビュー digest・期限・一回性検証は未実装（保留中）。
- ローカル AI サーバーおよび本番ホスティング・Worker/Outbox・バックアップ復元試験は未実施。
