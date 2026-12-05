import { makeCtx } from '../../lib/ctx.mjs';
import { runReminders } from '../../lib/core.mjs';

// Every 15 minutes: re-send reminders for unrated purchases and the morning summary.
export default async () => { await runReminders(await makeCtx()); };

export const config = { schedule: '*/15 * * * *' };
