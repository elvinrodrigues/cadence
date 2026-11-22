// Pure helpers for guided routines (morning / evening / Sunday).

export type MorningStep = 'sleep' | 'plan' | 'top3' | 'habits' | 'final';

export type EveningStep =
  | 'lookback'
  | 'leftovers'
  | 'untracked'
  | 'habits'
  | 'reflect'
  | 'tomorrow_top3'
  | 'final';

export function getMorningSteps(options: {
  isSleepLogged: boolean;
}): MorningStep[] {
  const steps: MorningStep[] = [];
  if (!options.isSleepLogged) {
    steps.push('sleep');
  }
  steps.push('plan', 'top3', 'habits', 'final');
  return steps;
}

export function getEveningSteps(options: {
  isSunday: boolean;
}): EveningStep[] {
  const steps: EveningStep[] = [];
  if (options.isSunday) {
    steps.push('lookback');
  }
  steps.push(
    'leftovers',
    'untracked',
    'habits',
    'reflect',
    'tomorrow_top3',
    'final'
  );
  return steps;
}

export function isSundayInKolkata(dateStr: string): boolean {
  const noon = new Date(`${dateStr}T12:00:00+05:30`);
  return noon.getDay() === 0;
}

export function shouldShowMorningCard(options: {
  viewDate: string;
  currentDate: string;
  currentHourIST: number;
  hasSleepLog: boolean;
  top3Count: number;
  isDismissed: boolean;
}): boolean {
  if (options.viewDate !== options.currentDate) return false;
  if (options.currentHourIST >= 12) return false;
  if (options.isDismissed) return false;
  return !options.hasSleepLog || options.top3Count === 0;
}

export function formatAccountedPct(
  accountedMin: number,
  awakeMin: number
): number {
  if (awakeMin <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((accountedMin / awakeMin) * 100)));
}
