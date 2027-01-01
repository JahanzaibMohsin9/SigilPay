# Business model

SigilPay charges **0.50% when a voucher is spent**, and nothing to create, fund, claim or refund a campaign. The shop receives the other 99.50% in the same transaction.

The fee is set in the contract when it's deployed (`feeBps = 50`) and can't be raised afterwards. The code refuses any deployment above 5%.

## What a transaction costs

Every gas figure below was measured on X Layer Mainnet. The transactions are linked in the [README](../README.md#live-on-x-layer-mainnet). Dollar values use a gas price of 0.02 gwei and an OKB price of about $90, both from 31 December 2026.

| Action | Gas | OKB | USD |
| --- | ---: | ---: | ---: |
| First claim, with a SigilPass minted, paid by the relayer | about 467,000 | 0.0000093 | $0.0008 |
| Pay a shop | 283,984 | 0.0000057 | $0.0005 |
| Settle two bills together, per bill | 227,435 | 0.0000045 | $0.0004 |
| Refund three sponsors | 105,469 | 0.0000021 | $0.0002 |

The claim is the relayer's own balance change for one real claim: 0.00000933 OKB. At that rate, 0.01 OKB pays for about 1,070 claims.

This only works because X Layer checks post-quantum signatures natively. One ML-DSA-65 check costs about 9,000 gas there.

## Where a payment breaks even

SigilPay earns 0.5% of a payment, and pays gas only when the relayer sends it.

| Who pays the gas | Cost to SigilPay | Payment needed to cover it |
| --- | ---: | ---: |
| The customer's or shop's wallet | $0 | Any amount |
| SigilPay, for one payment | $0.0005 | $0.10 |
| SigilPay, for the claim and one payment | $0.0014 | $0.27 |

So a $5 coffee earns $0.025 and costs $0.0005 to relay. Even with the claim included, about 95% of the fee is left.

## Revenue by volume

This is arithmetic, not a forecast. It assumes an average payment of $10 and that SigilPay relays every payment.

| Settled each month | Payments | Fee revenue | Relay gas |
| ---: | ---: | ---: | ---: |
| $100,000 | 10,000 | $500 | $5 |
| $1,000,000 | 100,000 | $5,000 | $51 |
| $10,000,000 | 1,000,000 | $50,000 | $514 |

Hosting, support and compliance aren't included.

## Who it's for

**Token communities, including Pump.fun creators.** Airdropped tokens are often sold straight away. With the studio's anti-dump preset, holders get vouchers that only approved partners can redeem, so they can't be swapped on a DEX. Partners do receive the tokens and can sell them, so creators should agree terms with partners first. Unclaimed tokens go back to the sponsors.

**Brands and shops paying in USDG or USDT.** Rebates and gift vouchers can be limited to a list of shops. The shop is paid in a stablecoin at once, and the till keeps working through a lost connection.

**DAOs and employers.** Private lists pay contributors without publishing who they are. Only a 32-byte commitment goes onchain.

**People who use AI agents.** An agent can hold a spending pass instead of a card: a fixed total, a set number of uses, an end date and, if you like, a single shop. The vault enforces it, and every payment earns the same 0.5%.

## Campaign console

The [campaign studio](https://sigilpay-xlayer.vercel.app/?tab=studio) already does what a paying team needs to run a campaign:

- checks a recipient list for duplicates in the browser, so names never leave it
- pays in OKB, USDT, USDG or any standard ERC-20 on X Layer, with a live balance and approval check
- gives each person their own amount, or everyone the same
- limits spending to approved shops, which guardians can add later
- splits control between three people, who each approve from their own device, or gives one person all six keys
- shows who has claimed and how much has been spent, and can top up the pool or start a new round
- returns unclaimed money to every sponsor, exact to the last unit

We plan to keep the console free and earn from settlement. The till already exports its bills as a CSV file. Possible paid extras are team accounts, links to accounting software, and a relayer with its own gas budget for each brand. None of those exist yet.

## Rollout

1. **X Layer and Pump.fun communities.** Start with drops that need no wallet. Each claim link brings its own users, and each first claim mints a SigilPass.
2. **Partners who redeem.** Sign up the shops and services those communities already use, and pay them in USDG or USDT.
3. **Brands.** Offer rebates and gift vouchers to merchants who want stablecoin settlement at 0.5%.

The figures to watch are vouchers spent out of vouchers claimed, and how many partners get a second payment. Both can be read from the chain.

## What still has to happen

- Moving the live site to version 2, if the [README](../README.md#live-on-x-layer-mainnet) says it still runs version 1. Version 1 has [known issues](ARCHITECTURE.md#7-known-issues-in-version-1) and should only hold small amounts.
- An independent audit before the vault holds significant funds. There hasn't been one.
- Legal advice on vouchers and stablecoin payments in each market.
- Shared rate limits for the relayer. Each server counts its own today, so the relayer is kept on a small balance.
