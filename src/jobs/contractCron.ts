import { processContractExpiries } from '../modules/contracts/contract.service';

const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
let isRunning = false;

export const runContractExpiriesOnce = async (): Promise<void> => {
  if (isRunning) {
    console.log('[ContractCron] Already running, skipping');
    return;
  }
  isRunning = true;
  try {
    const results = await processContractExpiries();
    if (results.length > 0) {
      console.log(`[ContractCron] Processed ${results.length} contract(s):`, results);
    }
  } catch (err) {
    console.error('[ContractCron] Failed to process contract expiries:', err);
  } finally {
    isRunning = false;
  }
};

export const startContractCron = (): void => {
  runContractExpiriesOnce();
  setInterval(runContractExpiriesOnce, TWENTY_FOUR_HOURS);
  console.log('[ContractCron] Scheduled to run every 24 hours');
};
