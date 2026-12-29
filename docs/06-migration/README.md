# データ移行・`user_profiles` 承認待ちドラフト（DEV-014）

| 項目 | 内容 |
| --- | --- |
| 文書ID | DEV-014 |
| 版数 | 1.0（ドラフト・**未適用**） |
| 作成日 / 更新日 | 2026-12-27 |
| 作成者 / 確認者 / 承認者 | プロジェクト担当 / 未確認 / 未承認 |
| 変更概要 | 移行手順の骨子と `user_profiles` スキーマ案（個別承認待ち） |

> **警告**: 本文書の SQL は**未適用のドラフト**です。対象環境・対象 migration・実行コマンド・実行者・時間帯・バックアップ・切戻しを明記した個別承認なしに、staging / 本番 DB へ適用してはいけません。

## 1. 事前確認（未確認事項）

- 実 DB の RLS・GRANT・RPC `EXECUTE`・`SECURITY DEFINER`・trigger・constraint・`owner` 権限を別々に確認する。
- 既存 `cancel_production_plan` RPC は計画削除・原材料返却・製品在庫減算を伴う候補として確認されており、特別取消に流用しない。
- 旧環境の保全・試験移行・数量/Lot/履歴/添付の照合結果が揃うまで切替を行わない。

## 2. `user_profiles` 承認待ちドラフト SQL（参考・未適用）

```sql
-- 個別承認・staging 検証前のドラフト（そのまま本番適用しないこと）
CREATE TABLE IF NOT EXISTS public.user_profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
    role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('admin', 'viewer')),
    is_active BOOLEAN NOT NULL DEFAULT false,
    can_view_health_info BOOLEAN NOT NULL DEFAULT false,
    display_name TEXT,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

-- 自分自身のプロフィール参照のみ許可（管理者による更新・権限付与は別途審査・設計）
CREATE POLICY "user_profiles_select_self"
ON public.user_profiles
FOR SELECT
USING (auth.uid() = id);
```

## 3. 切替・切戻しチェック

- 試験移行で件数・在庫残高・Lot・受注残・監査履歴・健康情報分離を照合する。
- 最後の有効 `admin` が停止・削除・降格されない制約を DB 側で検証する。
- 異常時は追加更新を停止し、承認された復元・切戻し手順を実行する（固定パスワードや `localStorage` へは戻さない）。
