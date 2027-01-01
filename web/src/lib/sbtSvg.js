import { sigilRings, turnOf } from "./sigil.js";

const SANS = "Archivo,'Helvetica Neue',Helvetica,Arial,sans-serif";
const MONO = "'IBM Plex Mono',Consolas,Menlo,monospace";

/** The key's rosette: each ring is one curve, then the same curve reused at even turns. */
function rosette(hash) {
  return sigilRings(hash)
    .map(({ d, copies }, i) => {
      const id = "abc"[i];
      let out = `<path id="${id}" d="${d}"/>`;
      for (let j = 1; j < copies; j++) out += `<use href="#${id}" transform="rotate(${turnOf(j, copies)})"/>`;
      return out;
    })
    .join("");
}

/**
 * Draws the same SigilPass card as `_cardSvg` in SigilPassSBT.sol, character for character,
 * so the preview is exactly what the contract returns. The tests on both sides compare the
 * finished card against one shared hash.
 */
export function buildSigilPassSvg({
  tokenId = 1,
  tierLabel = "Citizen",
  mlDsaKeyHash = "0x0000000000000000000000000000000000000000000000000000000000000000",
  address = "0x0000000000000000000000000000000000000000",
  verifiedTxCount = 1,
}) {
  const key = mlDsaKeyHash.toLowerCase();
  const owner = address.toLowerCase();
  const keyShort = `${key.slice(0, 10)}...${key.slice(-6)}`;
  const addrShort = `${owner.slice(0, 8)}...${owner.slice(-4)}`;
  const guardian = tierLabel === "Guardian";
  const ink = guardian ? "#3a3fb5" : "#0b6b4a";
  const field = guardian ? "#d9dbf3" : "#cbe5d4";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 260" font-family="${SANS}" fill="#11211a">`,
    `<clipPath id="k"><rect width="420" height="260" rx="14"/></clipPath><g clip-path="url(#k)">`,
    `<path fill="#fff" d="M0 0h420v260H0z"/><path fill="${field}" d="M318 0h102v260H318z"/>`,
    `<path fill="${ink}" d="M0 224h420v36H0z"/></g>`,
    `<rect x=".5" y=".5" width="419" height="259" rx="13.5" fill="none" stroke="#11211a" stroke-opacity=".16"/>`,
    `<g transform="translate(24 22) scale(.5)"><path fill="#0b6b4a" d="M19.2 1H44.8L63 19.2V34.8L35 6.8 18.8 23 36.8 41 29 48.8 1 20.8V19.2Z"/>`,
    `<path fill="#3a3fb5" d="M44.8 63H19.2L1 44.8V29.2L29 57.2 45.2 41 27.2 23 35 15.2 63 43.2V44.8Z"/></g>`,
    `<text x="65" y="44" font-size="18" font-weight="700">SigilPass</text>`,
    `<text x="24" y="104" font-size="22" font-weight="700" fill="${ink}">${tierLabel}</text>`,
    `<g font-size="10.5" fill="#4a5f55"><text x="24" y="140">ML-DSA-65 key</text><text x="24" y="182">X Layer address</text></g>`,
    `<g font-size="13" font-family="${MONO}"><text x="24" y="156">${keyShort}</text><text x="24" y="198">${addrShort}</text></g>`,
    `<g font-size="11" fill="#fff"><text x="24" y="246">Verified transactions: ${verifiedTxCount}</text>`,
    `<text x="396" y="246" text-anchor="end">Soulbound No. ${tokenId}</text></g>`,
    `<g transform="translate(318 112) scale(.092)" fill="none" stroke="${ink}" stroke-width="7">${rosette(key)}</g>`,
    `</svg>`,
  ].join("");
}

/** Private links carry their Merkle proof as 32-byte hashes joined together. */
export function encodeProof(proof) {
  return proof.map((hash) => hash.slice(2)).join("");
}

function parseProof(text) {
  if (!text || !/^([0-9a-f]{64}){1,32}$/i.test(text)) return [];
  return text.match(/.{64}/g).map((hash) => `0x${hash}`);
}

export function parseClaimUrlParams(searchString, hash = "") {
  const params = new URLSearchParams(`${(searchString || "").slice(1)}&${hash.slice(1)}`);
  return {
    tab: params.get("tab") || "",
    campaign: params.get("campaign") || "",
    code: params.get("code") || "",
    proof: parseProof(params.get("proof")),
    // Only on lists that give each person their own amount, in the token's smallest unit.
    amount: /^[1-9]\d{0,77}$/.test(params.get("amount") || "") ? params.get("amount") : "",
  };
}
