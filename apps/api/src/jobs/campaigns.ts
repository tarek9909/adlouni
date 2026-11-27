import { logger } from '../lib/logger.ts';
import { runCampaign, unfinishedCampaigns } from '../services/campaigns.ts';
import { runLocked } from './index.ts';

/**
 * Starts (or carries on) a campaign in the background. The job lock makes sure only one
 * worker runs a given campaign, even with several API instances; the lease covers a crash.
 */
export function startCampaign(id: number): Promise<boolean> {
  return runLocked(`campaign-${id}`, 30, () => runCampaign(id)).catch((e) => {
    logger.error({ err: e, campaign: id }, 'campaign could not start');
    return false;
  });
}

/** Scheduled every minute: resumes campaigns a restart left unfinished. */
export async function resumeUnfinishedCampaigns(): Promise<number> {
  const ids = await unfinishedCampaigns();
  for (const id of ids) void startCampaign(id);
  return ids.length;
}
