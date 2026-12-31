import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";

// SLH-DSA signing takes seconds in JavaScript. Running it here keeps the page responsive.
self.onmessage = ({ data: { id, op, msg, secretKey, seed } }) => {
  try {
    const result = op === "keygen" ? slh_dsa_sha2_128s.keygen(seed) : slh_dsa_sha2_128s.sign(msg, secretKey);
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: err.message });
  }
};
