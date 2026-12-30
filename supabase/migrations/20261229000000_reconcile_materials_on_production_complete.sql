-- ============================================================
-- 製造完了時に計画ケース数と実績完成数の差分に応じた資材在庫を原子的に調整する RPC 拡張
-- ※原材料（basis_type = 'production_qty'）は仕込時に確定消費済みのため自動調整しない。
-- ※既存の3引数呼び出しと曖昧にならないよう、旧シグネチャを削除してからデフォルト引数付きで再定義する。
-- ============================================================

drop function if exists public.complete_production_plan(text, integer, integer);

create or replace function public.complete_production_plan(
  p_plan_id text,
  p_actual_cs integer,
  p_actual_piece integer default 0,
  p_material_adjustments jsonb default '[]'::jsonb
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_plan public.production_plans%rowtype;
  v_unit_per_cs integer;
  v_total_actual_pcs integer;
  v_keep_packs integer;
  v_add_pcs integer;
  v_existing_stock record;
  v_manage_no text;
  v_adj jsonb;
  v_item_id text;
  v_delta_qty numeric;
  v_current_item_qty numeric;
  v_after_item_qty numeric;
  v_reason text;
begin
  if p_actual_cs is null or p_actual_cs < 0 or coalesce(p_actual_piece, 0) < 0 then
    raise exception '実績ケース数・端数パックには0以上の整数を指定してください。';
  end if;

  if p_actual_cs = 0 and coalesce(p_actual_piece, 0) = 0 then
    raise exception '実績数が0になっています。';
  end if;

  if p_material_adjustments is not null and jsonb_typeof(p_material_adjustments) <> 'array' then
    raise exception '資材差分調整データの形式が不正です。';
  end if;

  select *
    into v_plan
    from public.production_plans
   where id = p_plan_id
   for update;

  if not found then
    raise exception '製造計画が見つかりません。';
  end if;

  if v_plan.status = 'completed' then
    raise exception 'この計画はすでに完了済みです。';
  end if;

  select coalesce(unit_per_cs, 24)
    into v_unit_per_cs
    from public.products
   where id = v_plan.product_id;

  v_unit_per_cs := coalesce(v_unit_per_cs, 24);
  v_total_actual_pcs := (p_actual_cs * v_unit_per_cs) + (coalesce(p_actual_piece, 0) * 2);

  if v_plan.product_id like 'MA%' or v_plan.product_id like 'FD%' then
    v_keep_packs := 5;
  else
    v_keep_packs := 10;
  end if;

  v_add_pcs := v_total_actual_pcs - (v_keep_packs * 2);
  if v_add_pcs < 0 then
    raise exception '実績数(%パック)がキープサンプル必要数(%パック)を下回っています。',
      floor(v_total_actual_pcs / 2), v_keep_packs;
  end if;

  select id, total_pieces
    into v_existing_stock
    from public.product_stocks
   where lot_code = v_plan.lot_code
   for update;

  if found then
    update public.product_stocks
       set total_pieces = v_existing_stock.total_pieces + v_add_pcs
     where id = v_existing_stock.id;

    insert into public.inventory_adjustments (product_id, lot_code, before_qty, after_qty, reason)
    values (
      v_plan.product_id,
      v_plan.lot_code,
      v_existing_stock.total_pieces,
      v_existing_stock.total_pieces + v_add_pcs,
      '製造完成 (サンプル引当後)'
    );
  else
    insert into public.product_stocks (lot_code, product_id, total_pieces, expiry_date)
    values (v_plan.lot_code, v_plan.product_id, v_add_pcs, v_plan.expiry_date);

    insert into public.inventory_adjustments (product_id, lot_code, before_qty, after_qty, reason)
    values (
      v_plan.product_id,
      v_plan.lot_code,
      0,
      v_add_pcs,
      '製造完成 (新規Lot / サンプル引当後)'
    );
  end if;

  -- 資材の実績差分調整（delta_qty = 実績消費 - 計画消費。正なら追加減算、負なら未使用分の戻し）
  if p_material_adjustments is not null then
    for v_adj in select * from jsonb_array_elements(p_material_adjustments)
    loop
      v_item_id := nullif(trim(coalesce(v_adj->>'item_id', '')), '');
      if v_item_id is null then
        continue;
      end if;

      v_delta_qty := coalesce((v_adj->>'delta_qty')::numeric, 0);
      if v_delta_qty = 'NaN'::numeric then
        raise exception '資材差分数量が不正です (item_id: %)。', v_item_id;
      end if;

      v_delta_qty := round(v_delta_qty, 4);
      if v_delta_qty = 0 then
        continue;
      end if;

      if not exists (select 1 from public.items where id = v_item_id) then
        raise exception '調整対象の資材品目が見つかりません (item_id: %)。', v_item_id;
      end if;

      select quantity
        into v_current_item_qty
        from public.item_stocks
       where item_id = v_item_id
       for update;

      v_current_item_qty := coalesce(v_current_item_qty, 0);
      v_after_item_qty := round((v_current_item_qty - v_delta_qty)::numeric, 4);

      insert into public.item_stocks (item_id, quantity)
      values (v_item_id, v_after_item_qty)
      on conflict (item_id) do update
        set quantity = excluded.quantity;

      v_reason := nullif(trim(coalesce(v_adj->>'reason', '')), '');
      if v_reason is null then
        v_reason := '製造実績差分の資材調整 (Lot: ' || coalesce(v_plan.lot_code, '') || ')';
      end if;

      insert into public.inventory_adjustments (item_id, before_qty, after_qty, reason)
      values (
        v_item_id,
        v_current_item_qty,
        v_after_item_qty,
        v_reason
      );
    end loop;
  end if;

  v_manage_no := 'KS-' || v_plan.lot_code || '-' || lpad((floor(random() * 1000))::int::text, 3, '0');

  insert into public.keep_samples (
    lot_code, product_id, management_no, saved_quantity, used_quantity, production_date, expiry_date
  ) values (
    v_plan.lot_code,
    v_plan.product_id,
    v_manage_no,
    v_keep_packs,
    0,
    v_plan.production_date,
    v_plan.expiry_date
  );

  update public.production_plans
     set status = 'completed',
         actual_cs = p_actual_cs,
         actual_piece = coalesce(p_actual_piece, 0)
   where id = p_plan_id;

  return v_keep_packs;
end;
$$;
