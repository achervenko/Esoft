export function warehouseQuantityPercent(placed: string, total: string) {
  const millis = (value: string) => {
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
  };
  const denominator = millis(total);
  if (!denominator) return 0;
  const tenths = (millis(placed) * 1000n) / denominator;
  return Number(tenths > 1000n ? 1000n : tenths) / 10;
}
