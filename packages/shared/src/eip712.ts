import {
  type Address,
  type Hex,
  type PrivateKeyAccount,
  parseSignature,
} from "viem";

export interface ClobQuoteInput {
  edgeId: Hex;
  askYesB: bigint;
  askNoA: bigint;
  observedAt: bigint;
}

export async function signClobQuote(
  account: PrivateKeyAccount,
  registry: Address,
  chainId: number,
  quote: ClobQuoteInput
): Promise<Hex> {
  return account.signTypedData({
    domain: {
      name: "PolyStripRegistry",
      version: "1",
      chainId,
      verifyingContract: registry,
    },
    types: {
      ClobQuote: [
        { name: "edgeId", type: "bytes32" },
        { name: "askYesB", type: "uint256" },
        { name: "askNoA", type: "uint256" },
        { name: "observedAt", type: "uint64" },
      ],
    },
    primaryType: "ClobQuote",
    message: quote,
  });
}

export async function signFastChallengeRuling(
  account: PrivateKeyAccount,
  arbitrator: Address,
  chainId: number,
  arbitrationId: Hex,
  challengerWon: boolean,
  witnessHash: Hex
): Promise<Hex> {
  return account.signTypedData({
    domain: {
      name: "PolyStripFastArbitrator",
      version: "1",
      chainId,
      verifyingContract: arbitrator,
    },
    types: {
      FastChallengeRuling: [
        { name: "arbitrationId", type: "bytes32" },
        { name: "challengerWon", type: "bool" },
        { name: "witnessHash", type: "bytes32" },
      ],
    },
    primaryType: "FastChallengeRuling",
    message: { arbitrationId, challengerWon, witnessHash },
  });
}

export interface UnwindIntentInput {
  trader: Address;
  edgeId: Hex;
  spreadAmount: bigint;
  minUsdcOut: bigint;
  deadline: bigint;
  nonce: bigint;
}

export async function signUnwindIntent(
  account: PrivateKeyAccount,
  router: Address,
  chainId: number,
  intent: UnwindIntentInput
): Promise<Hex> {
  return account.signTypedData({
    domain: {
      name: "PolyStripUnwindRouter",
      version: "1",
      chainId,
      verifyingContract: router,
    },
    types: {
      UnwindIntent: [
        { name: "trader", type: "address" },
        { name: "edgeId", type: "bytes32" },
        { name: "spreadAmount", type: "uint256" },
        { name: "minUsdcOut", type: "uint256" },
        { name: "deadline", type: "uint256" },
        { name: "nonce", type: "uint256" },
      ],
    },
    primaryType: "UnwindIntent",
    message: intent,
  });
}

export async function signSpreadPermit(
  account: PrivateKeyAccount,
  spreadToken: Address,
  tokenName: string,
  chainId: number,
  spender: Address,
  value: bigint,
  nonce: bigint,
  deadline: bigint
): Promise<{ deadline: bigint; v: number; r: Hex; s: Hex }> {
  const sigHex = await account.signTypedData({
    domain: {
      name: tokenName,
      version: "1",
      chainId,
      verifyingContract: spreadToken,
    },
    types: {
      Permit: [
        { name: "owner", type: "address" },
        { name: "spender", type: "address" },
        { name: "value", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "Permit",
    message: {
      owner: account.address,
      spender,
      value,
      nonce,
      deadline,
    },
  });
  const parsed = parseSignature(sigHex);
  return {
    deadline,
    v: Number(parsed.v ?? (parsed.yParity === 0 ? 27 : 28)),
    r: parsed.r,
    s: parsed.s,
  };
}
