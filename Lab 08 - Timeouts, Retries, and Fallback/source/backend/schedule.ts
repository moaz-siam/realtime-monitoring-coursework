import {createHash} from 'node:crypto';
import {fixture, type Fault} from '../contracts/snapshot.js';

function seedFraction(key: string): number {
  return createHash('sha256').update(key).digest().readUInt32BE(0) / 2 ** 32;
}

export function makeSchedule() {
  const positions = Array.from({length: fixture.logicalCount}, (_, i) => i + 1);
  for (let i = positions.length - 1; i > 0; i--) {
    const j = Math.floor(seedFraction(`${fixture.seed}:shuffle:${i}`) * (i + 1));
    [positions[i], positions[j]] = [positions[j], positions[i]];
  }
  return {
    ...fixture,
    initialPermutation: positions,
    retryProbability: 0.30,
    slots: Array.from({length: fixture.logicalCount}, (_, i) => {
      const position = i + 1;
      const rank = positions.indexOf(position);
      const initial: Fault = rank < 3 ? 'http-503' : rank < 6 ? 'delay-1500' : 'none';
      const retries = fixture.backoffMs.map((_, index): Fault => {
        const draw = seedFraction(`${fixture.seed}:retry:${position}:${index + 1}`);
        return draw < 0.15 ? 'http-503' : draw < 0.30 ? 'delay-1500' : 'none';
      });
      return {position, logicalId: `request-${String(position).padStart(2, '0')}`,
        attempts: [initial, ...retries].map((action, attemptIndex) => ({action, attemptIndex}))};
    }),
  };
}

export const schedule = makeSchedule();
