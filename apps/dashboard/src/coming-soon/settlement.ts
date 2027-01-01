/**
 * What each side gets, rounded as the contract rounds it (`settle` in shipment-escrow.aes).
 * `pct` is the forwarder's share. The shipper raised it, so gets the deposit back with half or more.
 * Leaves out the held bond, which is zero while `bond_bps` is 0 (ADR 0018).
 */
export function settle(held: bigint, deposit: bigint, pct: number, votes: number) {
  const eachVote = votes === 0 ? 0n : deposit / BigInt(votes);
  const fee = eachVote * BigInt(votes);
  const pool = held - fee;
  const toForwarder = (pool * BigInt(pct)) / 100n;
  const returned = 100 - pct >= 50;
  return {
    pool, eachVote, fee, returned,
    forwarder: toForwarder + (returned ? 0n : deposit),
    shipper: pool - toForwarder + (returned ? deposit : 0n),
  };
}
