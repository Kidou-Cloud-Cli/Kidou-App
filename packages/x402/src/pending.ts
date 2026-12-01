import type { Db } from "@kidou/core";
import { ensurePaymentsTable } from "./verify";

/** Thrown by a settler when the transaction was sent but not confirmed in time. The money may still move. */
export class SettlementPending extends Error {
  name = "SettlementPending";
  constructor(readonly txHash: `0x${string}`) { super(`settlement pending: ${txHash}`); }
}

/**
 * Background job: for every payment left 'submitted', check its transaction. Confirmed -> credit the payer once
 * (credit is idempotent by tx hash) and mark settled. Reverted -> free the nonce. Still pending -> leave it.
 */
export async function reconcilePayments(
  db: Db,
  txStatus: (hash: `0x${string}`) => Promise<"success" | "reverted" | "pending">,
  credit: (payer: `0x${string}`, amount: bigint, txHash: `0x${string}`) => void,
): Promise<void> {
  ensurePaymentsTable(db);
  const rows = db.prepare("SELECT nonce, payer, amount, tx_hash FROM payments WHERE status = 'submitted'").all() as { nonce: string; payer: string; amount: string; tx_hash: string }[];
  for (const r of rows) {
    const s = await txStatus(r.tx_hash as `0x${string}`).catch(() => "pending" as const);
    if (s === "success") {
      credit(r.payer as `0x${string}`, BigInt(r.amount), r.tx_hash as `0x${string}`);
      db.prepare("UPDATE payments SET status = 'settled' WHERE nonce = ?").run(r.nonce);
    } else if (s === "reverted") {
      db.prepare("DELETE FROM payments WHERE nonce = ?").run(r.nonce);
    }
  }
}
