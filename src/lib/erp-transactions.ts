import { supabase } from "@/lib/supabase";
import { calculateBomRequirement, displayToPcs, roundQuantity } from "@/lib/bom-calculator";

function isMissingRpcError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message && error.message.includes("Could not find the function"))
  );
}

/**
 * 製造開始トランザクション:
 * 1. PostgreSQL RPC `start_production_plan` を優先して原子的実行
 * 2. RPC未適用環境ではガード付きフォールバック実行
 */
export async function startProductionPlanTx(plan: {
  id: string;
  product_id: string;
  production_kg: number;
  planned_cs: number;
  lot_code: string;
  status: string;
}): Promise<void> {
  if (plan.status !== "planned") {
    throw new Error("この計画はすでに製造開始または完了しています。");
  }

  const { error } = await supabase.rpc("start_production_plan", {
    p_plan_id: plan.id,
  });

  if (!error) return;
  if (!isMissingRpcError(error)) {
    throw new Error(error.message);
  }

  // Fallback for environments where 20261213000000 migration is not yet applied
  const { data: currentPlan, error: planReadError } = await supabase
    .from("production_plans")
    .select("status")
    .eq("id", plan.id)
    .single();
  if (planReadError) throw new Error(planReadError.message);
  if (currentPlan?.status !== "planned") {
    throw new Error("この計画はすでに他の端末で開始されています。");
  }

  const { error: statusLockError } = await supabase
    .from("production_plans")
    .update({ status: "in_progress" })
    .eq("id", plan.id)
    .eq("status", "planned");
  if (statusLockError) throw new Error(statusLockError.message);

  const { data: boms, error: bomError } = await supabase
    .from("bom")
    .select("*")
    .eq("product_id", plan.product_id);
  if (bomError) throw new Error(bomError.message);

  for (const bom of boms ?? []) {
    const requiredQty = calculateBomRequirement(
      bom.usage_rate,
      bom.basis_type,
      plan.production_kg,
      plan.planned_cs,
    );
    const { data: stock } = await supabase
      .from("item_stocks")
      .select("quantity")
      .eq("item_id", bom.item_id)
      .maybeSingle();
    const currentQty = Number(stock?.quantity) || 0;
    const afterQty = roundQuantity(currentQty - requiredQty);

    const { error: stockErr } = await supabase
      .from("item_stocks")
      .upsert({ item_id: bom.item_id, quantity: afterQty }, { onConflict: "item_id" });
    if (stockErr) throw new Error(stockErr.message);

    const { error: adjErr } = await supabase.from("inventory_adjustments").insert({
      item_id: bom.item_id,
      before_qty: currentQty,
      after_qty: afterQty,
      reason: `製造消費 (Lot: ${plan.lot_code})`,
    });
    if (adjErr) throw new Error(adjErr.message);
  }
}

export type MaterialAdjustmentInput = {
  item_id: string;
  planned_qty: number;
  actual_qty: number;
  /** actual_qty - planned_qty（正: 追加消費のため減算、負: 未使用分の戻し） */
  delta_qty: number;
  reason?: string;
};

async function applyMaterialVarianceAdjustments(
  adjustments: MaterialAdjustmentInput[],
  lotCode: string,
): Promise<number> {
  let appliedCount = 0;
  for (const adj of adjustments) {
    const delta = roundQuantity(adj.delta_qty, 4);
    if (!adj.item_id || !Number.isFinite(delta) || delta === 0) continue;

    const { data: stock, error: stockReadErr } = await supabase
      .from("item_stocks")
      .select("quantity")
      .eq("item_id", adj.item_id)
      .maybeSingle();
    if (stockReadErr) {
      throw new Error(`資材在庫の取得に失敗しました (${adj.item_id}): ${stockReadErr.message}`);
    }

    const currentQty = Number(stock?.quantity) || 0;
    const afterQty = roundQuantity(currentQty - delta, 4);

    const { error: stockErr } = await supabase
      .from("item_stocks")
      .upsert({ item_id: adj.item_id, quantity: afterQty }, { onConflict: "item_id" });
    if (stockErr) {
      throw new Error(`資材在庫の更新に失敗しました (${adj.item_id}): ${stockErr.message}`);
    }

    const { error: adjErr } = await supabase.from("inventory_adjustments").insert({
      item_id: adj.item_id,
      before_qty: currentQty,
      after_qty: afterQty,
      reason: adj.reason || `製造実績差分の資材調整 (Lot: ${lotCode})`,
    });
    if (adjErr) {
      throw new Error(`資材調整履歴の登録に失敗しました (${adj.item_id}): ${adjErr.message}`);
    }
    appliedCount += 1;
  }
  return appliedCount;
}

/**
 * 製造完了トランザクション
 */
export async function completeProductionPlanTx(params: {
  planId: string;
  productId: string;
  lotCode: string;
  productionDate: string;
  expiryDate: string;
  unitPerCs: number;
  actualCs: number;
  actualPiece: number;
  materialAdjustments?: MaterialAdjustmentInput[];
}): Promise<{ keepQuantityPacks: number; adjustedMaterialCount: number }> {
  const defaultKeepPacks =
    params.productId.startsWith("MA") || params.productId.startsWith("FD") ? 5 : 10;
  const activeAdjustments = (params.materialAdjustments ?? []).filter(
    (adj) => adj.item_id && Number.isFinite(adj.delta_qty) && roundQuantity(adj.delta_qty, 4) !== 0,
  );
  const rpcAdjustments = activeAdjustments.map((adj) => ({
    item_id: adj.item_id,
    planned_qty: adj.planned_qty,
    actual_qty: adj.actual_qty,
    delta_qty: roundQuantity(adj.delta_qty, 4),
    reason: adj.reason || `製造実績差分の資材調整 (Lot: ${params.lotCode})`,
  }));

  // 1. 最新4引数RPC（資材差分調整まで1トランザクションで原子実行）
  const { data: v2Data, error: v2Error } = await supabase.rpc("complete_production_plan", {
    p_plan_id: params.planId,
    p_actual_cs: params.actualCs,
    p_actual_piece: params.actualPiece,
    p_material_adjustments: rpcAdjustments,
  });

  if (!v2Error) {
    return {
      keepQuantityPacks: typeof v2Data === "number" ? v2Data : defaultKeepPacks,
      adjustedMaterialCount: rpcAdjustments.length,
    };
  }
  if (!isMissingRpcError(v2Error)) {
    throw new Error(v2Error.message);
  }

  // 2. 旧3引数RPCが存在する環境（新マイグレーション未適用時）
  const { data: legacyData, error: legacyError } = await supabase.rpc("complete_production_plan", {
    p_plan_id: params.planId,
    p_actual_cs: params.actualCs,
    p_actual_piece: params.actualPiece,
  });

  if (!legacyError) {
    let adjustedMaterialCount = 0;
    if (rpcAdjustments.length > 0) {
      try {
        adjustedMaterialCount = await applyMaterialVarianceAdjustments(
          rpcAdjustments,
          params.lotCode,
        );
      } catch (adjErr) {
        const detail = adjErr instanceof Error ? adjErr.message : "不明なエラー";
        throw new Error(
          `製造完了と製品在庫加算は完了しましたが、資材差分調整でエラーが発生しました。在庫画面で確認してください: ${detail}`,
        );
      }
    }
    return {
      keepQuantityPacks: typeof legacyData === "number" ? legacyData : defaultKeepPacks,
      adjustedMaterialCount,
    };
  }
  if (!isMissingRpcError(legacyError)) {
    throw new Error(legacyError.message);
  }

  // 3. RPC未適用環境のフォールバック
  const totalActualPcs = displayToPcs(params.actualCs, params.actualPiece, params.unitPerCs);
  const keepQuantityPacks = defaultKeepPacks;
  const addPcsToStock = totalActualPcs - keepQuantityPacks * 2;

  if (addPcsToStock < 0) {
    throw new Error(
      `実績数(${Math.floor(totalActualPcs / 2)}パック)が、キープサンプル必要数(${keepQuantityPacks}パック)を下回っています。`,
    );
  }

  const { data: lockedPlan, error: lockError } = await supabase
    .from("production_plans")
    .update({
      status: "completed",
      actual_cs: params.actualCs,
      actual_piece: params.actualPiece,
    })
    .eq("id", params.planId)
    .neq("status", "completed")
    .select("id")
    .maybeSingle();

  if (lockError) throw new Error(lockError.message);
  if (!lockedPlan) {
    throw new Error("この製造計画はすでに完了済みです。");
  }

  const { data: existingStock } = await supabase
    .from("product_stocks")
    .select("id, total_pieces")
    .eq("lot_code", params.lotCode)
    .maybeSingle();

  if (existingStock) {
    await supabase
      .from("product_stocks")
      .update({ total_pieces: existingStock.total_pieces + addPcsToStock })
      .eq("id", existingStock.id);
    await supabase.from("inventory_adjustments").insert({
      product_id: params.productId,
      lot_code: params.lotCode,
      before_qty: existingStock.total_pieces,
      after_qty: existingStock.total_pieces + addPcsToStock,
      reason: "製造完成 (サンプル引当後)",
    });
  } else {
    await supabase.from("product_stocks").insert({
      lot_code: params.lotCode,
      product_id: params.productId,
      total_pieces: addPcsToStock,
      expiry_date: params.expiryDate,
    });
    await supabase.from("inventory_adjustments").insert({
      product_id: params.productId,
      lot_code: params.lotCode,
      before_qty: 0,
      after_qty: addPcsToStock,
      reason: "製造完成 (新規Lot / サンプル引当後)",
    });
  }

  const randomManageNo = `KS-${params.lotCode}-${Math.floor(Math.random() * 1000)
    .toString()
    .padStart(3, "0")}`;
  const { error: ksError } = await supabase.from("keep_samples").insert({
    lot_code: params.lotCode,
    product_id: params.productId,
    management_no: randomManageNo,
    saved_quantity: keepQuantityPacks,
    used_quantity: 0,
    production_date: params.productionDate,
    expiry_date: params.expiryDate,
  });
  if (ksError) {
    console.error("キープサンプル登録エラー:", ksError);
  }

  let adjustedMaterialCount = 0;
  if (rpcAdjustments.length > 0) {
    try {
      adjustedMaterialCount = await applyMaterialVarianceAdjustments(
        rpcAdjustments,
        params.lotCode,
      );
    } catch (adjErr) {
      const detail = adjErr instanceof Error ? adjErr.message : "不明なエラー";
      throw new Error(
        `製造完了と製品在庫加算は完了しましたが、資材差分調整でエラーが発生しました。在庫画面で確認してください: ${detail}`,
      );
    }
  }

  return { keepQuantityPacks, adjustedMaterialCount };
}

/**
 * 製造計画の通常取消トランザクション（開始前 planned のみ許可）
 *
 * 設計原則に基づき以下を禁止する:
 * - 製造中（in_progress）・完了済（completed）の計画削除や直接上書き
 * - 使用済み原材料の自動返却（現物確認された未使用分のみ別処理）
 * - 完成済み・出荷済み製品在庫の自動減算
 * - 特別取消への通常取消RPC（cancel_production_plan）の流用
 */
export async function cancelProductionPlanTx(plan: {
  id: string;
  product_id: string;
  production_kg: number;
  planned_cs: number;
  actual_cs?: number | null;
  actual_piece?: number | null;
  lot_code: string;
  status: string;
  products?: { unit_per_cs?: number };
}): Promise<void> {
  if (plan.status !== "planned") {
    throw new Error(
      "製造中・完了済みの計画は通常取消できません。確定済み履歴・Lotの削除・上書き、原材料の自動返却、製品在庫の自動減算は禁止されています。特別取消・緊急解除はDB側の再認証・影響プレビューdigest・期限・一回性検証が未確認のため実装保留中です。",
    );
  }

  // DB側の最新状態を確認し、すでに開始・完了している場合はFail Closedで拒否する
  const { data: latestPlan, error: readErr } = await supabase
    .from("production_plans")
    .select("status")
    .eq("id", plan.id)
    .maybeSingle();

  if (readErr) {
    throw new Error(`計画状態を確認できないため中止しました（Fail Closed）: ${readErr.message}`);
  }
  if (!latestPlan || latestPlan.status !== "planned") {
    throw new Error("この計画はすでに開始済み・完了済みまたは存在しないため、通常取消できません。");
  }

  const { error } = await supabase.rpc("cancel_production_plan", {
    p_plan_id: plan.id,
  });

  if (!error) return;
  if (!isMissingRpcError(error)) {
    throw new Error(error.message);
  }

  // Fallback（planned状態であることを条件に削除。原材料・製品在庫の自動変更は一切行わない）
  const { data: deletedRows, error: deleteErr } = await supabase
    .from("production_plans")
    .delete()
    .eq("id", plan.id)
    .eq("status", "planned")
    .select("id");
  if (deleteErr) throw new Error(deleteErr.message);
  if (!deletedRows || deletedRows.length === 0) {
    throw new Error("計画状態が変更されているため削除を中止しました。画面を再読み込みしてください。");
  }
}

export type ShipmentLineInput = {
  order_id: string;
  stock_id: string;
  lot_code: string;
  product_id: string;
  expiry_date: string;
  current_total_pieces: number;
  unit_per_cs: number;
  qty_cs: number;
  qty_piece: number;
};

/**
 * 出荷確定トランザクション
 */
export async function processShipmentTx(params: {
  shipDateTimeStr: string;
  customerName: string;
  completeOrderIds: string[];
  lines: ShipmentLineInput[];
}): Promise<void> {
  const rpcItems = params.lines.map((line) => ({
    order_id: line.order_id,
    stock_id: line.stock_id,
    qty_cs: line.qty_cs,
    qty_piece: line.qty_piece,
  }));

  const { error } = await supabase.rpc("process_shipment", {
    p_ship_date_time: params.shipDateTimeStr,
    p_customer_name: params.customerName,
    p_complete_order_ids: params.completeOrderIds,
    p_items: rpcItems,
  });

  if (!error) return;
  if (!isMissingRpcError(error)) {
    throw new Error(error.message);
  }

  // Fallback
  const shipDateCompact = params.shipDateTimeStr.slice(0, 10).replace(/-/g, "");
  const stockUpdates: Array<{ id: string; lot_code: string; product_id: string; expiry_date: string; total_pieces: number }> = [];
  const stockDeletes: string[] = [];
  const shipmentInserts: Array<{ id: string; order_id: string; ship_date: string; lot_code: string; qty_cs: number; qty_piece: number; status: string }> = [];
  const historyInserts: Array<{ product_id: string; lot_code: string; before_qty: number; after_qty: number; reason: string }> = [];

  for (const line of params.lines) {
    const shipTotalPcs = displayToPcs(line.qty_cs, line.qty_piece, line.unit_per_cs);
    if (shipTotalPcs > line.current_total_pieces) {
      throw new Error(`Lot[${line.lot_code}] の出荷数(${shipTotalPcs}個)が現在庫(${line.current_total_pieces}個)を超えています！`);
    }

    const newTotalPcs = line.current_total_pieces - shipTotalPcs;
    if (newTotalPcs <= 0) {
      stockDeletes.push(line.stock_id);
    } else {
      stockUpdates.push({
        id: line.stock_id,
        lot_code: line.lot_code,
        product_id: line.product_id,
        expiry_date: line.expiry_date,
        total_pieces: newTotalPcs,
      });
    }

    const random4 = Math.floor(Math.random() * 10000).toString().padStart(4, "0");
    shipmentInserts.push({
      id: `SHP-${shipDateCompact}-${random4}`,
      order_id: line.order_id,
      ship_date: params.shipDateTimeStr,
      lot_code: line.lot_code,
      qty_cs: line.qty_cs,
      qty_piece: line.qty_piece,
      status: "shipped",
    });

    historyInserts.push({
      product_id: line.product_id,
      lot_code: line.lot_code,
      before_qty: line.current_total_pieces,
      after_qty: newTotalPcs,
      reason: `出荷 (${params.customerName}様宛)`,
    });
  }

  if (stockUpdates.length > 0) {
    const { error: err } = await supabase.from("product_stocks").upsert(stockUpdates, { onConflict: "id" });
    if (err) throw new Error(err.message);
  }
  if (stockDeletes.length > 0) {
    const { error: err } = await supabase.from("product_stocks").delete().in("id", stockDeletes);
    if (err) throw new Error(err.message);
  }
  if (shipmentInserts.length > 0) {
    const { error: err } = await supabase.from("shipments").insert(shipmentInserts);
    if (err) throw new Error(err.message);
  }
  if (historyInserts.length > 0) {
    const { error: err } = await supabase.from("inventory_adjustments").insert(historyInserts);
    if (err) throw new Error(err.message);
  }
  if (params.completeOrderIds.length > 0) {
    const { error: err } = await supabase
      .from("orders")
      .update({ status: "shipped" })
      .in("id", params.completeOrderIds);
    if (err) throw new Error(err.message);
  }
}

/**
 * 入荷確定トランザクション
 */
export async function confirmArrivalTx(arrival: {
  id: string;
  item_id: string;
  quantity: number;
  expected_date: string;
}): Promise<void> {
  const { error } = await supabase.rpc("confirm_arrival", {
    p_arrival_id: arrival.id,
  });

  if (!error) return;
  if (!isMissingRpcError(error)) {
    throw new Error(error.message);
  }

  // Fallback
  const { data: lockedArrival, error: lockErr } = await supabase
    .from("arrivals")
    .update({ status: "arrived" })
    .eq("id", arrival.id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (lockErr) throw new Error(lockErr.message);
  if (!lockedArrival) {
    throw new Error("この入荷予定はすでに入荷確定済みです。");
  }

  const { data: stock } = await supabase
    .from("item_stocks")
    .select("quantity")
    .eq("item_id", arrival.item_id)
    .maybeSingle();
  const currentQty = Number(stock?.quantity) || 0;
  const afterQty = roundQuantity(currentQty + Number(arrival.quantity));

  const { error: stockErr } = await supabase
    .from("item_stocks")
    .upsert({ item_id: arrival.item_id, quantity: afterQty }, { onConflict: "item_id" });
  if (stockErr) throw new Error(stockErr.message);

  const { error: adjErr } = await supabase.from("inventory_adjustments").insert({
    item_id: arrival.item_id,
    before_qty: currentQty,
    after_qty: afterQty,
    reason: `入荷処理 (${arrival.expected_date}分)`,
  });
  if (adjErr) throw new Error(adjErr.message);
}

