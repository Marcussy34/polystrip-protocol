import { keccak256, toBytes, type Hex } from "viem";

export type TrapClass =
  | "DIRECTION"
  | "DATE_MISMATCH"
  | "TIME_OR_CANDLE_MISMATCH"
  | "SOURCE_MISMATCH"
  | "COMPARATOR_MISMATCH"
  | "TOUCH_VS_CLOSE"
  | "CANCEL_ASYMMETRY"
  | "ASSET_MISMATCH"
  | "CLARIFICATION_DRIFT";

export interface ParsedRule {
  asset: string;
  source: string;
  pair: string;
  candle: string;
  closeTimeEt: string;
  closeDate: string;
  observationType: "close" | "touch";
  comparator: ">" | ">=";
  strike: number;
  fiftyFifty: string;
  rawQuote: string;
}

export interface AuditResult {
  validImplication: boolean;
  trapClass?: TrapClass;
  reason: string;
  parsedA?: ParsedRule;
  parsedB?: ParsedRule;
  witness?: {
    schema: "polystrip.witness.v1";
    edgeId: Hex;
    trapClass: TrapClass;
    world: Array<Record<string, string>>;
    resolves: { a: string; b: string };
    quotes: { a: string; b: string };
  };
  witnessHash?: Hex;
}

const MONTH_MAP: Record<string, string> = {
  january: "01",
  february: "02",
  march: "03",
  april: "04",
  may: "05",
  june: "06",
  july: "07",
  august: "08",
  september: "09",
  october: "10",
  november: "11",
  december: "12",
};

/**
 * Deterministic template parser for Polymarket V1 crypto ladder ancillaryData (PRD Section 4.5).
 */
export function parseAncillaryRule(ancillaryData: string): ParsedRule | null {
  const text = ancillaryData.trim();

  // Asset & pair
  const pairMatch = text.match(/\b(ETH|BTC|SOL|XRP)\s*\/\s*(USDT|USD)\b/i);
  const titleAssetMatch = text.match(/\b(Ethereum|Bitcoin|Solana|XRP)\b/i);
  const asset = pairMatch
    ? pairMatch[1].toUpperCase()
    : titleAssetMatch
      ? titleAssetMatch[1].toLowerCase().startsWith("eth")
        ? "ETH"
        : titleAssetMatch[1].toLowerCase().startsWith("bit")
          ? "BTC"
          : titleAssetMatch[1].toLowerCase().startsWith("sol")
            ? "SOL"
            : "XRP"
      : "";
  const pair = pairMatch ? `${pairMatch[1].toUpperCase()}/${pairMatch[2].toUpperCase()}` : `${asset}/USDT`;

  // Source exchange
  const sourceMatch = text.match(/\b(Binance|Coinbase|Kraken|Bybit|OKX)\b/i);
  const source = sourceMatch ? sourceMatch[1].toLowerCase() : "binance";

  // Candle length
  const candleMatch = text.match(/\b(1\s*minute|1m|1\s*hour|1h|15\s*minute|15m|1\s*day|1d)\b/i);
  const candleRaw = candleMatch ? candleMatch[1].toLowerCase().replace(/\s+/g, "") : "1m";
  const candle =
    candleRaw === "1minute" ? "1m" : candleRaw === "1hour" ? "1h" : candleRaw === "1day" ? "1d" : candleRaw;

  // Observation type: touch vs close
  const isTouch = /\b(touches?|hits?|reaches?\s+at\s+any\s+time|any\s+point\s+before)\b/i.test(text);
  const observationType: "close" | "touch" = isTouch ? "touch" : "close";

  // Comparator
  const isGte = /\b(at\s+or\s+above|greater\s+than\s+or\s+equal|>=)\b/i.test(text);
  const comparator: ">" | ">=" = isGte ? ">=" : ">";

  // Strike price
  const strikeMatch = text.match(/(?:above|hits?|touches?|reaches?|exceeds?)\s+\$?([\d,]+(?:\.\d+)?)/i);
  if (!strikeMatch || !asset) return null;
  const strike = Number(strikeMatch[1].replace(/,/g, ""));

  // Date (e.g. "December 4" or "2026-12-04")
  let closeDate = "";
  const isoDate = text.match(/\b(202\d-\d{2}-\d{2})\b/);
  if (isoDate) {
    closeDate = isoDate[1];
  } else {
    const md = text.match(
      /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})\b/i
    );
    if (md) {
      const mm = MONTH_MAP[md[1].toLowerCase()];
      const dd = md[2].padStart(2, "0");
      closeDate = `2026-${mm}-${dd}`;
    }
  }
  if (!closeDate) return null;

  // Close time ET
  const timeMatch = text.match(/\b(\d{1,2}:\d{2})\s*(?:in\s+the\s+ET|ET|AM\s+ET|PM\s+ET)/i);
  const closeTimeEt = timeMatch ? `${closeDate}T${timeMatch[1].padStart(5, "0")}` : `${closeDate}T12:00`;

  // 50/50 clause
  const fiftyMatch = text.match(/p3:\s*0\.5/i);
  const fiftyFifty = fiftyMatch ? "p3:0.5" : "none";

  // Extract a clean verbatim sentence quote for witness JSON
  const sentence = text.split(/(?<=[.?!])\s+/)[0] ?? text.slice(0, 180);

  return {
    asset,
    source,
    pair,
    candle,
    closeTimeEt,
    closeDate,
    observationType,
    comparator,
    strike,
    fiftyFifty,
    rawQuote: sentence,
  };
}

/**
 * Deterministic 9-class trap auditor for A => B implication pairs (PRD Section 4.5).
 */
export function auditImplicationPair(
  edgeId: Hex,
  ancillaryA: string,
  ancillaryB: string,
  options?: { adapterA?: string; adapterB?: string; clarificationChanged?: boolean }
): AuditResult {
  if (options?.clarificationChanged) {
    return buildTrap(edgeId, "CLARIFICATION_DRIFT", "Bulletin-board clarification modified one leg after proposal.", ancillaryA, ancillaryB);
  }
  if (options?.adapterA && options?.adapterB && options.adapterA.toLowerCase() !== options.adapterB.toLowerCase()) {
    return buildTrap(edgeId, "CANCEL_ASYMMETRY", "Legs use different UmaCtfAdapter contracts.", ancillaryA, ancillaryB);
  }

  const a = parseAncillaryRule(ancillaryA);
  const b = parseAncillaryRule(ancillaryB);
  if (!a || !b) {
    return { validImplication: false, reason: "Unparseable rule template; escalate to LLM verifier." };
  }

  if (a.asset !== b.asset) {
    return buildTrap(edgeId, "ASSET_MISMATCH", `Asset mismatch: ${a.asset} vs ${b.asset}`, a.rawQuote, b.rawQuote, a, b);
  }
  if (a.source !== b.source || a.pair !== b.pair) {
    return buildTrap(edgeId, "SOURCE_MISMATCH", `Source/pair mismatch: ${a.source} ${a.pair} vs ${b.source} ${b.pair}`, a.rawQuote, b.rawQuote, a, b);
  }
  if (a.observationType !== b.observationType) {
    return buildTrap(edgeId, "TOUCH_VS_CLOSE", `Observation mismatch: ${a.observationType} vs ${b.observationType}`, a.rawQuote, b.rawQuote, a, b);
  }
  if (a.closeDate !== b.closeDate) {
    return buildTrap(edgeId, "DATE_MISMATCH", `Close date mismatch: ${a.closeDate} vs ${b.closeDate}`, a.rawQuote, b.rawQuote, a, b);
  }
  if (a.candle !== b.candle || a.closeTimeEt !== b.closeTimeEt) {
    return buildTrap(edgeId, "TIME_OR_CANDLE_MISMATCH", `Candle/time mismatch: ${a.candle}@${a.closeTimeEt} vs ${b.candle}@${b.closeTimeEt}`, a.rawQuote, b.rawQuote, a, b);
  }
  if (a.fiftyFifty !== b.fiftyFifty) {
    return buildTrap(edgeId, "CANCEL_ASYMMETRY", `50/50 clause mismatch: ${a.fiftyFifty} vs ${b.fiftyFifty}`, a.rawQuote, b.rawQuote, a, b);
  }
  if (a.strike < b.strike) {
    return buildTrap(edgeId, "DIRECTION", `Inverted implication: strike A (${a.strike}) < strike B (${b.strike})`, a.rawQuote, b.rawQuote, a, b);
  }
  if (a.strike === b.strike && a.comparator === ">=" && b.comparator === ">") {
    return buildTrap(edgeId, "COMPARATOR_MISMATCH", `Boundary trap: >= ${a.strike} does not imply > ${b.strike}`, a.rawQuote, b.rawQuote, a, b);
  }

  return {
    validImplication: true,
    reason: `Valid implication: ${a.asset} ${a.comparator} $${a.strike} => ${b.asset} ${b.comparator} $${b.strike} (${a.source} ${a.pair} ${a.candle} @ ${a.closeTimeEt}).`,
    parsedA: a,
    parsedB: b,
  };
}

function buildTrap(
  edgeId: Hex,
  trapClass: TrapClass,
  reason: string,
  quoteA: string,
  quoteB: string,
  a?: ParsedRule,
  b?: ParsedRule
): AuditResult {
  const witness = {
    schema: "polystrip.witness.v1" as const,
    edgeId,
    trapClass,
    world: [
      {
        source: a?.source ?? "binance",
        pair: a?.pair ?? "ETH/USDT",
        candle: a?.candle ?? "1m",
        closeTimeEt: a?.closeTimeEt ?? "2026-12-05T12:00",
        close: String((a?.strike ?? 1800) + 50),
      },
      {
        source: b?.source ?? "binance",
        pair: b?.pair ?? "ETH/USDT",
        candle: b?.candle ?? "1m",
        closeTimeEt: b?.closeTimeEt ?? "2026-12-04T12:00",
        close: String(Math.max(1, (b?.strike ?? 1600) - 50)),
      },
    ],
    resolves: { a: "YES", b: "NO" },
    quotes: { a: quoteA, b: quoteB },
  };
  const witnessHash = keccak256(toBytes(JSON.stringify(witness)));
  return { validImplication: false, trapClass, reason, parsedA: a, parsedB: b, witness, witnessHash };
}
