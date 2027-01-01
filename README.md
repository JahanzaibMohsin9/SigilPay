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
| SigilVault | [`0x6D3D077c3088200143606819Ef31456D16B0061D`](https://www.oklink.com/x-layer/address/0x6D3D077c3088200143606819Ef31456D16B0061D) | [Sourcify](https://repo.sourcify.dev/196/0x6D3D077c3088200143606819Ef31456D16B0061D) |
| SigilPassSBT | [`0xd84C4619041FDa3ec7A57699d2D9e50dAC45CB53`](https://www.oklink.com/x-layer/address/0xd84C4619041FDa3ec7A57699d2D9e50dAC45CB53) | [Sourcify](https://repo.sourcify.dev/196/0xd84C4619041FDa3ec7A57699d2D9e50dAC45CB53) |

Campaign No. 1 is open to everyone. The access code is `XLAYERPQ`.

Gas measured on X Layer Mainnet, with the transaction that used it:

| Action | Gas | Transaction |
| --- | ---: | --- |
| Create and fund the public campaign | 448,198 | [0x0aa55780…](https://www.oklink.com/x-layer/tx/0x0aa557802d75ff81e5318a40f4ce1783befdd89fb30c21065c6d69dfd05e19c3) |
| Claim with ML-DSA-65 and mint a SigilPass | 475,555 | [0x2339b65d…](https://www.oklink.com/x-layer/tx/0x2339b65d6b9fc2dd1c54c73746767c2e057dd4b6fe01e2d39c9de29840242cf8) |
| Pay a shop, 99.50% net and 0.50% fee | 283,984 | [0x8f92386a…](https://www.oklink.com/x-layer/tx/0x8f92386abfa9600cc2e84fb1ed5d56804cc700b8acd335514deed6e207d2127b) |
| Settle two offline bills together | 454,870 | [0x960390d2…](https://www.oklink.com/x-layer/tx/0x960390d28880da7c221578dc26fe690efdfed36a70a6f0d13df53f77ebb57bc9) |
| Grant a limited spending pass | 265,098 | [0xcac5da68…](https://www.oklink.com/x-layer/tx/0xcac5da685cfa6224b355df140166b4bcfd00fbdbf5fbc875dde9400d04caaf5c) |
| Spend with the pass | 257,453 | [0xe83a3ac0…](https://www.oklink.com/x-layer/tx/0xe83a3ac09cdf5c71d08d593380c79816f99a4e815a25e5d20fa45bd159655816) |
| Cancel the pass | 234,370 | [0xaad170c0…](https://www.oklink.com/x-layer/tx/0xaad170c05d6910956e38594f3741d1691cbfb97be066151343f035ef8c6154ee) |
| Approve a shop, 2 of 3 ML-DSA-65 | 444,970 | [0x1aa04e85…](https://www.oklink.com/x-layer/tx/0x1aa04e85b9596715d5e6c596daf4bd81cde9b253b046123a3cced04f1d4ca619) |
| Freeze, 2 of 3 SLH-DSA | 654,840 | [0xbc9093cb…](https://www.oklink.com/x-layer/tx/0xbc9093cb01ff819d69e581408208f3dd7eea23edb720475db39e07a0ebf60300) |
| Reopen, 2 of 3 SLH-DSA | 654,180 | [0x6b254d01…](https://www.oklink.com/x-layer/tx/0x6b254d0182fef7e08f0ab003aa5e71d18e35aa085a7a8c9e55becd3e738d07cd) |
| Move the SigilPass to a wallet | 233,510 | [0x7a1bc692…](https://www.oklink.com/x-layer/tx/0x7a1bc692ba9ced4ccd747abca1b9df211d0399d7069d45cb5ffe54d4a5647eee) |
| Turn on a paper backup | 233,300 | [0x41a828cf…](https://www.oklink.com/x-layer/tx/0x41a828cf34e1b35df052548db3e49f8dce253856d737ffd09ae60852c90eef8e) |
| Recover the pass with SLH-DSA | 548,810 | [0x6c2ee24f…](https://www.oklink.com/x-layer/tx/0x6c2ee24f7cbe3851555984984e2b23a9c4b250fec72e70f440aee4c879acff8a) |
| Create a campaign that ends in 120 seconds | 402,863 | [0x077f624e…](https://www.oklink.com/x-layer/tx/0x077f624ee8347f7e2c65268db02eea75419727452248e923a7d815647f97acc1) |
| Sponsor 2 adds to the pool | 93,224 | [0xb188f3c3…](https://www.oklink.com/x-layer/tx/0xb188f3c30c58755d7e6b3f65565756197ab537dbf6017f550b2e3f48ede6a604) |
| Sponsor 3 adds to the pool | 93,224 | [0x5f2ebb9d…](https://www.oklink.com/x-layer/tx/0x5f2ebb9d5ea0126e3daab3b64be3426dc0bb0b703ad20f024986625a3aa86a93) |
| One voucher is claimed before it ends | 457,849 | [0xf9efa52f…](https://www.oklink.com/x-layer/tx/0xf9efa52fb164a2864dff59564d355695b4e5f3b798ce2a646deddcb0960289d8) |
| Return unclaimed money to three sponsors | 105,469 | [0x5b1568fb…](https://www.oklink.com/x-layer/tx/0x5b1568fb0a577fcf709e7ec80e56553e7841483f1f8b0a908ef8a6514428d841) |

<!-- mainnet:end -->

<!-- version:start -->

> **Version 2 is ready but not live yet.** The pair above is version 1, built from commit [`3117a5e`](https://github.com/JahanzaibMohsin9/SigilPay/tree/3117a5e/contracts/src), and can't be changed. It has [five known issues](docs/ARCHITECTURE.md#7-known-issues-in-version-1) that version 2 fixes, so only put in what you can afford to lose. The app works with both, and turns on what version 2 adds when it's deployed.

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
