// The page's wallet and transaction state, as one value. Pure: no DOM and no chain calls.
import type { Connection, ExecutionMode, Role, Session, Step, Write } from "./chain-adapter.js";

export type Intent =
  | { op: "connect"; role: Role; switchFirst?: boolean }
  | { op: "write"; write: Write }
  | { op: "read" };

type Busy = "connecting" | Step | "decrypting";

export type UiState =
  | { kind: "no-wallet"; missing: boolean }
  | { kind: "wrong-network"; chainId: number }
  | { kind: "ready"; session: NonNullable<Session> }
  | { kind: Busy; session: Session; intent: Intent }
  | { kind: "failed"; session: Session; during: Busy; reason: string; retry: Intent };

export type UiEvent =
  | { type: "start"; intent: Intent }
  | { type: "step"; step: Step }
  | { type: "read" }
  | { type: "done" }
  | { type: "connected"; connection: Connection }
  | { type: "failed"; reason: string }
  | { type: "leave" };

export const INITIAL: UiState = { kind: "no-wallet", missing: false };

export function isBusy(state: UiState): state is Extract<UiState, { intent: Intent }> {
  return "intent" in state;
}

export function sessionOf(state: UiState): Session {
  return "session" in state ? state.session : null;
}

/** The stand-in lets a visitor try payments without a wallet. The live chain never does. */
export function canWrite(state: UiState, mode: ExecutionMode): boolean {
  if (isBusy(state)) return false;
  const session = sessionOf(state);
  return session ? session.role === "wallet" : mode === "stand-in";
}

const idle = (session: Session): UiState => (session ? { kind: "ready", session } : INITIAL);

function firstKind(intent: Intent): Busy {
  if (intent.op === "connect") return "connecting";
  if (intent.op === "read") return "decrypting";
  return intent.write.kind === "pay" ? "encrypting" : "signing";
}

/** An event that does not fit the current state leaves it unchanged, so a second click cannot start a second write. */
export function transition(state: UiState, event: UiEvent): UiState {
  if (!isBusy(state)) {
    if (event.type === "start") return { kind: firstKind(event.intent), session: sessionOf(state), intent: event.intent };
    if (event.type === "leave") return INITIAL;
    return state;
  }
  switch (event.type) {
    case "step":
      return state.intent.op === "write" ? { ...state, kind: event.step } : state;
    case "read":
      return { ...state, kind: "decrypting" };
    case "done":
      return idle(state.session);
    case "connected": {
      if (state.kind !== "connecting") return state;
      const c = event.connection;
      if (c.kind === "ready") return { kind: "ready", session: c.session };
      return c.kind === "no-wallet" ? { kind: "no-wallet", missing: true } : { kind: "wrong-network", chainId: c.chainId };
    }
    case "failed": {
      // Once a transaction may have left the wallet, retrying only reads, so nothing is paid twice.
      const maybeSent = state.kind === "sending" || state.kind === "confirming" || state.kind === "decrypting";
      return { kind: "failed", session: state.session, during: state.kind, reason: event.reason, retry: maybeSent ? { op: "read" } : state.intent };
    }
    default:
      return state;
  }
}

export type Notice = { title: string; detail: string; action?: "switch" | "retry" | "leave"; actionLabel?: string };

const DEMO_KEY = "The demo auditor is a public, read-only, zero-fund BSC testnet demo key.";

export function describe(state: UiState, mode: ExecutionMode): Notice {
  const live = mode === "live";
  switch (state.kind) {
    case "no-wallet":
      if (state.missing) return { title: "No wallet", detail: "No browser wallet was found. Install one and connect again, or use the demo auditor." };
      return { title: "No wallet", detail: DEMO_KEY + (live ? "" : " Nothing is deployed, so no key is in use.") };
    case "wrong-network":
      return {
        title: "Wrong network",
        detail: `Your wallet is on chain ${state.chainId}. Switch to BSC testnet (chain 97).`,
        action: "switch",
        actionLabel: "Switch to BSC testnet",
      };
    case "ready":
      if (state.session.role === "demo-auditor") {
        return {
          title: "Demo auditor",
          detail: "Read only: sees the auditor view, never amounts or raw totals. " + DEMO_KEY + (live ? "" : " In this stand-in no key is in use."),
          action: "leave",
          actionLabel: "Leave demo auditor",
        };
      }
      return {
        title: "Wallet connected",
        detail: `${state.session.account.slice(0, 6)}...${state.session.account.slice(-4)} on chain 97.` + (live ? "" : " Payments stay in the local stand-in; your wallet is never asked to sign."),
        action: "leave",
        actionLabel: "Disconnect",
      };
    case "connecting":
      return { title: "Connecting", detail: state.intent.op === "connect" && state.intent.role === "wallet" ? "Approve the request in your wallet." : "Opening the demo auditor view." };
    case "encrypting":
      return { title: "Encrypting", detail: live ? "Encrypting the amount in your browser." : "Simulated: no real encryption in the local stand-in." };
    case "signing":
      return { title: "Signing", detail: live ? "Confirm the transaction in your wallet." : "Simulated: no wallet signature in the local stand-in." };
    case "sending":
      return { title: "Sending", detail: live ? "Sending the transaction to BSC testnet." : "Simulated: nothing leaves this page." };
    case "confirming":
      return { title: "Confirming", detail: live ? "Waiting for BSC testnet to include the transaction." : "Simulated: applying the payment to the local stand-in." };
    case "decrypting":
      return { title: "Decrypting", detail: live ? "Decrypting what this view is allowed to read." : "Simulated: reading the local stand-in." };
    case "failed": {
      const checkFirst = state.during === "sending" || state.during === "confirming";
      const advice = checkFirst
        ? "It may have gone through. Check status before sending again."
        : state.during === "decrypting"
          ? "Retry reads again. It does not send anything."
          : "Nothing was sent. You can try again.";
      return {
        title: "Failed",
        detail: `Failed while ${state.during}: ${state.reason.replace(/\.$/, "")}. ${advice}`,
        action: "retry",
        actionLabel: state.retry.op === "read" ? "Check status" : "Try again",
      };
    }
  }
}
