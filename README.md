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

---

## What Problem Does SigilPay Solve?

Brands, Pump.fun / Web3 token communities, DAOs, and local merchants distribute millions in rebates, community drops, contributor payouts, and gift vouchers — but existing rails fail on three fronts:

1. **Quantum-Exposed Bearer Keys:** Long-lived campaign treasuries, delegated spending authorizations, and offline bearer vouchers expose ECDSA public keys long before settlement ("Harvest Now, Forge Later").
2. **Doxxing & Bot Draining:** Publishing recipient lists onchain leaks user identities, while open airdrops get instantly drained by sybil bots and dumped on DEXs instead of driving merchant/ecosystem utility.
3. **Zero Accountability for Unclaimed Funds:** Unclaimed reward pools sit stranded instead of reconciling transparently and returning dust-free to sponsors.

**SigilPay solves all three natively on X Layer Mainnet:**
- **Fund** a multi-asset pool (`OKB`, `USDT`, `USDG`, or any X Layer / Pump.fun `ERC-20`) with a private Merkle eligibility list (zero PII onchain) or a viral Telegram/X Post-Quantum Red Packet link.
- **Claim** with zero wallet friction (browser `ML-DSA-65` key or **OKX Wallet**) verified live by X Layer's **`0x786C...0100`** precompile, automatically minting an onchain SVG **ERC-5192 SigilPass Post-Quantum SBT**.
- **Spend** at approved merchants online or via **offline QR bills** with 1-click batch settlement (**99.50%** instant merchant payout, **0.50%** commercial protocol fee), or delegate **bounded ML-DSA-65 Spending Passes** to teammates, family, or AI agents.
- **Defend** every treasury with an **orthogonal 2-of-3 SLH-DSA-SHA2-128s (`0x786C...0101`)** hash-based cold circuit-breaker capable of freezing pools and rotating ML-DSA keys even under a hypothetical lattice break.

---

## Mapped Directly to X Layer Judging Criteria

| Criterion | How SigilPay Delivers |
| --- | --- |
| **1. Commercialization & Business Model** | Built-in **0.50% (`50 bps`) settlement fee** on every merchant redemption (`99.50%` instant net payout) + B2B Campaign Studio for brands, DAOs, and Pump.fun creators running anti-dump loyalty vouchers and private contributor payouts. |
| **2. User & Onchain Activity** | Zero-setup claim links & Telegram/X Red Packets lower onboarding to 15 seconds, auto-minting a soulbound **SigilPass PQ SBT** that tracks each user's cumulative verified PQ transactions on X Layer Mainnet. |
| **3. Deep Post-Quantum Integration** | Load-bearing integration of **both** X Layer Mainnet PQ precompiles — **ML-DSA-65 (`...0100`, ~9,006 gas)** for all daily claims, QR bills, passes, and SBT proofs + **SLH-DSA-SHA2-128s (`...0101`, 30,000 gas)** for cold freezes & key rotation — plus **XKO address** formatting (`okx/xlayer-sdk`), **OKX Wallet**, and **ERC-5192 SBTs**. |
| **4. Completeness & UX** | Full-stack Foundry Solidity contracts (20 unit & 256-run fuzz tests passing), a gas relayer so people can claim without a wallet, wallet linking and paper-backup recovery for every SigilPass, English and Chinese, interactive live mainnet precompile attack simulator, offline QR Merchant Till with batch settlement, Dual-PQ Guardian console, and 1-command `npm run judge` verifier. |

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

The contracts aren't on mainnet yet. Until they are, the live site runs as a demo: signatures are checked by X Layer Mainnet, and nothing is sent. Addresses, transactions and measured gas appear here after the proof run below.

<!-- mainnet:end -->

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

# 3. Run all 20 Foundry Solidity unit & 256-run fuzz tests
npm run contracts:test

# 4. Run every contract action against the real mainnet precompiles, without sending anything
npm run dry-run

# 5. Run web SDK & cryptography unit tests and launch the app
cd web && npm install --legacy-peer-deps && npm test && npm run dev
```

Open `http://localhost:5173` to access:
- **Overview:** Generate real ML-DSA-65 & SLH-DSA keys in your browser and verify valid vs. 1-byte forged signatures live on `https://rpc.xlayer.tech`, plus the 30-second *"Try to Cheat"* guardrail check.
- **Claim:** Claim a voucher, mint your **SigilPass ERC-5192 SBT**, link it to OKX Wallet, turn on an SLH-DSA paper backup, and delegate bounded ML-DSA-65 spending passes.
- **Studio:** Audit a private CSV roster locally (catching duplicate IDs, shared contacts, and fuzzy names without leaking PII) or generate viral Telegram/X Red Packet claim links.
- **Till:** Generate QR bills, sign offline on the customer split-view phone, verify locally offline, and batch-settle on X Layer Mainnet.
- **Guardians and Audit:** Sign 2-of-3 ML-DSA-65 and SLH-DSA quorums and verify 0-wei dust pro-rata sponsor refunds.

`npm run dry-run` needs Foundry too. It puts the compiled contracts in place for a single `eth_call`, then claims, pays, freezes, recovers and tries four forbidden actions.

---

## Deploying to X Layer Mainnet

Copy `.env.example` to `.env` and put a funded key in `DEPLOYER_PRIVATE_KEY`. Each step shows what it will spend and asks before sending anything.

```bash
npm run relayer:new      # makes a wallet that only pays gas for /api/relay
npm run deploy:mainnet   # deploys both contracts and publishes their source on Sourcify
npm run proof:mainnet    # one real transaction for every feature, and a public campaign
npm run judge            # checks the deployment
npm run vercel:env       # sets the live site's addresses and relayer key
```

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
| [`contracts/test/SigilPassCard.t.sol`](contracts/test/SigilPassCard.t.sol) | Checks that the onchain SigilPass card matches the web preview exactly and that `tokenURI()` stays under 4M gas |
| [`web/src/lib/`](web/src/lib/) | Browser PQ crypto (`@noble/post-quantum` pinned to `0.7.1` matching `okx/xlayer-sdk`), XKO addresses, OKX Wallet connector, Merkle & offline bill engine |
| [`web/api/relay.js`](web/api/relay.js) | Gas relayer. It sends six signed calls and nothing else, with rate and gas limits |
| [`scripts/dry-run.mjs`](scripts/dry-run.mjs) | Runs the contracts against X Layer's real precompiles without sending anything |
| [`scripts/mainnet-proof-run.mjs`](scripts/mainnet-proof-run.mjs) | Proves every feature with a real transaction and records the gas |
| [`scripts/probe-precompiles.mjs`](scripts/probe-precompiles.mjs) | Live X Layer Mainnet precompile proof script |
| [`scripts/judge.mjs`](scripts/judge.mjs) | 1-command independent verifier (`npm run judge`) |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Cryptographic specification, invariants, and threat model |

---

## License

[MIT](LICENSE)
