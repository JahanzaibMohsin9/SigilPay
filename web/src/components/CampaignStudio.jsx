import React, { useDeferredValue, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import {
  Interface,
  ZeroAddress,
  ZeroHash,
  hexlify,
  keccak256,
  parseUnits,
  randomBytes,
  toUtf8Bytes,
} from "ethers";
import { Coins, Download, KeyRound, Printer, Rocket, Send } from "lucide-react";
import { ROSTER_FORMAT, parseAndAuditRoster } from "../lib/merkle.js";
import { signMLDSA65 } from "../lib/pq.js";
import { encodeProof } from "../lib/sbtSvg.js";
import { createGuardianKeys, exportGuardianKeys, readGuardianCode, signPair } from "../lib/guardianKeys.js";
import { askDigest, askLink, guardianAction } from "../lib/guardianActions.js";
import { SIGIL_VAULT_ABI } from "../lib/contracts.js";
import { DEPLOYED, TOKENS, readAddress } from "../lib/xlayer.js";
import {
  LIVE,
  amountText,
  approveToken,
  assetInfo,
  forgetCampaign,
  loadCampaign,
  loadToken,
  read,
  rpc,
  saveCampaign,
  savedCampaigns,
  send,
  vaultVersion,
} from "../lib/live.js";
import { useLive } from "../lib/useLive.js";
import { download, toCsv } from "../lib/download.js";
import { k, t } from "../lib/i18n.js";
import { parseAmount } from "../lib/passes.js";
import CampaignInsights from "./CampaignInsights.jsx";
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
  dateText,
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

const SAMPLE_AMOUNTS = SAMPLE_ROSTER.split("\n")
  .map((line, i) => `${line},${i ? ["0.002", "0.001", "0.001", "0.003", "0.001", "0.002"][i - 1] : "Amount"}`)
  .join("\n");

const PREVIEW_CARDS = 4;
const vaultEvents = new Interface(SIGIL_VAULT_ABI);

const KEY_SETS = [
  { name: k("Everyday keys"), tone: "green", from: "ml" },
  { name: k("Cold keys"), tone: "blue", from: "slh" },
];

/** The address someone typed, or "" if it isn't one a payment could go to. */
const payable = (text) => {
  const address = readAddress(text);
  return address === ZeroAddress ? "" : address;
};

const rosterOf = (c) => parseAndAuditRoster(c.csv, c.id, c.round, c.salt, c.format ?? 1, c.varied ? c.decimals : null);

/** What the vault says about a saved campaign. One that can't be read doesn't hide the others. */
async function campaignState(c) {
  try {
    return [c.id, await loadCampaign(c.id)];
  } catch (err) {
    return [c.id, { missing: err.code === "CampaignNotFound", failed: true }];
  }
}

/** The vault needs one amount for its records. With many, the smallest is the most honest. */
const smallest = ({ recipients }) => recipients.reduce((low, r) => (low === 0n || r.amount < low ? r.amount : low), 0n);

const fingerprintsOf = (keys) => ({ ml: keys.ml.map((key) => key.fingerprint), slh: keys.slh.map((key) => key.fingerprint) });

/** The six keys behind three guardian codes, or null until all three are right and different. */
function teamFrom(codes) {
  const people = codes.map(readGuardianCode);
  if (people.some((p) => !p)) return null;
  const keys = { ml: people.map((p) => p.ml), slh: people.map((p) => p.slh) };
  return new Set(keys.ml).size === 3 && new Set(keys.slh).size === 3 ? keys : null;
}

const myCampaigns = () => savedCampaigns().filter((c) => c.vault === DEPLOYED.vaultAddress);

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
  const [varied, setVaried] = useState(false);
  const [teamMode, setTeamMode] = useState("mine");
  const [teamCodes, setTeamCodes] = useState(["", "", ""]);
  const [guardiansBusy, setGuardiansBusy] = useState(false);
  const [keysSaved, setKeysSaved] = useState(false);
  const [cardQrs, setCardQrs] = useState({});
  const [showAllCards, setShowAllCards] = useState(false);
  const [mineList, setMineList] = useState(myCampaigns);
  const [openId, setOpenId] = useState("");
  const [status, setStatus] = useState(null);
  const [step, setStep] = useState("");
  const [rowStatus, setRowStatus] = useState({});

  // The campaign on show: one that exists onchain, or null while drafting a new one.
  const active = mineList.find((c) => c.id === openId) || null;
  const isPrivate = active ? active.mode === "private-merkle" : mode === "private-merkle";
  // Checking a long list for look-alike names takes a moment, so it runs behind the typing.
  const settledCsv = useDeferredValue(rosterCsv);
  const liveRoster = useMemo(() => (active?.csv ? rosterOf(active) : null), [active]);
  const origin = window.location.origin;
  const linkFor = (code, proof = [], amount = 0n) =>
    `${origin}/?tab=claim#campaign=${active?.id ?? 1}&code=${encodeURIComponent(code)}${
      active && proof.length ? `&proof=${encodeProof(proof)}` : ""
    }${active && amount > 0n ? `&amount=${amount}` : ""}`;
  const shareCode = active?.code ?? accessCode;
  const shareLink = linkFor(shareCode);
  const linksWork = !LIVE || Boolean(active);
  const dropHash = useMemo(() => keccak256(toUtf8Bytes(shareLink)), [shareLink]);

  const shopList = shops.split(/[\s,;]+/).filter(Boolean).map(payable);
  const shopsOk = shopList.every(Boolean);
  const customToken = payable(tokenAddress);
  const tokenOk = asset !== "CUSTOM" || Boolean(customToken);
  const assetAddress = asset === "OKB" ? ZeroAddress : asset === "CUSTOM" ? customToken : TOKENS[asset];
  const isToken = Boolean(assetAddress) && assetAddress !== ZeroAddress;
  const token = useLive(
    async () => (isToken && !active ? loadToken(assetAddress, wallet?.address) : null),
    [assetAddress, wallet?.address, Boolean(active)]
  );
  const tokenInfo = isToken && token.data?.asset === assetAddress ? token.data : null;
  const decimals = tokenInfo?.decimals ?? (asset === "USDT" || asset === "USDG" ? 6 : 18);
  // Each person can get their own amount once the vault is version 2.
  const version = useLive(vaultVersion, []).data;
  const canVary = version >= 2;
  const byPerson = mode === "private-merkle" && varied && canVary;
  const draftRoster = useMemo(
    () => parseAndAuditRoster(settledCsv, 1, 1, "", ROSTER_FORMAT, byPerson ? decimals : null),
    [settledCsv, byPerson, decimals]
  );
  const roster = liveRoster || draftRoster;
  const countOk = isPrivate || (/^\d{1,5}$/.test(count.trim()) && Number(count) > 0);
  const vouchers = isPrivate ? draftRoster.totalCount : countOk ? Number(count) : 0;
  const each = byPerson ? smallest(draftRoster) : (parseAmount(voucherAmount, decimals) ?? 0n);
  const funding = byPerson ? draftRoster.totalAmount : each * BigInt(vouchers);
  const poolText = amountText(funding, decimals, 18);
  const tooLittle = tokenInfo?.balance !== undefined && tokenInfo.balance < funding;
  const tokenReady = !LIVE || !isToken || (Boolean(tokenInfo) && !tooLittle);
  const isAntiDump = asset === "CUSTOM" && merchantPolicy === "allowlist";
  const daysOk = /^\d{1,3}$/.test(days.trim()) && Number(days) > 0;
  const team = teamMode === "codes" ? teamFrom(teamCodes) : guardianKeys && keysSaved ? fingerprintsOf(guardianKeys) : null;
  const draftOk = draftRoster.amountsOk && each > 0n && vouchers > 0 && shopsOk && tokenOk && countOk && daysOk && tokenReady && title.trim();

  const symbol = active?.symbol || (asset === "CUSTOM" ? tokenInfo?.symbol || t("tokens") : asset);
  const shownAmount = active?.amount || voucherAmount;

  const states = useLive(async () => Object.fromEntries(await Promise.all(mineList.map(campaignState))), [mineList]);
  const openMerchants = active ? states.data?.[active.id]?.openMerchants : merchantPolicy === "open";

  useEffect(() => {
    if (!isPrivate || !linksWork) return undefined;
    let alive = true;
    Promise.all(
      roster.recipients.map(async (r) => [
        r.leaf,
        await QRCode.toDataURL(linkFor(r.secret, r.proof, r.amount), { width: 336, margin: 0, errorCorrectionLevel: "L" }),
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

  /** Saves a campaign and shows it, even if the browser refuses to keep it. */
  function keep(entry) {
    saveCampaign(entry);
    setMineList((prev) => [entry, ...prev.filter((c) => c.id !== entry.id)]);
  }

  function drop(entry) {
    forgetCampaign(entry);
    setMineList((prev) => prev.filter((c) => c.id !== entry.id));
  }

  /**
   * Records the number a campaign really got. Someone else's campaign can take the expected one
   * first, and then private codes made for it don't work until the list is published again.
   */
  function adopt({ pending, ...entry }, receipt) {
    const id = String(campaignIdFrom(receipt));
    if (id !== entry.id) drop(entry);
    const real = { ...entry, id, needsList: id !== entry.id && entry.mode === "private-merkle" };
    keep(real);
    return real;
  }

  // If the page closed while a launch was still waiting, find out how it ended.
  useEffect(() => {
    if (!LIVE) return;
    for (const entry of myCampaigns().filter((c) => c.pending)) {
      rpc()
        .getTransactionReceipt(entry.pending)
        .then((receipt) => receipt && (receipt.status === 1 ? adopt(entry, receipt) : drop(entry)))
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Opens a new round for a campaign. With its keys in this browser it happens now. Otherwise this
   * saves the new list and a link for the guardians to approve, and returns false.
   */
  async function startRound(entry, csv, onHash) {
    const state = await loadCampaign(entry.id);
    const list = { csv, salt: hexlify(randomBytes(16)), round: state.round + 1, format: ROSTER_FORMAT };
    const fixed = { ...entry, ...list, next: undefined, needsList: false };
    let root = ZeroHash;
    if (entry.mode === "private-merkle") {
      const made = rosterOf(fixed);
      if (!made.totalCount) throw new Error(t("Paste a list below to see your recipients here."));
      if (!made.amountsOk) throw new Error(t("Give everyone on the list an amount above 0."));
      root = made.merkleRoot;
    }
    const action = guardianAction("round", root);
    const ask = { campaignId: entry.id, nonce: state.guardianNonce, ...action };
    if (!guardianKeys?.ml.every((key) => state.mlDsaGuardians.includes(key.fingerprint)) || guardianKeys.ml.length < 2) {
      keep({ ...entry, next: { ...list, root, link: askLink(origin, ask) } });
      return false;
    }
    if (!wallet) throw new Error(t("Connect a wallet to do this."));
    const sigs = await signPair(guardianKeys.ml, [0, 1], askDigest(ask), signMLDSA65);
    // Kept before it's sent, so the new codes survive if the page closes first.
    saveCampaign({ ...entry, next: { ...list, root, link: askLink(origin, ask) } });
    let sent = false;
    try {
      await send({
        contract: "vault",
        call: action.call,
        args: [entry.id, ...action.args, sigs],
        wallet,
        onHash: (h) => ((sent = true), onHash(h)),
      });
    } catch (err) {
      if (!sent || err.code === "REVERTED") saveCampaign(entry);
      throw err;
    }
    keep(fixed);
    if (!entry.needsList) toast(t("The new round is open"));
    states.reload();
    return true;
  }

  // A round the guardians approved elsewhere has started once the vault holds its list.
  useEffect(() => {
    for (const entry of mineList.filter((c) => c.next)) {
      const state = states.data?.[entry.id];
      if (!state || state.failed) continue;
      const { root, link, ...list } = entry.next;
      if (state.round === list.round && state.merkleRoot === root) keep({ ...entry, ...list, next: undefined, needsList: false });
      else if (state.round >= list.round) keep({ ...entry, next: undefined });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [states.data]);

  async function handleLaunch() {
    setStatus(null);
    setStep(t("Preparing the campaign"));
    let hash = "";
    let entry = null;
    const onHash = (h) => setStatus({ hash: (hash = h) });
    try {
      // Read once more: the balance may have changed since the form was filled in.
      const token = isToken ? await loadToken(assetAddress, wallet.address) : await assetInfo(assetAddress);
      let each = byPerson ? 1n : parseAmount(voucherAmount, token.decimals);
      if (!each) throw new Error(t("Enter an amount above 0."));

      // Recipient codes depend on the campaign number, so this works from the next one.
      const expectedId = await read.vault.nextCampaignId();
      const salt = hexlify(randomBytes(16));
      const list = isPrivate
        ? parseAndAuditRoster(rosterCsv, expectedId, 1, salt, ROSTER_FORMAT, byPerson ? token.decimals : null)
        : null;
      if (byPerson) each = smallest(list);
      const funding = byPerson ? list.totalAmount : each * BigInt(list ? list.totalCount : vouchers);
      if (isToken && token.balance < funding) throw new Error(t("Your wallet doesn't have enough {token}.", { token: token.symbol }));

      if (assetAddress !== ZeroAddress) {
        setStep(t("Approve the payment in your wallet"));
        await approveToken(assetAddress, funding, wallet);
      }
      setStep(t("Confirm in your wallet"));
      entry = {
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
        format: ROSTER_FORMAT,
        varied: byPerson,
        decimals: token.decimals,
        at: Date.now(),
      };
      // Version 2 refuses the launch if someone else took the number first, so nothing is spent.
      const exact = canVary;
      const { receipt } = await send({
        contract: "vault",
        call: exact ? "createCampaignAs" : "createCampaign",
        args: [
          ...(exact ? [expectedId] : []),
          {
            title: entry.title,
            asset: assetAddress,
            voucherAmount: each,
            expiresAt: Math.floor(Date.now() / 1000) + Number(days) * 86400,
            openMerchants: merchantPolicy === "open",
            merkleRoot: list ? list.merkleRoot : ZeroHash,
            accessCodeHash: entry.code ? keccak256(toUtf8Bytes(entry.code)) : ZeroHash,
            mlDsaGuardians: team.ml,
            slhDsaColdGuardians: team.slh,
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
          saveCampaign({ ...entry, pending: h });
        },
      });

      entry = adopt(entry, receipt);
      setOpenId(entry.id);
      setStatus({ hash, done: t("Campaign {number} is live", { number: entry.id }) });
      if (entry.needsList) {
        setStep(t("Confirm once more to publish the recipient list"));
        await handlePublish(entry);
      }
    } catch (err) {
      // A transaction that failed made no campaign. Any other error may still turn into one.
      if (entry && err.code === "REVERTED") drop(entry);
      setStatus({ hash, error: friendlyError(err) });
    } finally {
      setStep("");
    }
  }

  /** Runs something for one campaign in the list and shows how it went beside it. */
  async function forRow(id, done, work) {
    let hash = "";
    const update = (value) => setRowStatus((prev) => ({ ...prev, [id]: value }));
    update({ busy: true });
    try {
      await work((h) => update({ busy: true, hash: (hash = h) }));
      update({ hash, done });
      states.reload();
    } catch (err) {
      update({ hash, error: friendlyError(err) });
    }
  }

  const handlePublish = (entry) =>
    forRow(entry.id, t("The recipient list is published"), async (onHash) => {
      if (!(await startRound(entry, entry.csv, onHash))) {
        throw new Error(t("Two guardians have to approve it. Open the campaign below to copy a link for them."));
      }
    });

  const handleRefund = (id) =>
    forRow(id, t("Unclaimed money returned to the sponsors"), (onHash) =>
      send({ contract: "vault", call: "refundExpired", args: [id], wallet, onHash })
    );

  /** Every private link in one file, for sending out with a mail merge. */
  function handleSaveLinks() {
    const rows = roster.recipients.map((r) => [r.name, r.refId, r.contact, linkFor(r.secret, r.proof, r.amount)]);
    download(toCsv([["name", "id", "contact", "link"], ...rows]), "text/csv;charset=utf-8", `sigilpay-campaign-${active?.id ?? "demo"}-links.csv`);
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
    if (c.missing) return <Tag tone="amber">{t("Not on X Layer")}</Tag>;
    if (c.failed) return <Tag>{t("Couldn't load")}</Tag>;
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
              const answer = states.data?.[c.id];
              const state = answer?.failed ? null : answer;
              const over = state && state.expiresAt <= Date.now() / 1000;
              const pending = rowStatus[c.id];
              return (
                <li key={c.id} className={c.id === openId ? "is-open" : ""}>
                  <div>
                    <strong>{c.title}</strong>
                    <p>
                      {t("No. {number}", { number: c.id })}
                      {state &&
                        ` · ${
                          c.varied
                            ? t("{count} claimed", { count: state.claimCount })
                            : t("{claimed} claimed, {left} left", { claimed: state.claimCount, left: state.vouchersLeft })
                        } · ${dateText(state.expiresAt)}`}
                    </p>
                    {c.needsList && !pending?.busy && (
                      <p>{t("The codes don't work yet. Two guardian keys have to publish the recipient list.")}</p>
                    )}
                    <TxNotice status={pending} failTitle={t("That didn't go through")} />
                  </div>
                  {stateTag(answer)}
                  <div className="actions">
                    {answer?.missing && !(c.pending && Date.now() - c.at < 3600_000) && (
                      <Button small onClick={() => drop(c)}>
                        {t("Remove")}
                      </Button>
                    )}
                    {c.needsList && (
                      <Button small busy={pending?.busy} onClick={() => (wallet ? handlePublish(c) : onConnectWallet())}>
                        {wallet ? t("Publish the list") : t("Connect a wallet")}
                      </Button>
                    )}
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
                {!byPerson && (
                  <Field label={t("Each voucher")} error={each > 0n ? "" : t("Enter an amount above 0.")}>
                    <input className="input" inputMode="decimal" value={voucherAmount} onChange={(e) => setVoucherAmount(e.target.value)} />
                  </Field>
                )}
              </div>
              {isPrivate && canVary && (
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={varied}
                    onChange={(e) => {
                      setVaried(e.target.checked);
                      if (rosterCsv === SAMPLE_ROSTER || rosterCsv === SAMPLE_AMOUNTS) {
                        setRosterCsv(e.target.checked ? SAMPLE_AMOUNTS : SAMPLE_ROSTER);
                      }
                    }}
                  />
                  <span>{t("Give each person their own amount")}</span>
                </label>
              )}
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
                    <dd>{vouchers}</dd>
                  </div>
                  <div>
                    <dt>{t("Pool needed")}</dt>
                    <dd>
                      {poolText} {symbol}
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
                        {byPerson && <th>{t("Amount")}</th>}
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
                          {byPerson && <td>{r.amount > 0n ? amountText(r.amount, decimals, 8) : "–"}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="empty">{t("Paste a list below to see your recipients here.")}</p>
              )}
              <Field label={t("Edit the list")} hint={byPerson ? t("One person per line: name, ID, contact, amount.") : t("One person per line: name, ID, contact.")}>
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
                  [t("Spend at"), openMerchants === undefined ? "…" : openMerchants ? t("Any shop") : t("Approved shops")],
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

      {isPrivate && linksWork && !active?.needsList && roster.recipients.length > 0 && (
        <section className="section print-area">
          <SectionHead
            title={t("Voucher cards")}
            action={
              <div className="actions">
                <Button small icon={Printer} onClick={() => window.print()}>
                  {t("Print all {count}", { count: roster.totalCount })}
                </Button>
                <Button small icon={Download} onClick={handleSaveLinks}>
                  {t("Save all links")}
                </Button>
              </div>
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
                    {r.amount > 0n ? amountText(r.amount, active?.decimals ?? decimals, 8) : shownAmount || "0"} {symbol}
                  </strong>
                  <span>{r.name}</span>
                  <span className="hash">{r.secret}</span>
                </div>
                <div className="card-copy">
                  <CopyButton text={linkFor(r.secret, r.proof, r.amount)} label={t("Copy link")} />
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
              teamMode === "mine" && (
                <Button small icon={KeyRound} busy={guardiansBusy} disabled={!!step} onClick={handleGenerateGuardians}>
                  {guardiansBusy ? t("Creating keys") : guardianKeys ? t("Create new keys") : t("Create six keys")}
                </Button>
              )
            }
          >
            {t("Everyday keys run the campaign. Cold keys can freeze it. Each action needs two of three.")}
          </SectionHead>
          {LIVE && (
            <Segmented
              label={t("Who holds the keys")}
              value={teamMode}
              onChange={setTeamMode}
              options={[
                { value: "mine", label: t("I hold all six") },
                { value: "codes", label: t("Three people") },
              ]}
            />
          )}
          {teamMode === "codes" ? (
            <div className="panel">
              <p className="panel-lead">
                {t("Each guardian makes their own keys on the Guardians page and sends you their code. No one person can then run or freeze the campaign alone.")}
              </p>
              {teamCodes.map((value, i) => (
                <Field
                  key={i}
                  label={t("Code from guardian {number}", { number: i + 1 })}
                  error={value.trim() && !readGuardianCode(value) ? t("That code is incomplete or has a typo.") : ""}
                >
                  <input
                    className="input code"
                    placeholder="SIGIL-…"
                    spellCheck="false"
                    value={value}
                    onChange={(e) => setTeamCodes((prev) => prev.map((old, n) => (n === i ? e.target.value : old)))}
                  />
                </Field>
              ))}
              {teamCodes.every(readGuardianCode) && !team && <p className="care-note is-bad">{t("Two of these codes are the same. Each has to come from a different person.")}</p>}
            </div>
          ) : (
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
          )}
          {teamMode === "mine" && guardianKeys && (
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
              amount: poolText,
              token: symbol,
            })}
          </SectionHead>
          <p className="care-note">
            {t("These contracts haven't had an outside audit. Only put in what you can afford to lose.")}
          </p>
          <div className="actions">
            {wallet ? (
              <Button
                variant="primary"
                icon={Rocket}
                busy={!!step}
                disabled={!!step || !draftOk || !team}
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
          {wallet && !step && !draftRoster.amountsOk && <p className="care-note">{t("Give everyone on the list an amount above 0.")}</p>}
          {wallet && !step && !team && (
            <p className="care-note">
              {teamMode === "codes" ? t("Add the codes of three guardians first.") : guardianKeys ? t("Save the guardian key file first.") : t("Create the guardian keys first.")}
            </p>
          )}
          <TxNotice status={status?.done ? null : status} failTitle={t("The campaign wasn't created")} />
        </section>
      )}
      {active && states.data?.[active.id] && !states.data[active.id].failed && (
        <CampaignInsights
          key={`${active.id}-${active.round}-${Boolean(active.next)}`}
          entry={active}
          state={states.data[active.id]}
          roster={liveRoster}
          wallet={wallet}
          onConnectWallet={onConnectWallet}
          onNewRound={startRound}
          onChanged={states.reload}
        />
      )}
      {active && status?.done && (
        <section className="section">
          <TxNotice status={status} />
          {isPrivate && !active.needsList && (
            <Notice title={t("Print the cards above or save the links. The codes are only in this browser.")} />
          )}
        </section>
      )}
    </div>
  );
}
