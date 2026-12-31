/**
 * Renders the exact onchain ERC-5192 SigilPass SVG specification (mirroring SigilPassSBT.sol)
 * so users and judges can preview and download their soulbound badge directly.
 */
export function buildSigilPassSvg({
  tokenId = 1,
  tierLabel = "PQ CITIZEN",
  mlDsaKeyHash = "0x0000000000000000000000000000000000000000000000000000000000000000",
  address = "0x0000000000000000000000000000000000000000",
  verifiedTxCount = 1,
}) {
  const keyShort = `${mlDsaKeyHash.slice(0, 10)}...${mlDsaKeyHash.slice(-6)}`;
  const addrShort = `${address.slice(0, 8)}...${address.slice(-4)}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 260">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#B6FF3B"/>
      <stop offset="100%" stop-color="#00E5A0"/>
    </linearGradient>
  </defs>
  <rect width="420" height="260" rx="18" fill="#0A0D10" stroke="url(#g)" stroke-width="2"/>
  <text x="26" y="42" fill="#B6FF3B" font-family="monospace" font-size="18" font-weight="700">SIGILPASS // X LAYER PQ</text>
  <rect x="26" y="56" width="168" height="22" rx="6" fill="#131B20" stroke="#00E5A0" stroke-width="1"/>
  <text x="36" y="71" fill="#00E5A0" font-family="monospace" font-size="11">${tierLabel}</text>
  <text x="26" y="122" fill="#7D8C96" font-family="monospace" font-size="10">ML-DSA-65 KEY FINGERPRINT</text>
  <text x="26" y="140" fill="#F2F7F5" font-family="monospace" font-size="13">${keyShort}</text>
  <text x="26" y="176" fill="#7D8C96" font-family="monospace" font-size="10">BOUND X LAYER ADDRESS</text>
  <text x="26" y="194" fill="#F2F7F5" font-family="monospace" font-size="13">${addrShort}</text>
  <text x="26" y="232" fill="#B6FF3B" font-family="monospace" font-size="11">VERIFIED PQ TXS: ${verifiedTxCount}</text>
  <text x="282" y="232" fill="#7D8C96" font-family="monospace" font-size="11">ERC-5192 #${tokenId}</text>
</svg>`;
}

export function parseClaimUrlParams(searchString) {
  const params = new URLSearchParams(searchString || "");
  return {
    tab: params.get("tab") || "",
    campaign: params.get("campaign") || "",
    code: params.get("code") || "",
  };
}
