import React, { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { keccak256, toUtf8Bytes } from "ethers";
import { KeyRound, Printer, Send } from "lucide-react";
import { parseAndAuditRoster } from "../lib/merkle.js";
import { generateMLDSA65 } from "../lib/pq.js";
import { generateSLHAsync } from "../lib/slhAsync.js";
import {
  Button,
  CopyButton,
  Field,
  Hash,
  PageHead,
  SectionHead,
  Segmented,
  Sigil,
  Tag,
  Voucher,
  friendlyError,
  nextPaint,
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

export default function CampaignStudio() {
  const toast = useToast();
  const [mode, setMode] = useState("private-merkle");
  const [title, setTitle] = useState("X Layer community rebate");
  const [asset, setAsset] = useState("OKB");
  const [voucherAmount, setVoucherAmount] = useState("0.05");
  const [accessCode, setAccessCode] = useState("XLAYERPQ");
  const [merchantPolicy, setMerchantPolicy] = useState("allowlist");
  const [rosterCsv, setRosterCsv] = useState(SAMPLE_ROSTER);
  const [guardians, setGuardians] = useState(null);
  const [guardiansBusy, setGuardiansBusy] = useState(false);
  const [cardQrs, setCardQrs] = useState({});
  const [showAllCards, setShowAllCards] = useState(false);

  const roster = useMemo(() => parseAndAuditRoster(rosterCsv, 1, 1), [rosterCsv]);
  const origin = window.location.origin;
  const claimLink = (code) => `${origin}/?tab=claim&campaign=1&code=${encodeURIComponent(code)}`;
  const shareLink = claimLink(accessCode);
  const isPrivate = mode === "private-merkle";
  const assetLabel = asset === "CUSTOM" ? "tokens" : asset;
  const dropHash = useMemo(() => keccak256(toUtf8Bytes(shareLink)), [shareLink]);
  const total = Number(voucherAmount) * roster.totalCount;

  useEffect(() => {
    if (!isPrivate) return undefined;
    let active = true;
    Promise.all(
      roster.recipients.map(async (r) => [r.leaf, await QRCode.toDataURL(claimLink(r.secret), { width: 224, margin: 0 })])
    )
      .then((entries) => active && setCardQrs(Object.fromEntries(entries)))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [roster, isPrivate, origin]);

  async function handleGenerateGuardians() {
    setGuardiansBusy(true);
    await nextPaint();
    try {
      const ml = [generateMLDSA65(), generateMLDSA65(), generateMLDSA65()];
      const slh = await Promise.all([generateSLHAsync(), generateSLHAsync(), generateSLHAsync()]);
      setGuardians({ ml, slh });
    } catch (err) {
      toast(friendlyError(err), "bad");
    } finally {
      setGuardiansBusy(false);
    }
  }

  const telegramShareUrl = `https://t.me/share/url?url=${encodeURIComponent(shareLink)}&text=${encodeURIComponent(
    `Claim a ${voucherAmount} ${assetLabel} voucher and a free SigilPass on X Layer (code: ${accessCode}):`
  )}`;
  const xShareUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(
    `Just launched "${title}" on @XLayerOfficial with SigilPay. Claim a quantum-proof ${voucherAmount} ${assetLabel} voucher and a SigilPass: ${shareLink}`
  )}`;

  return (
    <div className="page">
      <PageHead
        title="Campaign studio"
        action={
          <Segmented
            label="Who can claim"
            value={mode}
            onChange={setMode}
            options={[
              { value: "private-merkle", label: "Private list" },
              { value: "open-drop", label: "Public drop" },
            ]}
          />
        }
      >
        {isPrivate
          ? "Pay a list of people without publishing who they are. Names stay in this browser."
          : "Share one link. Each key can claim once."}
      </PageHead>

      <div className="split split-studio">
        <section className="panel">
          <h2>Campaign</h2>
          <Field label="Name">
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <div className="form-row">
            <Field label="Pay in">
              <select className="input" value={asset} onChange={(e) => setAsset(e.target.value)}>
                <option value="OKB">OKB</option>
                <option value="USDT">USDT</option>
                <option value="USDG">USDG</option>
                <option value="CUSTOM">Another ERC-20 token</option>
              </select>
            </Field>
            <Field label="Each voucher" error={Number(voucherAmount) > 0 ? "" : "Enter an amount above 0."}>
              <input
                className="input"
                inputMode="decimal"
                value={voucherAmount}
                onChange={(e) => setVoucherAmount(e.target.value)}
              />
            </Field>
          </div>
          <Field
            label="Where it can be spent"
            hint={merchantPolicy === "allowlist" ? "Vouchers only work at the shops on your list." : "Any shop on X Layer can accept these vouchers."}
          >
            <select className="input" value={merchantPolicy} onChange={(e) => setMerchantPolicy(e.target.value)}>
              <option value="allowlist">Only shops you approve</option>
              <option value="open">Any shop</option>
            </select>
          </Field>
          {!isPrivate && (
            <Field label="Access code" hint="Part of the link, so people don't have to type it.">
              <input className="input code" spellCheck="false" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} />
            </Field>
          )}
          {isPrivate && (
            <dl className="totals">
              <div>
                <dt>Recipients</dt>
                <dd>{roster.totalCount}</dd>
              </div>
              <div>
                <dt>Pool needed</dt>
                <dd>
                  {Number.isFinite(total) ? Number(total.toFixed(6)) : 0} {assetLabel}
                </dd>
              </div>
            </dl>
          )}
        </section>

        {isPrivate ? (
          <section className="panel">
            <div className="panel-title">
              <h2>Recipients</h2>
              {roster.warnings.length > 0 ? (
                <Tag tone="amber">{roster.warnings.length} to check</Tag>
              ) : (
                roster.totalCount > 0 && <Tag tone="green">No duplicates</Tag>
              )}
            </div>
            {roster.totalCount > 0 ? (
              <div className="table-scroll roster">
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>ID</th>
                      <th>Contact</th>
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
              <p className="empty">Paste a list below to see your recipients here.</p>
            )}
            <Field label="Edit the list" hint="One person per line: name, ID, contact.">
              <textarea
                className="input code"
                rows={5}
                spellCheck="false"
                value={rosterCsv}
                onChange={(e) => setRosterCsv(e.target.value)}
              />
            </Field>
            <div className="commitment">
              <div>
                <strong>What goes onchain</strong>
                <span className="hash hash-full">{roster.merkleRoot}</span>
              </div>
              <CopyButton text={roster.merkleRoot} what="Copying the hash" />
            </div>
          </section>
        ) : (
          <section className="panel panel-green">
            <h2>Share the drop</h2>
            <Voucher
              kind={title || "Untitled campaign"}
              serial={accessCode}
              value={voucherAmount || "0"}
              unit={assetLabel}
              rows={[
                ["Spend at", merchantPolicy === "allowlist" ? "Approved shops" : "Any shop"],
                ["Limit", "One for each key"],
              ]}
              hash={dropHash}
              sigilLabel="Pattern drawn from this drop's link"
            />
            <p className="link-box hash">{shareLink}</p>
            <div className="actions">
              <CopyButton text={shareLink} label="Copy link" what="Copying the link" />
              <a className="btn btn-sm" href={telegramShareUrl} target="_blank" rel="noreferrer">
                <Send size={15} /> Telegram
              </a>
              <a className="btn btn-sm" href={xShareUrl} target="_blank" rel="noreferrer">
                Post on X
              </a>
            </div>
            <ul className="plain-list">
              <li>A first claim also mints a SigilPass.</li>
              <li>After the campaign ends, unclaimed money is split between sponsors by what each put in.</li>
            </ul>
          </section>
        )}
      </div>

      {isPrivate && roster.recipients.length > 0 && (
        <section className="section print-area">
          <SectionHead
            title="Voucher cards"
            action={
              <Button small icon={Printer} onClick={() => window.print()}>
                Print all {roster.totalCount}
              </Button>
            }
          >
            Print a card or copy a private link for each person. Names never go onchain.
          </SectionHead>
          <div className="cards">
            {roster.recipients.map((r, i) => (
              <article key={r.leaf} className={`card-ticket ${i >= PREVIEW_CARDS && !showAllCards ? "print-only" : ""}`}>
                {cardQrs[r.leaf] ? <img src={cardQrs[r.leaf]} alt={`Claim code for ${r.name}`} /> : <span className="qr-blank" />}
                <div>
                  <strong className="card-value">
                    {voucherAmount || "0"} {assetLabel}
                  </strong>
                  <span>{r.name}</span>
                  <span className="hash">{r.secret}</span>
                </div>
                <div className="card-copy">
                  <CopyButton text={claimLink(r.secret)} label="Copy link" what="Copying the link" />
                </div>
              </article>
            ))}
          </div>
          {roster.totalCount > PREVIEW_CARDS && (
            <button type="button" className="link" onClick={() => setShowAllCards((v) => !v)}>
              {showAllCards ? "Show fewer" : `Show all ${roster.totalCount} cards`}
            </button>
          )}
        </section>
      )}

      <section className="section">
        <SectionHead
          title="Guardian keys"
          action={
            <Button small icon={KeyRound} busy={guardiansBusy} onClick={handleGenerateGuardians}>
              {guardiansBusy ? "Creating keys" : guardians ? "Create new keys" : "Create six keys"}
            </Button>
          }
        >
          Everyday keys run the campaign. Cold keys can freeze it. Each action needs two of three.
        </SectionHead>
        <div className="split">
          {[
            { name: "Everyday keys", tone: "green", keys: guardians?.ml },
            { name: "Cold keys", tone: "blue", keys: guardians?.slh },
          ].map((set) => (
            <div key={set.name} className="keyset">
              <h3>{set.name}</h3>
              <ul>
                {[0, 1, 2].map((i) => (
                  <li key={i}>
                    <Sigil hash={set.keys?.[i].fingerprint} size={56} tone={set.tone} />
                    {set.keys ? <Hash value={set.keys[i].fingerprint} head={6} tail={4} /> : <span>Not created</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
