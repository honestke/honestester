import { INSTRUMENTS } from "@/lib/market/instruments";
import { connection } from "next/server";
import { sourceFor } from "@/lib/market/service";

/** GET /api/instruments: every market with the data source it will use right now. */
export async function GET() {
  // Read OANDA settings at request time, not at build time.
  await connection();
  return Response.json({
    instruments: INSTRUMENTS.map((i) => ({ id: i.id, name: i.name, assetClass: i.assetClass, digits: i.digits, source: sourceFor(i) })),
  });
}
