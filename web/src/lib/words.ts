// Database codes as people read them: "price_above_po" -> "Price above PO".
export const words = (code: string) => {
  const s = code.replaceAll('_', ' ').replace(/\b(po|dc|grn|iban)\b/g, (w) => w.toUpperCase());
  return s.charAt(0).toUpperCase() + s.slice(1);
};
