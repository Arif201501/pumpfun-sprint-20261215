// Entrypoint for the make.fun pump.fun replay grader: `node main.ts`.
// Strategy logic lives in strategy.ts; vendor/makefun-bot.ts is the kit SDK
// (sdk/ts/makefun-bot.ts) vendored byte for byte.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
