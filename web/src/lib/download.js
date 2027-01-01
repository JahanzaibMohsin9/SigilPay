export function download(contents, type, filename) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  // Safari may not have started reading the file yet.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * A table as CSV text. Spreadsheets run any cell that starts with =, +, - or @ as a formula, and
 * these cells hold names other people typed, so those get a leading apostrophe.
 */
export function toCsv(rows) {
  const cell = (value) => {
    const text = String(value ?? "");
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return rows.map((row) => row.map(cell).join(",")).join("\r\n");
}
