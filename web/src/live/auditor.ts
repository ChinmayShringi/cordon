// The demo auditor. Its key is public on purpose: anyone can derive it from the sentence below, so nobody can
// mistake it for a secret. It can read auditor views, it cannot move anything, and it must never hold funds.
// A real deployment gives the constructor the address of an auditor who keeps their key to themselves.
import { keccak256, toBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const DEMO_AUDITOR_PHRASE = "Cordon public demo auditor. BSC testnet only. No funds. Read only.";

export const demoAuditor = privateKeyToAccount(keccak256(toBytes(DEMO_AUDITOR_PHRASE)));
