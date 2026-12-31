import { useState } from "react";
import { Store } from "lucide-react";
import { Interface } from "ethers";
import { signMLDSA65 } from "../lib/pq.js";
import { SIGIL_VAULT_ABI, computeRedeemDigest } from "../lib/contracts.js";
import { computeCommercialFeeSplit } from "../lib/merkle.js";
import { SendError, amountText, billNumber, loadVoucher, send } from "../lib/live.js";
import { DEPLOYED } from "../lib/xlayer.js";
import { t } from "../lib/i18n.js";
import { Button, Tag, TxNotice, friendlyError, nextPaint } from "./ui.jsx";

const vault = new Interface(SIGIL_VAULT_ABI);

/** The demo payment: a fifth of a voucher, so 0.0001 OKB of the public campaign's 0.0005. */
export const demoSpend = (campaign, voucher) => {
  const fifth = campaign.voucherAmount / 5n;
  return voucher.balance < fifth ? voucher.balance : fifth;
};

/** What the vault says it paid, from the payment's own receipt. */
function paidFrom(receipt) {
  for (const log of receipt.logs) {
    const parsed = vault.parseLog(log);
    if (parsed?.name === "VoucherRedeemed") return { net: parsed.args.merchantNet, fee: parsed.args.protocolFee };
  }
  return null;
}

/** Spends part of a public-campaign voucher at the demo shop. The relayer always pays the gas. */
export default function QuickSpend({ identity, campaign, voucher, onPaid }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const amount = demoSpend(campaign, voucher);
  const split = computeCommercialFeeSplit(amount);
  const money = (units) => `${amountText(units, campaign.decimals, 10)} ${campaign.symbol}`;
  const usable = voucher.active && amount > 0n && !campaign.frozen && campaign.expiresAt > Date.now() / 1000;
  const shown = status?.paid || { net: split.merchantNet, fee: split.fee };

  if (!usable && !status) return null;

  async function handleSpend() {
    setBusy(true);
    setStatus(null);
    await nextPaint();
    let hash = "";
    try {
      // Read again, so a payment made a moment ago doesn't leave this one with an old number.
      const now = await loadVoucher(campaign.id, identity.fingerprint);
      if (!now.active || now.balance < amount) throw new SendError("InsufficientVoucherBalance");
      const bill = {
        voucherId: now.voucherId,
        merchant: DEPLOYED.demoShop,
        amount,
        billId: billNumber("demo-shop"),
        nonce: now.nonce,
        deadline: Math.floor(Date.now() / 1000) + 3600,
      };
      const digest = computeRedeemDigest({ vaultAddress: DEPLOYED.vaultAddress, ...bill });
      const { receipt } = await send({
        contract: "vault",
        call: "redeemVoucher",
        args: [{ ...bill, mlDsaPubKey: identity.publicKeyHex, mlDsaSig: signMLDSA65(digest, identity.secretKey).signatureHex }],
        wallet: null,
        onHash: (h) => setStatus({ hash: (hash = h) }),
      });
      const paid = paidFrom(receipt);
      setStatus({ hash, paid, done: t("Shop paid on X Layer") });
      const counts = await onPaid();
      if (counts) setStatus({ hash, paid, counts, done: t("Shop paid on X Layer") });
    } catch (err) {
      setStatus({ hash, error: friendlyError(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="quick-spend">
      <div className="quick-head">
        <h3>{t("Now spend some of it")}</h3>
        <Tag tone="green">{t("Free gas")}</Tag>
      </div>
      <p>{t("Pay our demo shop with one signature. It's a real payment on X Layer.")}</p>
      <div className="fee-split" role="img" aria-label={t("99.5% to the shop, 0.5% to SigilPay")}>
        <i />
        <i />
      </div>
      <dl className="fee-parts">
        <div>
          <dt>{t("Shop gets 99.5%")}</dt>
          <dd>{money(shown.net)}</dd>
        </div>
        <div>
          <dt>{t("SigilPay fee 0.5%")}</dt>
          <dd>{money(shown.fee)}</dd>
        </div>
      </dl>
      {usable && (
        <Button variant="primary" icon={Store} busy={busy} disabled={busy} onClick={handleSpend}>
          {busy
            ? t("Paying the shop")
            : status?.done
              ? t("Spend {amount} again", { amount: money(amount) })
              : t("Spend {amount} at a demo shop", { amount: money(amount) })}
        </Button>
      )}
      <TxNotice status={status} failTitle={t("The payment didn't go through")}>
        {status?.counts && (
          <p>
            {t("Verified transactions on your SigilPass: {before} → {after}", {
              before: status.counts.before,
              after: status.counts.after,
            })}
          </p>
        )}
      </TxNotice>
    </div>
  );
}
