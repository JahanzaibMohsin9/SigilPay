import { Contract, JsonRpcProvider, Wallet, ZeroHash } from "ethers";
import { SIGIL_SBT_ABI, SIGIL_VAULT_ABI } from "../src/lib/contracts.js";
import { RelayError } from "./relay-core.js";

/** Everything the relayer needs from X Layer, behind an interface that tests can replace. */
export function createChain({ rpcUrl, chainId, privateKey, vaultAddress, sbtAddress }) {
  const provider = new JsonRpcProvider(rpcUrl, chainId, { staticNetwork: true });
  const wallet = new Wallet(privateKey, provider);
  const vault = new Contract(vaultAddress, SIGIL_VAULT_ABI, provider);
  const sbt = new Contract(sbtAddress, SIGIL_SBT_ABI, provider);

  async function passById(tokenId) {
    const [{ mlDsaKeyHash }, nonce] = await Promise.all([sbt.passData(tokenId), sbt.passNonce(tokenId)]);
    if (mlDsaKeyHash === ZeroHash) throw new RelayError(409, "TokenDoesNotExist", "That SigilPass doesn't exist.");
    return { mlDsaKeyHash, nonce };
  }

  return {
    address: wallet.address,
    passById,
    async passOfKey(mlDsaKeyHash) {
      const tokenId = await sbt.tokenOfKeyHash(mlDsaKeyHash);
      if (tokenId === 0n) throw new RelayError(409, "TokenDoesNotExist", "This key doesn't have a SigilPass yet.");
      return { tokenId, nonce: await sbt.passNonce(tokenId) };
    },
    async campaignRound(campaignId) {
      try {
        return (await vault.getCampaign(campaignId)).round;
      } catch (err) {
        if (err.code === "CALL_EXCEPTION") throw new RelayError(409, "CampaignNotFound", "That campaign doesn't exist.");
        throw err;
      }
    },
    passUses: async (passId) => (await vault.spendingPasses(passId)).uses,
    voucherNonce: async (voucherId) => (await vault.vouchers(voucherId)).nonce,
    currentKey: (mlDsaKeyHash) => sbt.currentKey(mlDsaKeyHash),
    /** What a call would return if it were sent now. */
    call: (to, data) => provider.call({ from: wallet.address, to, data }),
    estimateGas: (to, data) => provider.estimateGas({ from: wallet.address, to, data }),
    async funds() {
      const [gasPrice, balance] = await Promise.all([
        provider.send("eth_gasPrice", []).then(BigInt),
        provider.getBalance(wallet.address),
      ]);
      return { gasPrice, balance };
    },
    async send(to, data, gasLimit, gasPrice) {
      // Another copy of this function may take the same nonce, so try a few times.
      for (let attempt = 0; ; attempt++) {
        try {
          const nonce = await provider.getTransactionCount(wallet.address, "pending");
          const tx = await wallet.sendTransaction({
            type: 0,
            chainId,
            to,
            data,
            gasLimit,
            gasPrice: (gasPrice * 110n) / 100n,
            nonce,
          });
          return tx.hash;
        } catch (err) {
          const taken = ["NONCE_EXPIRED", "REPLACEMENT_UNDERPRICED"].includes(err.code);
          if (!taken || attempt >= 3) throw err;
          await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
        }
      }
    },
  };
}
