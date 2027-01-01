# Judges: check SigilPay in 60 seconds

You don't need a wallet, OKB or an account. Everything below runs on X Layer Mainnet.

## The 60-second check

1. **Open the [live app](https://sigilpay-xlayer.vercel.app/).** The dark strip shows passes, claims and payments read from the contracts. **See the wall** jumps to every recent SigilPass, with a link to the transaction that minted it.
2. **Press Check on X Layer.** Your browser makes a post-quantum key and signs. X Layer accepts the signature and refuses a copy with one byte changed.
3. **[Claim a voucher](https://sigilpay-xlayer.vercel.app/?tab=claim).** Press **Sign and claim**. Our relayer pays the gas, and your SigilPass is minted in the same transaction.
4. **Press Spend 0.0001 OKB at a demo shop.** The shop gets 99.5% and SigilPay 0.5%. **Verified transactions** on your card goes from 1 to 2.
5. **Go back to the wall.** Your pass is marked **Yours**, and your payment is in the list.

If the public campaign has run out, steps 1, 2 and the commands below still work.

**With a second phone:** open the [till](https://sigilpay-xlayer.vercel.app/?tab=till) on one and press **Create bill**. Scan the code with the other, which needs a voucher, and pay. The till turns to **Paid** by itself.

## Try to break it

| Attack | Where | What should happen |
| --- | --- | --- |
| Forge a signature | Overview, **Try it live** | X Layer returns `0x00` |
| Claim twice with one key | Claim | The button reads **Already claimed**, and the vault reverts with `NullifierAlreadyUsed` |
| Use a wrong access code | Claim, with a new key | **That access code is wrong** |
| Change the amount on a signed bill | Till, after claiming: turn on **Work offline**, sign a bill, then **Change amount** | The bill is blocked, even offline |
| Make the relayer pay for something else | Command below | HTTP 403, `NOT_ALLOWED` |

This asks the relayer to send a refund, which it doesn't cover:

```bash
curl -X POST https://sigilpay-xlayer.vercel.app/api/relay \
  -H "content-type: application/json" \
  -d '{"to":"0x6D3D077c3088200143606819Ef31456D16B0061D","data":"0x1402b17a0000000000000000000000000000000000000000000000000000000000000002"}'
```

## Check it from the command line

You need Node 22 or newer. `dry-run` and `contracts:test` also need [Foundry](https://getfoundry.sh). None of them need a key or send a transaction.

```bash
git clone https://github.com/JahanzaibMohsin9/SigilPay.git
cd SigilPay
npm install
npm run judge            # 8 checks against the deployed contracts
npm run simulate         # claim, pay and link a wallet on the live contracts, read-only
npm run probe:pq         # both post-quantum precompiles, real and forged
npm run dry-run          # 33 contract actions on the real precompiles
npm run contracts:test   # 39 contract tests
npm run agent:test       # the payment tool for AI agents
```

`npm run judge` should end with `Summary: 8 passed, 0 failed, 0 skipped`. It checks that the deployed vault accepts real ML-DSA-65 and SLH-DSA signatures and refuses forged ones, and that the public campaign's books balance exactly.

`npm run dry-run` includes eight actions that must fail: a forged claim, a repeated claim, a repeated bill, an overspent pass, a retired key, a campaign number that isn't next, more than a listed amount and a code from an old round.

## Contracts

<!-- contracts:start -->

| Contract | Address | Verified source |
| --- | --- | --- |
| SigilVault | [`0x6D3D077c3088200143606819Ef31456D16B0061D`](https://www.oklink.com/x-layer/address/0x6D3D077c3088200143606819Ef31456D16B0061D) | [Sourcify](https://repo.sourcify.dev/196/0x6D3D077c3088200143606819Ef31456D16B0061D) |
| SigilPassSBT | [`0xd84C4619041FDa3ec7A57699d2D9e50dAC45CB53`](https://www.oklink.com/x-layer/address/0xd84C4619041FDa3ec7A57699d2D9e50dAC45CB53) | [Sourcify](https://repo.sourcify.dev/196/0xd84C4619041FDa3ec7A57699d2D9e50dAC45CB53) |

<!-- contracts:end -->

The [README](../README.md#live-on-x-layer-mainnet) links one real transaction for every feature, including a 2-of-3 cold freeze, recovery with a paper key and a refund that leaves 0 wei behind.

## Good to know

- SigilPasses No. 1 and No. 2 came from our own proof run. Later ones came from the public campaign.
- The demo shop is ours.
- The contracts haven't had an independent audit. Our own review found five issues in version 1, [listed here](ARCHITECTURE.md#7-known-issues-in-version-1), and version 2 fixes them. The [README](../README.md#live-on-x-layer-mainnet) says which version is live.
- `contracts:test` and `dry-run` test the source in this repository, while `judge` and `simulate` test what's live.
