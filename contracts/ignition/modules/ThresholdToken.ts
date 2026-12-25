import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

// The public demo auditor of web/src/live/auditor.ts. A test checks that both are the same account.
export const DEMO_AUDITOR = '0x95a10a0053B48Bfd97255413a43Aa37998E21177';
export const DAILY_LIMIT = 10_000_000_000n; // 10,000 with 6 decimals

export default buildModule('Cordon', (m) => {
  const auditor = m.getParameter('auditor', DEMO_AUDITOR);
  const dailyLimit = m.getParameter('dailyLimit', DAILY_LIMIT);
  return { token: m.contract('ThresholdToken', [auditor, dailyLimit]) };
});
