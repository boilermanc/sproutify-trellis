import { localStore, runDay } from './store.ts';
import { summarize } from '../../services/autopilot/summary.ts';

const date = process.argv[2] ?? new Intl.DateTimeFormat('sv-SE').format(new Date());
try {
  const { state } = runDay(localStore(), date);
  console.log({ simulation: true, date, ...summarize(state.jobs.filter(job => job.day === date)) });
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Simulation failed.');
  process.exitCode = 1;
}
