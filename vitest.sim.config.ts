import { defineConfig } from 'vitest/config';

// Balance simulations: `npx vitest run --config vitest.sim.config.ts`
export default defineConfig({ test: { include: ['tools/**/*.sim.ts'], testTimeout: 600000 } });
