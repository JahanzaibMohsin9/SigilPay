# SigilPay Architecture & Security Model

## 1. Dual-PQ Orthogonal Cryptographic Architecture

SigilPay removes single-algorithm post-quantum risk by separating operational authority from cold emergency governance across **both** native NIST Post-Quantum precompiles deployed on X Layer Mainnet (Chain ID `196`):

| Layer | Algorithm | Standard | X Layer Precompile | Input Layout | Role in SigilPay |
| --- | --- | --- | --- | --- | --- |
| **Tier 1 (Operational)** | `ML-DSA-65` | NIST FIPS 204 (Module-Lattice) | `0x786C617965720000000000000000000000000100` | `pk(1952) \|\| sig(3309) \|\| msg(32)` | Voucher claims, offline QR merchant bills, bounded spending passes, SigilPass SBT minting, 2-of-3 operational guardians |
| **Tier 2 (Cold Circuit-Breaker)** | `SLH-DSA-SHA2-128s` | NIST FIPS 205 (Stateless Hash) | `0x786C617965720000000000000000000000000101` | `pk(32) \|\| msg(32) \|\| sig(7856)` | 2-of-3 emergency campaign freeze/unfreeze and ML-DSA guardian key rotation (pure SHA-256 assumptions, zero lattice dependency) |

### Compact Storage Design
Rather than storing 1,952-byte ML-DSA-65 public keys in EVM storage slots, `SigilVault` and `SigilPassSBT` persist 32-byte `keccak256(publicKey)` fingerprints. Full public keys are supplied in calldata only at signature verification time and immediately checked against their stored fingerprint before calling X Layer's precompiles.

## 2. Accounting Invariant

At every block, every campaign `c` satisfies:

```text
c.totalFunded == c.unclaimedBalance
               + c.totalHeldInVouchers
               + c.totalPaidToMerchants
               + c.totalFeesCollected
               + c.totalRefunded
```

- **Commercial Settlement Fee:** Fixed at deployment (`50 bps = 0.50%`, hard-capped at `500 bps`). Every merchant settlement pays `99.50%` net directly to the approved merchant and `0.50%` to `feeTreasury`.
- **Dust-Free Multi-Sponsor Refunds:** After `expiresAt`, `refundExpired(campaignId)` distributes `unclaimedBalance` proportionally across every co-sponsor, assigning any integer-division remainder to the final sponsor so **0 wei** is ever stranded.

## 3. Privacy & Offline Resilience

- **Zero PII Onchain:** Private campaign rosters (names, emails, handles, IDs) are audited for duplicates locally inside the browser and committed onchain only as a single 32-byte sorted-pair Keccak256 Merkle root.
- **Offline QR Checkout:** A customer's phone signs a domain-separated `SIGIL_REDEEM_V1` bill digest with ML-DSA-65 offline. The merchant till verifies the signature locally via `@noble/post-quantum` and queues bills for 1-click `batchRedeemVouchers()` settlement once connectivity returns. Signed bills are kept in the browser, so they survive a reload, and the app itself opens offline after one visit.
- **Bounded Spending Passes:** Voucher holders delegate capped sub-keys (`merchantLimit`, `maxAmount`, `maxUses`, `expiresAt`) revocable in one ML-DSA-65 signature.

## 4. Linking and Recovering a SigilPass

A SigilPass belongs to an ML-DSA-65 key, not to an address. Each of these actions signs the pass number, the contract, the chain and a nonce that only goes up:

| Action | Signed by | Effect |
| --- | --- | --- |
| `linkWallet` | The pass's ML-DSA-65 key | Moves the pass to a wallet. It stays soulbound, so it can't be sold or sent from there |
| `setRecoveryKey` | The pass's ML-DSA-65 key | Stores the fingerprint of an SLH-DSA key. It can be set once, so a stolen ML-DSA-65 key can't replace it |
| `rotateKeyWithSLHDSA` | The SLH-DSA key and the new ML-DSA-65 key | Gives the pass a new key and retires the old one for good |

The web app turns the SLH-DSA key into a paper code of twelve groups of four characters. It holds 192 bits of randomness, the pass number and a checksum. The code is shown once and never stored. Recovery moves the pass, not vouchers: those stay with the key that claimed them.

## 5. Gas Relayer

`web/api/relay.js` pays gas for people without a wallet. Every call it sends is already signed by the user, so it can delay a request but can't change one.

- It sends only `claimVoucher`, `redeemVoucher`, `batchRedeemVouchers`, `mintWithProof`, `linkWallet` and `rotateKeyWithSLHDSA`, and only to the two SigilPay contracts. It decodes each call and refuses anything that doesn't encode back to the same bytes.
- It checks every post-quantum signature itself and simulates the call before spending gas.
- It limits requests per IP address, per key and per day, and caps gas and gas price. It stops when its balance runs low.
- Without a KV store, each server instance counts its own limits. Set `KV_REST_API_URL` and `KV_REST_API_TOKEN` to share them. Either way, the most it can lose is the small balance it holds.

Paper backups, spending passes, guardian actions, new campaigns and refunds need a connected wallet with a little OKB.

## 6. Threat Model & Prototype Boundaries

| Threat | Mitigation |
| --- | --- |
| Quantum key harvesting on exposed voucher / treasury pubkeys | All voucher claims, redemptions, passes, and guardian quorums are verified by X Layer's native ML-DSA-65 and SLH-DSA precompiles |
| Hypothetical lattice cryptanalysis breakthrough | 2-of-3 SLH-DSA-SHA2-128s cold guardians can freeze any campaign and rotate ML-DSA keys using pure hash-based cryptography |
| Double-claim or replay across chains/contracts | Domain-separated digests bind `block.chainid`, `address(this)`, `campaignId`, `round`, `nonce`, and `billId` |
| Unauthorized merchant redemption (voucher misuse) | Enforceable per-campaign merchant allowlist (`MerchantNotApproved()`) |
| Lost or stolen SigilPass key | An SLH-DSA paper backup moves the pass to a new key and retires the old one |
| Private claim code leaking through server logs | Codes sit behind the `#` in the link, which browsers never send to a server |
| Relayer drained or misused | Six allowed calls, local signature checks, rate and gas limits, and a separate wallet with a small balance |
| Lost guardian keys | Keys are saved only to a file the campaign owner downloads. Without that file, nobody can freeze or manage the campaign |
| Two everyday guardian keys stolen | They control that campaign's money: they can cancel any voucher, which returns its balance to the pool, then publish a recipient list of their own and claim it. Two cold keys can freeze the campaign and replace the everyday ones, so keep each key with a different person |
| Someone copies a private claim before it lands | A claim's code and proof are visible while the transaction waits, and a code works for whoever uses it first. The relayer sends straight to X Layer's own RPC, which keeps that window to about a block. Treat a private link like cash |
| Tokens that charge a fee on transfer | The source here credits what actually arrives. The live vault records the amount it asked for, so such a token would leave its campaign short. Tokens that change balances by themselves aren't supported by either. The studio warns creators before they fund one |
| Offline double-spend before settlement | Offline signatures cannot prove global state until settled; shops carry bounded exposure capped by last-synced balance until batch settlement |
| Smart contract audit status | Built for X Layer Post-Quantum Season; independent third-party audit is required prior to institutional TVL |

## 7. Known Issues in the Deployed Contracts

The live contracts were deployed from commit `3117a5e` and can't be upgraded. A later review found the issues below. Each one was reproduced in a test against that source. All are fixed in `contracts/src`, and covered by `contracts/test/SigilPaySafety.t.sol`, but **the fixed contracts haven't been deployed**.

| Issue in the live contracts | What it means | Fix in this repository |
| --- | --- | --- |
| A campaign can be funded with a token address that has no contract yet | The vault records money it never received. If a token is later created at that address, the fake campaign can draw on honest campaigns that use it. OKB, USDT, USDG and any token that already exists aren't affected | `createCampaign` refuses an address with no code, and the vault credits only what arrives |
| One sponsor that refuses its refund blocks everyone's | `refundExpired` reverts as a whole, so no sponsor of that campaign gets unclaimed money back. Anyone can add themselves as a sponsor | A failed refund is set aside, and that sponsor collects it with `withdrawRefund`. A campaign takes at most 100 sponsors |
| A voucher cancelled after the refund | Its balance goes back to a pool that can't be refunded twice, so it stays in the vault | `refundExpired` can run again whenever there's money in the pool |
| A SigilPass can be put on an address that didn't ask for it | Each address holds one pass, so that address can't hold its own until the other is moved | `returnPass` gets rid of it, and after that only the address itself can link a pass |
| Bill numbers are shared by every voucher | Someone who sees a payment waiting can use its bill number first, and the payment fails. No money moves, and signing a new bill works. The app uses random bill numbers, so they can't be guessed in advance | Bill numbers are counted per voucher |

Until there's a new deployment, keep campaigns on the live vault small, and cancel lost vouchers before the campaign's refund.
