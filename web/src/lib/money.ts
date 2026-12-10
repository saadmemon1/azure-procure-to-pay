// Every price/amount on screen: "PKR 6,372.00". Quantities stay plain numbers.
const fmt = new Intl.NumberFormat('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const pkr = (n: number | null | undefined) => (n == null || Number.isNaN(n) ? '—' : `PKR ${fmt.format(n)}`);
