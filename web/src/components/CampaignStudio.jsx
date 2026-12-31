import React, { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import {
  Interface,
  ZeroAddress,
  ZeroHash,
  hexlify,
  isAddress,
  keccak256,
  parseUnits,
  randomBytes,
  solidityPackedKeccak256,
  toUtf8Bytes,
} from "ethers";
import { Coins, Download, KeyRound, Printer, Rocket, Send } from "lucide-react";
import { parseAndAuditRoster } from "../lib/merkle.js";
import { signMLDSA65 } from "../lib/pq.js";
import { encodeProof } from "../lib/sbtSvg.js";
import { createGuardianKeys, exportGuardianKeys, signPair } from "../lib/guardianKeys.js";
import { SIGIL_VAULT_ABI, computeGuardianDigest } from "../lib/contracts.js";
import { DEPLOYED, TOKENS } from "../lib/xlayer.js";
import {
  LIVE,
  amountText,
  approveToken,
  assetInfo,
  loadCampaign,
  loadToken,
  read,
  saveCampaign,
  savedCampaigns,
  send,
} from "../lib/live.js";
import { useLive } from "../lib/useLive.js";
import { download } from "../lib/download.js";
import { k, t } from "../lib/i18n.js";
import { parseAmount } from "./SpendingPasses.jsx";
import { dateText } from "./ClaimAndSBT.jsx";
import {
  Button,
  CopyButton,
  Field,
  Hash,
  Notice,
  PageHead,
  SectionHead,
  Segmented,
  Sigil,
  Tag,
  TxNotice,
  Voucher,
  friendlyError,
  useToast,
} from "./ui.jsx";

const SAMPLE_ROSTER = `Name,ID,Contact
Amina Hassan,KOL-101,@amina_xlayer
Amna Hassan,KOL-102,@amna_dev
Carlos Rivera,KOL-101,@carlos_okx
Lin Wei,KOL-104,@amina_xlayer
Priya Patel,KOL-105,@priya_builder
David Kim,KOL-106,@dkim_pump`;

const PREVIEW_CARDS = 4;
const vaultEvents = new Interface(SIGIL_VAULT_ABI);

const KEY_SETS = [
  { name: k("Everyday keys"), tone: "green", from: "ml" },
  { name: k("Cold keys"), tone: "blue", from: "slh" },
];

const myCampaigns = () => savedCampaigns().filter((c) => c.vault === DEPLOYED.vaultAddress);

const unitsOrZero = (text, decimals) => {
  try {
    return parseUnits(text.trim(), decimals);
  } catch {
    return 0n;
  }
};

const campaignIdFrom = (receipt) => {
  for (const entry of receipt.logs) {
    const parsed = vaultEvents.parseLog(entry);
    if (parsed?.name === "CampaignCreated") return parsed.args.campaignId;
  }
  throw new Error("CampaignCreated is missing from the receipt.");
};

export default function CampaignStudio({ guardianKeys, setGuardianKeys, wallet, onConnectWallet }) {
  const toast = useToast();
  const [mode, setMode] = useState("private-merkle");
  const [title, setTitle] = useState("X Layer community rebate");
  const [asset, setAsset] = useState("OKB");
  const [tokenAddress, setTokenAddress] = useState("");
  const [voucherAmount, setVoucherAmount] = useState(LIVE ? "0.001" : "0.05");
  const [count, setCount] = useState("10");
  const [days, setDays] = useState("14");
  const [accessCode, setAccessCode] = useState("XLAYERPQ");
  const [merchantPolicy, setMerchantPolicy] = useState("allowlist");
  const [shops, setShops] = useState("");
  const [rosterCsv, setRosterCsv] = useState(SAMPLE_ROSTER);
  const [guardiansBusy, setGuardiansBusy] = useState(false);
  const [keysSaved, setKeysSaved] = useState(false);
  const [cardQrs, setCardQrs] = useState({});
  const [showAllCards, setShowAllCards] = useState(false);
  const [mineList, setMineList] = useState(myCampaigns);
  const [openId, setOpenId] = useState("");
  const [status, setStatus] = useState(null);
  const [step, setStep] = useState("");
  const [refund, setRefund] = useState({});

  // The campaign on show: one that exists onchain, or null while drafting a new one.
  const active = mineList.find((c) => c.id === openId) || null;
  const isPrivate = active ? active.mode === "private-merkle" : mode === "private-merkle";
  const draftRoster = useMemo(() => parseAndAuditRoster(rosterCsv, 1, 1), [rosterCsv]);
  const liveRoster = useMemo(
    () => (active?.csv ? parseAndAuditRoster(active.csv, active.id, active.round, active.salt) : null),
    [active]
  );
  const roster = liveRoster || draftRoster;

  const origin = window.location.origin;
  const linkFor = (code, proof = []) =>
    `${origin}/?tab=claim#campaign=${active?.id ?? 1}&code=${encodeURIComponent(code)}${
      active && proof.length ? `&proof=${encodeProof(proof)}` : ""
    }`;
  const shareCode = active?.code ?? accessCode;
  const shareLink = linkFor(shareCode);
  const linksWork = !LIVE || Boolean(active);
  const dropHash = useMemo(() => keccak256(toUtf8Bytes(shareLink)), [shareLink]);

  const vouchers = isPrivate ? draftRoster.totalCount : Number(count);
  const total = Number(voucherAmount) * vouchers;
  const shopList = shops.split(/[\s,;]+/).filter(Boolean);
  const shopsOk = shopList.every((s) => isAddress(s));
  const tokenOk = asset !== "CUSTOM" || isAddress(tokenAddress.trim());
  const assetAddress =
    asset === "OKB" ? ZeroAddress : asset === "CUSTOM" ? (isAddress(tokenAddress.trim()) ? tokenAddress.trim() : "") : TOKENS[asset];
  const isToken = Boolean(assetAddress) && assetAddress !== ZeroAddress;
  const token = useLive(
    async () => (isToken && !active ? loadToken(assetAddress, wallet?.address) : null),
    [assetAddress, wallet?.address, Boolean(active)]
  );
  const tokenInfo = isToken && token.data?.asset === assetAddress ? token.data : null;
  const funding = tokenInfo ? unitsOrZero(voucherAmount, tokenInfo.decimals) * BigInt(Number.isInteger(vouchers) ? vouchers : 0) : 0n;
  const tooLittle = tokenInfo?.balance !== undefined && tokenInfo.balance < funding;
  const tokenReady = !LIVE || !isToken || (Boolean(tokenInfo) && !tooLittle);
  const isAntiDump = asset === "CUSTOM" && merchantPolicy === "allowlist";
  const countOk = isPrivate || (/^\d{1,5}$/.test(count.trim()) && Number(count) > 0);
  const daysOk = /^\d{1,3}$/.test(days.trim()) && Number(days) > 0;
  const draftOk = Number(voucherAmount) > 0 && vouchers > 0 && shopsOk && tokenOk && countOk && daysOk && tokenReady && title.trim();

  const symbol = active?.symbol || (asset === "CUSTOM" ? tokenInfo?.symbol || t("tokens") : asset);
  const shownAmount = active?.amount || voucherAmount;

  const states = useLive(
    async () => Object.fromEntries(await Promise.all(mineList.map(async (c) => [c.id, await loadCampaign(c.id)]))),
    [mineList]
  );

  useEffect(() => {
    if (!isPrivate || !linksWork) return undefined;
    let alive = true;
    Promise.all(
      roster.recipients.map(async (r) => [
        r.leaf,
        await QRCode.toDataURL(linkFor(r.secret, r.proof), { width: 336, margin: 0, errorCorrectionLevel: "L" }),
      ])
    )
      .then((entries) => alive && setCardQrs(Object.fromEntries(entries)))
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roster, isPrivate, linksWork, origin]);

  function applyAntiDump() {
    setMode("open-drop");
    setTitle(t("Holder rewards"));
    setAsset("CUSTOM");
    setVoucherAmount("100");
    setCount("100");
    setDays("30");
    setMerchantPolicy("allowlist");
  }

  async function handleGenerateGuardians() {
    setGuardiansBusy(true);
    try {
      setGuardianKeys(await createGuardianKeys());
      setKeysSaved(false);
    } catch (err) {
      toast(friendlyError(err), "bad");
    } finally {
      setGuardiansBusy(false);
    }
  }

  function handleSaveKeys() {
    download(
      exportGuardianKeys(guardianKeys),
      "application/json",
      `sigilpay-guardians-${guardianKeys.ml[0].fingerprint.slice(2, 10)}.json`
    );
    setKeysSaved(true);
  }

  async function handleLaunch() {
    setStatus(null);
    setStep(t("Preparing the campaign"));
    let hash = "";
    const onHash = (h) => setStatus({ hash: (hash = h) });
    try {
      // Read once more: the balance may have changed since the form was filled in.
      const token = isToken ? await loadToken(assetAddress, wallet.address) : await assetInfo(assetAddress);
      const each = parseAmount(voucherAmount, token.decimals);
      if (!each) throw new Error(t("Enter an amount above 0."));
      const funding = each * BigInt(vouchers);
      if (isToken && token.balance < funding) throw new Error(t("Your wallet doesn't have enough {token}.", { token: token.symbol }));

      // Recipient codes depend on the campaign number, so this works from the next one.
      const expectedId = await read.vault.nextCampaignId();
      const salt = hexlify(randomBytes(16));
      const list = isPrivate ? parseAndAuditRoster(rosterCsv, expectedId, 1, salt) : null;

      if (assetAddress !== ZeroAddress) {
        setStep(t("Approve the payment in your wallet"));
        await approveToken(assetAddress, funding, wallet);
      }
      setStep(t("Confirm in your wallet"));
      const entry = {
        id: String(expectedId),
        vault: DEPLOYED.vaultAddress,
        mode,
        title: title.trim(),
        amount: amountText(each, token.decimals, 18),
        symbol: token.symbol,
        round: 1,
        code: isPrivate ? "" : accessCode.trim(),
        csv: isPrivate ? rosterCsv : "",
        salt,
      };
      const { receipt } = await send({
        contract: "vault",
        call: "createCampaign",
        args: [
          {
            title: entry.title,
            asset: assetAddress,
            voucherAmount: each,
            expiresAt: Math.floor(Date.now() / 1000) + Number(days) * 86400,
            openMerchants: merchantPolicy === "open",
            merkleRoot: list ? list.merkleRoot : ZeroHash,
            accessCodeHash: entry.code ? keccak256(toUtf8Bytes(entry.code)) : ZeroHash,
            mlDsaGuardians: guardianKeys.ml.map((key) => key.fingerprint),
            slhDsaColdGuardians: guardianKeys.slh.map((key) => key.fingerprint),
            initialMerchants: merchantPolicy === "open" ? [] : shopList,
            initialFunding: funding,
          },
        ],
        wallet,
        value: assetAddress === ZeroAddress ? funding : 0n,
        onHash: (h) => {
          onHash(h);
          setStep(t("Waiting for X Layer"));
          // Saved now, so the private codes survive if the page closes before the block does.
          saveCampaign(entry);
        },
      });

      const realId = campaignIdFrom(receipt);
      if (realId !== expectedId) {
        entry.id = String(realId);
        saveCampaign(entry);
        if (isPrivate) {
          // Someone else's campaign took the number. Publish the list again under the right one.
          setStep(t("Confirm once more to publish the recipient list"));
          const fixed = parseAndAuditRoster(rosterCsv, realId, 2, salt);
          const digest = computeGuardianDigest({
            vaultAddress: DEPLOYED.vaultAddress,
            campaignId: realId,
            nonce: 0,
            actionHash: solidityPackedKeccak256(["string", "bytes32"], ["ADVANCE_ROUND", fixed.merkleRoot]),
          });
          await send({
            contract: "vault",
            call: "guardianAdvanceRound",
            args: [realId, fixed.merkleRoot, await signPair(guardianKeys.ml, [0, 1], digest, signMLDSA65)],
            wallet,
            onHash,
          });
          entry.round = 2;
          saveCampaign(entry);
        }
      }
      setMineList(myCampaigns());
      setOpenId(entry.id);
      setStatus({ hash, done: t("Campaign {number} is live", { number: entry.id }) });
    } catch (err) {
      setStatus({ hash, error: friendlyError(err) });
    } finally {
      setStep("");
    }
  }

  async function handleRefund(id) {
    setRefund((prev) => ({ ...prev, [id]: { busy: true } }));
    let hash = "";
    const update = (value) => setRefund((prev) => ({ ...prev, [id]: value }));
    try {
      await send({
        contract: "vault",
        call: "refundExpired",
        args: [id],
        wallet,
        onHash: (h) => update({ busy: true, hash: (hash = h) }),
      });
      update({ hash, done: t("Unclaimed money returned to the sponsors") });
      states.reload();
    } catch (err) {
      update({ hash, error: friendlyError(err) });
    }
  }

  const telegramShareUrl = `https://t.me/share/url?url=${encodeURIComponent(shareLink)}&text=${encodeURIComponent(
    t("Claim a {amount} {token} voucher and a free SigilPass on X Layer:", { amount: shownAmount, token: symbol })
  )}`;
  const xShareUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(
    `${t('Just launched "{title}" on @XLayerOfficial with SigilPay. Claim a quantum-proof {amount} {token} voucher and a SigilPass:', {
      title: active?.title || title,
      amount: shownAmount,
      token: symbol,
    })} ${shareLink}`
  )}`;

  function stateTag(c) {
    if (!c) return <Tag>{t("Loading")}</Tag>;
    if (c.refunded) return <Tag>{t("Closed")}</Tag>;
    if (c.frozen) return <Tag tone="blue">{t("Frozen")}</Tag>;
    if (c.expiresAt <= Date.now() / 1000) return <Tag tone="amber">{t("Ended")}</Tag>;
    return <Tag tone="green">{t("Open")}</Tag>;
  }

  return (
    <div className="page">
      <PageHead
        title={t("Campaign studio")}
        action={
          !active && (
            <Segmented
              label={t("Who can claim")}
              value={mode}
              onChange={setMode}
              options={[
                { value: "private-merkle", label: t("Private list") },
                { value: "open-drop", label: t("Public drop") },
              ]}
            />
          )
        }
      >
        {isPrivate
          ? t("Pay a list of people without publishing who they are. Names stay in this browser.")
          : t("Share one link. Each key can claim once.")}
      </PageHead>

      {LIVE && mineList.length > 0 && (
        <section className="panel">
          <SectionHead
            title={t("Your campaigns")}
            action={
              active && (
                <Button small onClick={() => setOpenId("")}>
                  {t("Start a new one")}
                </Button>
              )
            }
          >
            {t("Created in this browser. Private claim codes are kept here and nowhere else.")}
          </SectionHead>
          <ul className="mine">
            {mineList.map((c) => {
              const state = states.data?.[c.id];
              const over = state && state.expiresAt <= Date.now() / 1000;
              const pending = refund[c.id];
              return (
                <li key={c.id} className={c.id === openId ? "is-open" : ""}>
                  <div>
                    <strong>{c.title}</strong>
                    <p>
                      {t("No. {number}", { number: c.id })}
                      {state &&
                        ` · ${t("{claimed} claimed, {left} left", {
                          claimed: state.claimCount,
                          left: state.vouchersLeft,
                        })} · ${dateText(state.expiresAt)}`}
                    </p>
                    <TxNotice status={pending} failTitle={t("The refund didn't go through")} />
                  </div>
                  {stateTag(state)}
                  <div className="actions">
                    {over && !state.refunded && state.unclaimedBalance > 0n && (
                      <Button small busy={pending?.busy} onClick={() => (wallet ? handleRefund(c.id) : onConnectWallet())}>
                        {wallet ? t("Return unclaimed money") : t("Connect to refund")}
                      </Button>
                    )}
                    {c.id !== openId && (
                      <Button small onClick={() => setOpenId(c.id)}>
                        {c.csv ? t("Show cards") : t("Show link")}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {(!active || !isPrivate) && (
        <div className="split split-studio">
          {!active && (
            <section className="panel">
              <h2>{t("Campaign")}</h2>
              <div className={`preset ${isAntiDump ? "preset-on" : ""}`}>
                <Coins size={22} aria-hidden="true" />
                <div>
                  <h3>{t("Creator and community anti-dump voucher")}</h3>
                  <p>
                    {t(
                      "Reward your holders with vouchers instead of loose tokens. A voucher only pays partners you approve, so it can't be swapped on a DEX. Any ERC-20 on X Layer works, including a Pump.fun community's token."
                    )}
                  </p>
                  {isAntiDump ? (
                    <ol>
                      <li>{t("Paste your token's address below.")}</li>
                      <li>{t("List the partners who accept it.")}</li>
                      <li>{t("Unclaimed tokens come back to you after the end date.")}</li>
                    </ol>
                  ) : (
                    <Button small onClick={applyAntiDump}>
                      {t("Use this preset")}
                    </Button>
                  )}
                  {isAntiDump && <p className="preset-note">{t("A partner can still sell the tokens it's paid, so agree on that with them first.")}</p>}
                </div>
              </div>
              <Field label={t("Name")}>
                <input className="input" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              <div className="form-row">
                <Field label={t("Pay in")}>
                  <select className="input" value={asset} onChange={(e) => setAsset(e.target.value)}>
                    <option value="OKB">OKB</option>
                    <option value="USDT">USDT</option>
                    <option value="USDG">USDG</option>
                    <option value="CUSTOM">{t("Another ERC-20 token")}</option>
                  </select>
                </Field>
                <Field label={t("Each voucher")} error={Number(voucherAmount) > 0 ? "" : t("Enter an amount above 0.")}>
                  <input className="input" inputMode="decimal" value={voucherAmount} onChange={(e) => setVoucherAmount(e.target.value)} />
                </Field>
              </div>
              {asset === "CUSTOM" && (
                <Field label={t("Token address")} error={tokenOk || !tokenAddress ? "" : t("That isn't a valid address.")}>
                  <input
                    className="input code"
                    placeholder="0x…"
                    spellCheck="false"
                    value={tokenAddress}
                    onChange={(e) => setTokenAddress(e.target.value)}
                  />
                </Field>
              )}
              {LIVE && isToken && (
                <div className="token-card" aria-live="polite">
                  {token.error ? (
                    <p className="is-bad">{friendlyError(token.error)}</p>
                  ) : !tokenInfo ? (
                    <p>{t("Reading the token from X Layer")}</p>
                  ) : (
                    <>
                      <dl>
                        <div>
                          <dt>{t("Token")}</dt>
                          <dd>{tokenInfo.symbol}</dd>
                        </div>
                        <div>
                          <dt>{t("Decimals")}</dt>
                          <dd>{tokenInfo.decimals}</dd>
                        </div>
                        <div>
                          <dt>{t("Your balance")}</dt>
                          <dd>{wallet ? amountText(tokenInfo.balance ?? 0n, tokenInfo.decimals, 4) : t("Connect a wallet")}</dd>
                        </div>
                      </dl>
                      {tooLittle ? (
                        <p className="is-bad">
                          {t("This campaign needs {amount} {token}. Your wallet holds less.", {
                            amount: amountText(funding, tokenInfo.decimals, 4),
                            token: tokenInfo.symbol,
                          })}
                        </p>
                      ) : (
                        wallet &&
                        funding > 0n && (
                          <p>
                            {tokenInfo.allowance >= funding
                              ? t("The vault is already approved for this amount.")
                              : t("Your wallet asks twice: once to approve this exact amount, once to fund.")}
                          </p>
                        )
                      )}
                      {asset === "CUSTOM" && (
                        <p className="token-warning">
                          {t("Don't use a token that takes a fee on each transfer or changes balances by itself. The pool would come up short.")}
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
              {LIVE && (
                <div className="form-row">
                  {!isPrivate && (
                    <Field label={t("Number of vouchers")} error={countOk ? "" : t("Use a whole number, such as 10.")}>
                      <input className="input" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} />
                    </Field>
                  )}
                  <Field label={t("Open for how many days")} error={daysOk ? "" : t("Use a whole number, such as 10.")}>
                    <input className="input" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
                  </Field>
                </div>
              )}
              <Field
                label={t("Where it can be spent")}
                hint={
                  merchantPolicy === "allowlist"
                    ? t("Vouchers only work at the shops on your list.")
                    : t("Any shop on X Layer can accept these vouchers.")
                }
              >
                <select className="input" value={merchantPolicy} onChange={(e) => setMerchantPolicy(e.target.value)}>
                  <option value="allowlist">{t("Only shops you approve")}</option>
                  <option value="open">{t("Any shop")}</option>
                </select>
              </Field>
              {LIVE && merchantPolicy === "allowlist" && (
                <Field
                  label={t("Approved shops")}
                  hint={t("One address per line. Guardians can add more later.")}
                  error={shopsOk ? "" : t("One of these isn't a valid address.")}
                >
                  <textarea
                    className="input code"
                    rows={2}
                    placeholder="0x…"
                    spellCheck="false"
                    value={shops}
                    onChange={(e) => setShops(e.target.value)}
                  />
                </Field>
              )}
              {!isPrivate && (
                <Field label={t("Access code")} hint={t("Part of the link, so people don't have to type it.")}>
                  <input className="input code" spellCheck="false" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} />
                </Field>
              )}
              {(isPrivate || LIVE) && (
                <dl className="totals">
                  <div>
                    <dt>{isPrivate ? t("Recipients") : t("Vouchers")}</dt>
                    <dd>{Number.isFinite(vouchers) ? vouchers : 0}</dd>
                  </div>
                  <div>
                    <dt>{t("Pool needed")}</dt>
                    <dd>
                      {Number.isFinite(total) ? Number(total.toFixed(6)) : 0} {symbol}
                    </dd>
                  </div>
                </dl>
              )}
            </section>
          )}

          {isPrivate ? (
            <section className="panel">
              <div className="panel-title">
                <h2>{t("Recipients")}</h2>
                {roster.warnings.length > 0 ? (
                  <Tag tone="amber">{t("{count} to check", { count: roster.warnings.length })}</Tag>
                ) : (
                  roster.totalCount > 0 && <Tag tone="green">{t("No duplicates")}</Tag>
                )}
              </div>
              {roster.totalCount > 0 ? (
                <div className="table-scroll roster">
                  <table>
                    <thead>
                      <tr>
                        <th>{t("Name")}</th>
                        <th>{t("ID")}</th>
                        <th>{t("Contact")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {roster.recipients.map((r) => (
                        <tr key={r.leaf} className={r.warnings.length ? "row-flag" : ""}>
                          <td>
                            {r.name}
                            {r.warnings.map((w) => (
                              <small key={w}>{w}</small>
                            ))}
                          </td>
                          <td>{r.refId}</td>
                          <td>{r.contact}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="empty">{t("Paste a list below to see your recipients here.")}</p>
              )}
              <Field label={t("Edit the list")} hint={t("One person per line: name, ID, contact.")}>
                <textarea
                  className="input code"
                  rows={5}
                  spellCheck="false"
                  value={rosterCsv}
                  onChange={(e) => setRosterCsv(e.target.value)}
                />
              </Field>
              {!LIVE && (
                <div className="commitment">
                  <div>
                    <strong>{t("What goes onchain")}</strong>
                    <span className="hash hash-full">{roster.merkleRoot}</span>
                  </div>
                  <CopyButton text={roster.merkleRoot} />
                </div>
              )}
            </section>
          ) : (
            <section className="panel panel-green">
              <h2>{t("Share the drop")}</h2>
              <Voucher
                kind={active?.title || title || t("Untitled campaign")}
                serial={shareCode}
                value={shownAmount || "0"}
                unit={symbol}
                rows={[
                  [t("Spend at"), merchantPolicy === "allowlist" && !active ? t("Approved shops") : t("Any shop")],
                  [t("Limit"), t("One for each key")],
                ]}
                hash={dropHash}
                sigilLabel={t("Pattern drawn from this drop's link")}
              />
              {linksWork ? (
                <>
                  <p className="link-box hash">{shareLink}</p>
                  <div className="actions">
                    <CopyButton text={shareLink} label={t("Copy link")} />
                    <a className="btn btn-sm" href={telegramShareUrl} target="_blank" rel="noreferrer">
                      <Send size={15} /> Telegram
                    </a>
                    <a className="btn btn-sm" href={xShareUrl} target="_blank" rel="noreferrer">
                      {t("Post on X")}
                    </a>
                  </div>
                </>
              ) : (
                <p className="link-box">{t("Your link appears here once the campaign is funded.")}</p>
              )}
              <ul className="plain-list">
                <li>{t("A first claim also mints a SigilPass.")}</li>
                <li>{t("After the campaign ends, unclaimed money is split between sponsors by what each put in.")}</li>
              </ul>
            </section>
          )}
        </div>
      )}

      {isPrivate && linksWork && roster.recipients.length > 0 && (
        <section className="section print-area">
          <SectionHead
            title={t("Voucher cards")}
            action={
              <Button small icon={Printer} onClick={() => window.print()}>
                {t("Print all {count}", { count: roster.totalCount })}
              </Button>
            }
          >
            {t("Print a card or copy a private link for each person. Names never go onchain.")}
          </SectionHead>
          <div className="cards">
            {roster.recipients.map((r, i) => (
              <article key={r.leaf} className={`card-ticket ${i >= PREVIEW_CARDS && !showAllCards ? "print-only" : ""}`}>
                {cardQrs[r.leaf] ? (
                  <img src={cardQrs[r.leaf]} alt={t("Claim code for {name}", { name: r.name })} />
                ) : (
                  <span className="qr-blank" />
                )}
                <div>
                  <strong className="card-value">
                    {shownAmount || "0"} {symbol}
                  </strong>
                  <span>{r.name}</span>
                  <span className="hash">{r.secret}</span>
                </div>
                <div className="card-copy">
                  <CopyButton text={linkFor(r.secret, r.proof)} label={t("Copy link")} />
                </div>
              </article>
            ))}
          </div>
          {roster.totalCount > PREVIEW_CARDS && (
            <button type="button" className="link" onClick={() => setShowAllCards((v) => !v)}>
              {showAllCards ? t("Show fewer") : t("Show all {count} cards", { count: roster.totalCount })}
            </button>
          )}
        </section>
      )}

      {!active && (
        <section className="section">
          <SectionHead
            title={t("Guardian keys")}
            action={
              <Button small icon={KeyRound} busy={guardiansBusy} disabled={!!step} onClick={handleGenerateGuardians}>
                {guardiansBusy ? t("Creating keys") : guardianKeys ? t("Create new keys") : t("Create six keys")}
              </Button>
            }
          >
            {t("Everyday keys run the campaign. Cold keys can freeze it. Each action needs two of three.")}
          </SectionHead>
          <div className="split">
            {KEY_SETS.map((set) => {
              const keys = guardianKeys?.[set.from];
              return (
                <div key={set.name} className="keyset">
                  <h3>{t(set.name)}</h3>
                  <ul>
                    {[0, 1, 2].map((i) => (
                      <li key={i}>
                        <Sigil hash={keys?.[i].fingerprint} size={56} tone={set.tone} />
                        {keys ? <Hash value={keys[i].fingerprint} head={6} tail={4} /> : <span>{t("Not created")}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
          {guardianKeys && (
            <div className="actions keys-save">
              <Button small icon={Download} onClick={handleSaveKeys}>
                {keysSaved ? t("Save the key file again") : t("Save the key file")}
              </Button>
              <p>{t("These keys aren't stored here. Without the file, nobody can freeze or manage the campaign.")}</p>
            </div>
          )}
        </section>
      )}

      {LIVE && !active && (
        <section className="section panel">
          <SectionHead title={t("Fund and launch")}>
            {t("Your wallet puts {amount} {token} into the pool. Unclaimed money comes back after the campaign ends.", {
              amount: Number.isFinite(total) ? Number(total.toFixed(6)) : 0,
              token: symbol,
            })}
          </SectionHead>
          <div className="actions">
            {wallet ? (
              <Button
                variant="primary"
                icon={Rocket}
                busy={!!step}
                disabled={!!step || !draftOk || !guardianKeys || !keysSaved}
                onClick={handleLaunch}
              >
                {step || t("Fund and launch")}
              </Button>
            ) : (
              <Button variant="primary" onClick={onConnectWallet}>
                {t("Connect a wallet to launch")}
              </Button>
            )}
          </div>
          {wallet && !step && (!guardianKeys || !keysSaved) && (
            <p className="care-note">
              {guardianKeys ? t("Save the guardian key file first.") : t("Create the guardian keys first.")}
            </p>
          )}
          <TxNotice status={status?.done ? null : status} failTitle={t("The campaign wasn't created")} />
        </section>
      )}
      {active && status?.done && (
        <section className="section">
          <TxNotice status={status} />
          {isPrivate && <Notice title={t("Print or copy the cards above. The codes are only in this browser.")} />}
        </section>
      )}
    </div>
  );
}
