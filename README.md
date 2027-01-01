<p align="center">
  <img src="brand/logo-256.png" width="112" alt="SigilPay Logo" />
</p>

<h1 align="center">SigilPay</h1>

<p align="center">
  <strong>Post-Quantum Programmable Vouchers, Private Community Drops &amp; Instant Merchant Settlement on X Layer Mainnet</strong>
</p>

<p align="center">
  Built from scratch for the <strong>OKX X Layer × Pump.fun Post-Quantum Season Hackathon</strong>
</p>

<p align="center">
  <a href="https://sigilpay-xlayer.vercel.app/"><img alt="Live Demo on X Layer" src="https://img.shields.io/badge/Live_Demo-sigilpay--xlayer.vercel.app-0B6B4A?style=for-the-badge&labelColor=11211A" /></a>
  <a href="https://github.com/JahanzaibMohsin9/SigilPay/actions"><img alt="CI Status" src="https://img.shields.io/github/actions/workflow/status/JahanzaibMohsin9/SigilPay/ci.yml?branch=main&style=for-the-badge&label=CI&labelColor=11211A&color=0B6B4A" /></a>
  <img alt="NIST FIPS 204 ML-DSA-65" src="https://img.shields.io/badge/ML--DSA--65-0x786C...0100-0B6B4A?style=for-the-badge&labelColor=11211A" />
  <img alt="NIST FIPS 205 SLH-DSA" src="https://img.shields.io/badge/SLH--DSA--128s-0x786C...0101-3A3FB5?style=for-the-badge&labelColor=11211A" />
  <img alt="ERC-5192 Soulbound" src="https://img.shields.io/badge/SigilPass_SBT-ERC--5192-0B6B4A?style=for-the-badge&labelColor=11211A" />
</p>

<p align="center">
  <strong><a href="https://sigilpay-xlayer.vercel.app/">Try Live App (30-Second Guided Demo)</a></strong> ·
  <a href="https://sigilpay-xlayer.vercel.app/?tab=claim&campaign=1&code=XLAYERPQ">Claim &amp; Mint PQ SBT</a> ·
  <a href="https://sigilpay-xlayer.vercel.app/?tab=studio">Campaign Studio</a> ·
  <a href="https://sigilpay-xlayer.vercel.app/?tab=till">Offline QR Till</a> ·
  <a href="https://sigilpay-xlayer.vercel.app/?tab=guardians">Dual-PQ Guardians</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a>
</p>

<p align="center">
  <strong><a href="docs/JUDGES.md">Judges: check it in 60 seconds</a></strong> ·
  <a href="docs/BUSINESS.md">Business model and unit economics</a>
</p>

<p align="center">
  <a href="https://sigilpay-xlayer.vercel.app/"><img src="docs/images/hero.webp" width="900" alt="The SigilPay home page. A strip shows live mainnet figures, and X Layer has accepted a real signature and refused an altered copy." /></a>
</p>

<p align="center">
  <img src="docs/images/screens.webp" width="900" alt="A SigilPass card with its rosette, a QR bill on the customer's phone, and the till blocking a signed bill after its amount was changed." />
  <br />
  <sub>Every SigilPass rosette is drawn from its owner's ML-DSA-65 key. The till spots a changed bill and refuses it, with no connection needed.</sub>
</p>

---

## What Problem Does SigilPay Solve?

Brands, Pump.fun / Web3 token communities, DAOs, and local merchants distribute millions in rebates, community drops, contributor payouts, and gift vouchers — but existing rails fail on three fronts:

1. **Quantum-Exposed Bearer Keys:** Long-lived campaign treasuries, delegated spending authorizations, and offline bearer vouchers expose ECDSA public keys long before settlement ("Harvest Now, Forge Later").
2. **Doxxing & Bot Draining:** Publishing recipient lists onchain leaks user identities, while open airdrops get instantly drained by sybil bots and dumped on DEXs instead of driving merchant/ecosystem utility.
3. **Zero Accountability for Unclaimed Funds:** Unclaimed reward pools sit stranded instead of reconciling transparently and returning dust-free to sponsors.

**SigilPay solves all three natively on X Layer Mainnet:**
- **Fund** a multi-asset pool (`OKB`, `USDT`, `USDG`, or any X Layer / Pump.fun `ERC-20`) with a private Merkle eligibility list (zero PII onchain) or a viral Telegram/X Post-Quantum Red Packet link.
- **Claim** with zero wallet friction (browser `ML-DSA-65` key or **OKX Wallet**) verified live by X Layer's **`0x786C...0100`** precompile, automatically minting an onchain SVG **ERC-5192 SigilPass Post-Quantum SBT**.
- **Spend** at approved merchants online or via **offline QR bills** with 1-click batch settlement (**99.50%** instant merchant payout, **0.50%** commercial protocol fee), or delegate **bounded ML-DSA-65 Spending Passes** to teammates, family, or [AI agents](#let-an-ai-agent-pay).
- **Defend** every treasury with an **orthogonal 2-of-3 SLH-DSA-SHA2-128s (`0x786C...0101`)** hash-based cold circuit-breaker capable of freezing pools and rotating ML-DSA keys even under a hypothetical lattice break.

---

## Mapped Directly to X Layer Judging Criteria

| Criterion | How SigilPay Delivers |
| --- | --- |
| **1. Commercialization & Business Model** | Built-in **0.50% (`50 bps`) settlement fee** on every merchant redemption (`99.50%` instant net payout) + B2B Campaign Studio for brands, DAOs, and Pump.fun creators running anti-dump loyalty vouchers and private contributor payouts. A relayed claim costs about $0.0008 in gas, so a payment covers its own gas from about $0.10. See [`docs/BUSINESS.md`](docs/BUSINESS.md). |
| **2. User & Onchain Activity** | Zero-setup claim links & Telegram/X Red Packets lower onboarding to 15 seconds, auto-minting a soulbound **SigilPass PQ SBT** that tracks each user's cumulative verified PQ transactions on X Layer Mainnet. |
| **3. Deep Post-Quantum Integration** | Load-bearing integration of **both** X Layer Mainnet PQ precompiles — **ML-DSA-65 (`...0100`, ~9,006 gas)** for all daily claims, QR bills, passes, and SBT proofs + **SLH-DSA-SHA2-128s (`...0101`, 30,000 gas)** for cold freezes & key rotation — plus **XKO address** formatting (`okx/xlayer-sdk`), **OKX Wallet**, and **ERC-5192 SBTs**. |
| **4. Completeness & UX** | Full-stack Foundry Solidity contracts (39 unit, fuzz and invariant tests passing), a gas relayer so people can claim without a wallet, wallet linking and paper-backup recovery for every SigilPass, English and Chinese, interactive live mainnet precompile attack simulator, a two-phone checkout that also works with no signal, Dual-PQ guardians who each sign on their own device, a payment tool for AI agents, and 1-command `npm run judge` verifier. |

---

## Architecture

```mermaid
flowchart LR
  S["Sponsors / Brands / Pump.fun Creators\n(OKB · USDT · USDG · ERC-20)"] --> V
  G1["Tier 1: 2-of-3 ML-DSA-65 Guardians\nPrecompile 0x786C...0100 (~9k gas)"] --> V
  G2["Tier 2: 2-of-3 SLH-DSA Cold Circuit Breaker\nPrecompile 0x786C...0101 (30k gas)"] --> V
  V[["SigilVault.sol\nX Layer Mainnet (196)"]]
  V -->|"ML-DSA-65 Proof +\nAuto-Mint ERC-5192"| SBT["SigilPassSBT.sol\n(Onchain SVG Identity)"]
  V -->|"Private Voucher +\nBounded Spending Passes"| U["Recipient Phone / OKX Wallet"]
  U -->|"Offline QR Bill\n(ML-DSA-65 Signed)"| M["Merchant Till\n99.5% Net · Batch Settle"]
  V -->|"0.50% Commercial Fee"| T["Protocol Fee Treasury"]
  V -.->|"After Expiry:\n0-Wei Dust Pro-Rata Refund"| S
```

Every campaign enforces one public accounting invariant at every block:

> **`totalFunded == unclaimedBalance + totalHeldInVouchers + totalPaidToMerchants + totalFeesCollected + totalRefunded`**

---

## Live on X Layer Mainnet

<!-- mainnet:start -->

| Contract | Address | Verified source |
| --- | --- | --- |
| SigilVault | [`0x40b29bD4C8A41DB8Dc33D20a696f0ff644f8eCa8`](https://www.oklink.com/x-layer/address/0x40b29bD4C8A41DB8Dc33D20a696f0ff644f8eCa8) | [Sourcify](https://repo.sourcify.dev/196/0x40b29bD4C8A41DB8Dc33D20a696f0ff644f8eCa8) |
| SigilPassSBT | [`0x84E83e02D5B203930CBAec4E8985624595b7Fc3b`](https://www.oklink.com/x-layer/address/0x84E83e02D5B203930CBAec4E8985624595b7Fc3b) | [Sourcify](https://repo.sourcify.dev/196/0x84E83e02D5B203930CBAec4E8985624595b7Fc3b) |

Campaign No. 1 is open to everyone. The access code is `XLAYERPQ`.

Gas measured on X Layer Mainnet, with the transaction that used it:

| Action | Gas | Transaction |
| --- | ---: | --- |
| Create and fund the public campaign | 448,655 | [0xda1507f9…](https://www.oklink.com/x-layer/tx/0xda1507f96af8327a44fa067b4a7c5027ceff2fbe3aa337a81da62df94b09f785) |
| Claim with ML-DSA-65 and mint a SigilPass | 478,001 | [0xab56aa7c…](https://www.oklink.com/x-layer/tx/0xab56aa7cf568ad5320a851e5876f9e4b10660137b8175180b38058c420fb0352) |
| Pay a shop, 99.50% net and 0.50% fee | 284,392 | [0x191cc76c…](https://www.oklink.com/x-layer/tx/0x191cc76c6fece2efb67a513ebe42119e551d8ac8443ec664c4b27719b6d67793) |
| Settle two offline bills together | 454,300 | [0xfb155539…](https://www.oklink.com/x-layer/tx/0xfb15553931b50d7ccd2634253f506898c9547850eb0ce1ba099f322a6b8ac1e1) |
| Settle a good bill and skip one that can't be paid | 454,420 | [0xb3adc01a…](https://www.oklink.com/x-layer/tx/0xb3adc01a17d9f06c02f3b3a4e03def85771a982a971dc82063e07d8bac5a7b98) |
| Grant a limited spending pass | 265,392 | [0xb040bae5…](https://www.oklink.com/x-layer/tx/0xb040bae521e5231d54d2a6173280a5b8819f2b3df5897d7538b60d6969ab786d) |
| Spend with the pass | 257,725 | [0x9fb77228…](https://www.oklink.com/x-layer/tx/0x9fb77228eaecc48f66369b9b8affd905dd57a0565998e326667ea74ed63690b3) |
| Cancel the pass | 234,760 | [0x8a64e981…](https://www.oklink.com/x-layer/tx/0x8a64e98190199d8c5bca999aab25a1beb3180df1947fdd613c3b5d6ae9df9c09) |
| Approve a shop, 2 of 3 ML-DSA-65 | 444,820 | [0x2b748c3e…](https://www.oklink.com/x-layer/tx/0x2b748c3e76e3a8f694a2686abe02e37f6f016bb663089c8c4c1deebb876a3b0b) |
| Freeze, 2 of 3 SLH-DSA | 654,600 | [0xbe1d6afd…](https://www.oklink.com/x-layer/tx/0xbe1d6afd9f3a3bbb1e6e16c661eb1ce95fff32267f247322513cee0502cbf077) |
| Reopen, 2 of 3 SLH-DSA | 654,450 | [0x89c7570f…](https://www.oklink.com/x-layer/tx/0x89c7570f6a9e767518ca4c51bdfa462cdb2c6880881371b6a59558131647cdf9) |
| Move the SigilPass to a wallet | 232,940 | [0x0c046700…](https://www.oklink.com/x-layer/tx/0x0c046700d6d762eaded8ed115c2beb20157689b1361642e3514ee7d469bec9aa) |
| Turn on a paper backup | 233,180 | [0xf4de4199…](https://www.oklink.com/x-layer/tx/0xf4de4199c3d0e92950f318e6f2af841fa61a0d02584968361500b7c02c3dbd20) |
| Recover the pass with SLH-DSA | 548,960 | [0x3d645f2f…](https://www.oklink.com/x-layer/tx/0x3d645f2f59f24c41023daec86930f752ace47b23601490469aa56a24f161874a) |
| Move the old key's vouchers to the new key | 155,717 | [0xb8be8c5a…](https://www.oklink.com/x-layer/tx/0xb8be8c5aa2bacb87b0d1077aba207b21bb920a1b7824fade2621a9b69679f3ee) |
| Create a private campaign with set amounts | 424,295 | [0x6b20f774…](https://www.oklink.com/x-layer/tx/0x6b20f774b8db058fd50cd8f2278bc3ee9cd9c344249318c855d2b33ed6776a3e) |
| Claim the amount on the list | 338,200 | [0xadb29c6e…](https://www.oklink.com/x-layer/tx/0xadb29c6ed6f74830597ae841df328d4c7c620bdbac12d5c3d450cd7b2d1ccd2a) |
| Create a campaign that ends in 120 seconds | 403,280 | [0xfbb54669…](https://www.oklink.com/x-layer/tx/0xfbb54669ffc8d81961622471d7770fdaa457cd1e22b1b7ee1e5626107acd795e) |
| Sponsor 2 adds to the pool | 93,542 | [0x20e4b770…](https://www.oklink.com/x-layer/tx/0x20e4b77036fc394c8438b379647adf84fe0ee04d44767852ccb40f338ee57fd8) |
| Sponsor 3 adds to the pool | 93,542 | [0xd3ec15f8…](https://www.oklink.com/x-layer/tx/0xd3ec15f8777fe22a07b9b8b90b1e7b3e9e139a2d3e0620146c0103199359cf09) |
| One voucher is claimed before it ends | 460,363 | [0xf188ab58…](https://www.oklink.com/x-layer/tx/0xf188ab58d576b450618a985689f537b757205526dffc263efcf55e28b8d981f6) |
| Return unclaimed money to three sponsors | 105,246 | [0xb8fcd1df…](https://www.oklink.com/x-layer/tx/0xb8fcd1dfcfb0c0d1c2862753be0b464db2a73e19d73823a112742ba1a755fc98) |

<!-- mainnet:end -->

<!-- version:start -->

> **Version 2 is live**, built from the source in this repository. It hasn't had an independent audit, so only put in what you can afford to lose.

<!-- version:end -->

### What version 2 adds

| Before | Now |
| --- | --- |
| Bills had to settle in the order they were signed, and one bad bill stopped the batch | Any order. A bad bill is skipped, with the reason beside it, and the rest are paid |
| Losing a key meant losing its vouchers, even with a paper backup | Recovery brings the vouchers along |
| Everyone on a private list got the same amount | Each person can have their own amount, which the contract enforces |
| A campaign could get a different number from the one its private codes were made for | It launches only with the number its codes need |

---

## Quickstart & Independent Verification (Under 60 Seconds)

Prerequisites: **Node 22+** and **Foundry** (`forge`). No private keys or API keys needed to run tests or verify live X Layer Mainnet precompiles.

```bash
git clone https://github.com/JahanzaibMohsin9/SigilPay.git
cd SigilPay
npm install

# 1. Verify BOTH X Layer Mainnet PQ precompiles live (ML-DSA-65 & SLH-DSA-SHA2-128s)
npm run probe:pq

# 2. Run the independent read-only judge verifier against X Layer Mainnet
npm run judge

# 3. Run all 39 Foundry unit, fuzz and invariant tests
npm run contracts:test

# 4. Run every contract action against the real mainnet precompiles, without sending anything
npm run dry-run

# 5. Run web SDK & cryptography unit tests and launch the app
cd web && npm ci && npm test && npm run dev
```

Open `http://localhost:5173` to access:
- **Overview:** Generate real ML-DSA-65 & SLH-DSA keys in your browser and verify valid vs. 1-byte forged signatures live on `https://rpc.xlayer.tech`, plus the 30-second *"Try to Cheat"* guardrail check.
- **Overview:** Watch new SigilPasses and shop payments arrive from mainnet on the SigilPass wall.
- **Claim:** Claim a voucher, spend part of it at a demo shop with one click and no gas, mint your **SigilPass ERC-5192 SBT**, link it to OKX Wallet, turn on an SLH-DSA paper backup, and delegate bounded ML-DSA-65 spending passes.
- **Pay:** Scan a shop's code with your phone and sign. With no signal, your phone shows a moving code and the shop's camera reads the signed bill from it. Your vouchers and spending passes are here too.
- **Studio:** Audit a private CSV roster locally (catching duplicate IDs, shared contacts, and fuzzy names without leaking PII) or generate viral Telegram/X Red Packet claim links. Then follow who has claimed and spent, top up the pool, or start a new round.
- **Till:** Show a bill as a QR code and watch it turn to **Paid** by itself, scan offline bills with the camera, settle them together, and export the day as a CSV file.
- **Guardians and Audit:** Each guardian keeps their own keys and approves through a link, so no key is ever shared. Sign 2-of-3 ML-DSA-65 and SLH-DSA quorums and verify 0-wei dust pro-rata sponsor refunds.

`npm run dry-run` needs Foundry too. It puts the compiled contracts in place for a single `eth_call`, then claims, pays, freezes, recovers and tries eight forbidden actions.

---

## Let an AI agent pay

Give an agent a spending pass and it can pay shops up to the limit you set, and no further. The vault enforces the limit, so a confused or hijacked agent can't get past it. You can cancel the pass at any time.

1. On the **Pay** page, create a pass and save its file.
2. Point your agent at it. In the config of any MCP client:

```json
{
  "mcpServers": {
    "sigilpay": {
      "command": "node",
      "args": ["/path/to/SigilPay/agent/cli.mjs", "/path/to/sigilpay-pass.json", "mcp"]
    }
  }
}
```

It gets three tools: `sigilpay_allowance`, `sigilpay_read_bill` and `sigilpay_pay`. The same works from a terminal:

```bash
node agent/cli.mjs pass.json allowance
node agent/cli.mjs pass.json pay "<payment link from a till>"
```

Payments go through the relayer, so the agent needs no wallet and no OKB. The pass file holds a key that can spend, so treat it like cash.

---

## Deploying to X Layer Mainnet

Copy `.env.example` to `.env` and put a funded key in `DEPLOYER_PRIVATE_KEY`. Each step shows what it will spend and asks before sending anything.

```bash
npm run relayer:new      # once: makes a wallet that only pays gas for /api/relay
npm run release          # tests, deploys, proves every feature, updates the live site
```

`npm run release` runs these in order, and can be run again if it stops partway:

| Step | What it does |
| --- | --- |
| Checks | Contract, web and agent tests, a production build, and the dry run |
| `deploy:mainnet` | Deploys both contracts and publishes their source on Sourcify |
| `proof:mainnet` | Sends one real transaction for every feature, and opens a public campaign |
| `judge` | Checks the deployment |
| `vercel:env` | Sets the live site's addresses and relayer key |
| Push | Commits the new addresses and pushes `main`, so the site rebuilds |

It costs about 0.025 OKB, and 0.01 more if the relayer is low. Most of that is the public campaign's vouchers. Campaigns and vouchers on an older vault stay there, but the site shows only the new one. Once an old campaign ends, anyone can call `refundExpired` on it from OKLink to return its unclaimed money.

The proof run saves its progress in `.proof/`, so it can be stopped and started again without paying twice. That folder also holds the public campaign's guardian keys, so back it up and never commit it.

To rehearse for free, run `npm run local-chain` in one terminal and point `XLAYER_RPC_URL` at `http://127.0.0.1:8546` in another. Contracts there accept every signature, because anvil doesn't have X Layer's precompiles.

---

## Repository Structure

| Path | Purpose |
| --- | --- |
| [`contracts/src/libraries/XLayerPQ.sol`](contracts/src/libraries/XLayerPQ.sol) | Native Solidity wrapper for X Layer `ML-DSA-65` (`...0100`) and `SLH-DSA-SHA2-128s` (`...0101`) precompiles |
| [`contracts/src/SigilPassSBT.sol`](contracts/src/SigilPassSBT.sol) | ERC-721 + ERC-5192 Soulbound Post-Quantum Identity with fully onchain SVG metadata |
| [`contracts/src/SigilVault.sol`](contracts/src/SigilVault.sol) | Multi-asset programmable voucher vault, commercial fee engine, bounded passes, dual-PQ guardians, and exact refunds |
| [`contracts/test/SigilPay.t.sol`](contracts/test/SigilPay.t.sol) | 17 Foundry tests including 256-run fuzz verification of dust-free multi-sponsor refunds |
| [`contracts/test/SigilPaySafety.t.sol`](contracts/test/SigilPaySafety.t.sol) | Regression tests for the [known issues](docs/ARCHITECTURE.md#7-known-issues-in-version-1), and an invariant that the vault always holds enough to pay everyone |
| [`contracts/test/SigilPayV2.t.sol`](contracts/test/SigilPayV2.t.sol) | Tests for what version 2 adds |
| [`contracts/test/SigilPassCard.t.sol`](contracts/test/SigilPassCard.t.sol) | Checks that the onchain SigilPass card matches the web preview exactly and that `tokenURI()` stays under 4M gas |
| [`web/src/lib/`](web/src/lib/) | Browser PQ crypto (`@noble/post-quantum` pinned to `0.7.1` matching `okx/xlayer-sdk`), XKO addresses, OKX Wallet connector, Merkle & offline bill engine |
| [`web/api/relay.js`](web/api/relay.js) | Gas relayer. It sends 13 kinds of signed call and nothing else, with rate and gas limits |
| [`agent/`](agent/) | The payment tool for AI agents: an MCP server and a command line |
| [`scripts/release.mjs`](scripts/release.mjs) | Tests, deploys and publishes a new version in one command |
| [`scripts/dry-run.mjs`](scripts/dry-run.mjs) | Runs the contracts against X Layer's real precompiles without sending anything |
| [`scripts/mainnet-proof-run.mjs`](scripts/mainnet-proof-run.mjs) | Proves every feature with a real transaction and records the gas |
| [`scripts/probe-precompiles.mjs`](scripts/probe-precompiles.mjs) | Live X Layer Mainnet precompile proof script |
| [`scripts/judge.mjs`](scripts/judge.mjs) | 1-command independent verifier (`npm run judge`) |
| [`docs/JUDGES.md`](docs/JUDGES.md) | A 60-second check of the live app, then attacks to try |
| [`docs/BUSINESS.md`](docs/BUSINESS.md) | Fees, measured gas costs, customers and rollout |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Cryptographic specification, invariants, and threat model |

---

## License

[MIT](LICENSE)
