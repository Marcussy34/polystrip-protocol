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
  sentences: string[];
}

export interface WorldPoint {
  source: string;
  pair: string;
  candle: string;
  closeTimeEt: string;
  close: string;
  high?: string;
}

export interface WitnessPayload {
  schema: "polystrip.witness.v1";
  edgeId: Hex;
  trapClass: TrapClass;
  world: WorldPoint[];
  resolves: { a: string; b: string };
  quotes: { a: string; b: string };
  explanation?: string;
}

export interface AuditResult {
  validImplication: boolean;
  trapClass?: TrapClass;
  reason: string;
  parsedA?: ParsedRule;
  parsedB?: ParsedRule;
  witness?: WitnessPayload;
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
  const sentences = text.split(/(?<=[.?!])\s+/).filter(Boolean);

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

  const rawQuote = sentences[0] ?? text.slice(0, 180);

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
    rawQuote,
    sentences,
  };
}

/**
 * Picks the exact verbatim sentence from ancillaryData containing the differing clause for a trap.
 */
function pickQuote(rule: ParsedRule | undefined, fallback: string, pattern: RegExp): string {
  if (rule) {
    const found = rule.sentences.find((s) => pattern.test(s));
    if (found) return found;
    return rule.rawQuote;
  }
  return fallback;
}

/**
 * Evaluates a single ParsedRule against a Witness world to verify consistency.
 */
export function evaluateRuleOnWorld(rule: ParsedRule, world: WorldPoint[]): "YES" | "NO" {
  const pt =
    world.find(
      (w) =>
        w.source === rule.source &&
        w.pair === rule.pair &&
        w.candle === rule.candle &&
        w.closeTimeEt === rule.closeTimeEt
    ) ?? world[0];

  const val = rule.observationType === "touch" && pt.high !== undefined ? Number(pt.high) : Number(pt.close);
  if (rule.comparator === ">=") return val >= rule.strike ? "YES" : "NO";
  return val > rule.strike ? "YES" : "NO";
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
  const a = parseAncillaryRule(ancillaryA);
  const b = parseAncillaryRule(ancillaryB);

  if (options?.clarificationChanged) {
    return buildTrap(
      edgeId,
      "CLARIFICATION_DRIFT",
      "Bulletin-board clarification modified one leg after proposal.",
      a?.rawQuote ?? ancillaryA,
      b?.rawQuote ?? ancillaryB,
      a ?? undefined,
      b ?? undefined
    );
  }
  if (options?.adapterA && options?.adapterB && options.adapterA.toLowerCase() !== options.adapterB.toLowerCase()) {
    return buildTrap(
      edgeId,
      "CANCEL_ASYMMETRY",
      "Legs use different UmaCtfAdapter contracts.",
      a?.rawQuote ?? ancillaryA,
      b?.rawQuote ?? ancillaryB,
      a ?? undefined,
      b ?? undefined
    );
  }

  if (!a || !b) {
    return { validImplication: false, reason: "Unparseable rule template; escalate to LLM verifier." };
  }

  if (a.asset !== b.asset) {
    return buildTrap(
      edgeId,
      "ASSET_MISMATCH",
      `Asset mismatch: ${a.asset} vs ${b.asset}`,
      pickQuote(a, ancillaryA, /\b(ETH|BTC|SOL|XRP|Ethereum|Bitcoin|Solana)\b/i),
      pickQuote(b, ancillaryB, /\b(ETH|BTC|SOL|XRP|Ethereum|Bitcoin|Solana)\b/i),
      a,
      b
    );
  }
  if (a.source !== b.source || a.pair !== b.pair) {
    return buildTrap(
      edgeId,
      "SOURCE_MISMATCH",
      `Source/pair mismatch: ${a.source} ${a.pair} vs ${b.source} ${b.pair}`,
      pickQuote(a, ancillaryA, /\b(Binance|Coinbase|Kraken|Bybit|OKX|USDT|USD)\b/i),
      pickQuote(b, ancillaryB, /\b(Binance|Coinbase|Kraken|Bybit|OKX|USDT|USD)\b/i),
      a,
      b
    );
  }
  if (a.observationType !== b.observationType) {
    return buildTrap(
      edgeId,
      "TOUCH_VS_CLOSE",
      `Observation mismatch: ${a.observationType} vs ${b.observationType}`,
      pickQuote(a, ancillaryA, /\b(hits?|touches?|reaches?|closing|close)\b/i),
      pickQuote(b, ancillaryB, /\b(hits?|touches?|reaches?|closing|close)\b/i),
      a,
      b
    );
  }
  if (a.closeDate !== b.closeDate) {
    return buildTrap(
      edgeId,
      "DATE_MISMATCH",
      `Close date mismatch: ${a.closeDate} vs ${b.closeDate}`,
      pickQuote(a, ancillaryA, /\b(January|February|March|April|May|June|July|August|September|October|November|December|202\d-\d{2}-\d{2})\b/i),
      pickQuote(b, ancillaryB, /\b(January|February|March|April|May|June|July|August|September|October|November|December|202\d-\d{2}-\d{2})\b/i),
      a,
      b
    );
  }
  if (a.candle !== b.candle || a.closeTimeEt !== b.closeTimeEt) {
    return buildTrap(
      edgeId,
      "TIME_OR_CANDLE_MISMATCH",
      `Candle/time mismatch: ${a.candle}@${a.closeTimeEt} vs ${b.candle}@${b.closeTimeEt}`,
      pickQuote(a, ancillaryA, /\b(minute|hour|candle|\d{1,2}:\d{2})\b/i),
      pickQuote(b, ancillaryB, /\b(minute|hour|candle|\d{1,2}:\d{2})\b/i),
      a,
      b
    );
  }
  if (a.fiftyFifty !== b.fiftyFifty) {
    return buildTrap(
      edgeId,
      "CANCEL_ASYMMETRY",
      `50/50 clause mismatch: ${a.fiftyFifty} vs ${b.fiftyFifty}`,
      pickQuote(a, ancillaryA, /\b(p3|50\/50|split|clause)\b/i),
      pickQuote(b, ancillaryB, /\b(p3|50\/50|split|clause)\b/i),
      a,
      b
    );
  }
  if (a.strike < b.strike) {
    return buildTrap(
      edgeId,
      "DIRECTION",
      `Inverted implication: strike A (${a.strike}) < strike B (${b.strike})`,
      pickQuote(a, ancillaryA, /\$?[\d,]+/),
      pickQuote(b, ancillaryB, /\$?[\d,]+/),
      a,
      b
    );
  }
  if (a.strike === b.strike && a.comparator === ">=" && b.comparator === ">") {
    return buildTrap(
      edgeId,
      "COMPARATOR_MISMATCH",
      `Boundary trap: >= ${a.strike} does not imply > ${b.strike}`,
      pickQuote(a, ancillaryA, /\b(at\s+or\s+above|above|>=)\b/i),
      pickQuote(b, ancillaryB, /\b(at\s+or\s+above|above|>=)\b/i),
      a,
      b
    );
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
  const sameCandle =
    a !== undefined &&
    b !== undefined &&
    a.source === b.source &&
    a.pair === b.pair &&
    a.candle === b.candle &&
    a.closeTimeEt === b.closeTimeEt;

  let world: WorldPoint[];
  let resolves = { a: "YES", b: "NO" };

  if (trapClass === "DIRECTION" && a && b && sameCandle) {
    // Single candle strictly between strikeA and strikeB -> A=YES, B=NO
    const mid = ((a.strike + b.strike) / 2).toFixed(2);
    world = [{ source: a.source, pair: a.pair, candle: a.candle, closeTimeEt: a.closeTimeEt, close: mid }];
  } else if (trapClass === "COMPARATOR_MISMATCH" && a && b && sameCandle) {
    // Single candle at exact strike -> A (>=) is YES, B (>) is NO
    world = [
      { source: a.source, pair: a.pair, candle: a.candle, closeTimeEt: a.closeTimeEt, close: a.strike.toFixed(2) },
    ];
  } else if (trapClass === "TOUCH_VS_CLOSE" && a && b && sameCandle) {
    // Single candle: intraday high touches strikeA+50 (A=YES), closes below strikeB (B=NO)
    world = [
      {
        source: a.source,
        pair: a.pair,
        candle: a.candle,
        closeTimeEt: a.closeTimeEt,
        high: (a.strike + 50).toFixed(2),
        close: Math.max(1, b.strike - 50).toFixed(2),
      },
    ];
  } else if (trapClass === "CANCEL_ASYMMETRY") {
    resolves = { a: "YES", b: "50/50" };
    world = [
      {
        source: a?.source ?? "binance",
        pair: a?.pair ?? "ETH/USDT",
        candle: a?.candle ?? "1m",
        closeTimeEt: a?.closeTimeEt ?? "2026-12-04T12:00",
        close: String((a?.strike ?? 1800) + 50),
      },
    ];
  } else {
    // Distinct candles (DATE_MISMATCH, TIME_OR_CANDLE_MISMATCH, SOURCE_MISMATCH, ASSET_MISMATCH, CLARIFICATION_DRIFT)
    world = [
      {
        source: a?.source ?? "binance",
        pair: a?.pair ?? "ETH/USDT",
        candle: a?.candle ?? "1m",
        closeTimeEt: a?.closeTimeEt ?? "2026-12-05T12:00",
        close: ((a?.strike ?? 1800) + 50).toFixed(2),
      },
      {
        source: b?.source ?? "binance",
        pair: b?.pair ?? "ETH/USDT",
        candle: b?.candle ?? "1m",
        closeTimeEt: b?.closeTimeEt ?? "2026-12-04T12:00",
        close: Math.max(1, (b?.strike ?? 1600) - 50).toFixed(2),
      },
    ];
  }

  const witness: WitnessPayload = {
    schema: "polystrip.witness.v1",
    edgeId,
    trapClass,
    world,
    resolves,
    quotes: { a: quoteA, b: quoteB },
  };
  const witnessHash = keccak256(toBytes(JSON.stringify(witness)));
  return { validImplication: false, trapClass, reason, parsedA: a, parsedB: b, witness, witnessHash };
}
