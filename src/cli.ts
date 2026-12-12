import { describeError } from './http.ts';
import { exitCode, formatReport } from './report.ts';
import { scan } from './scan.ts';

const USAGE = 'Usage : npm run scan -- https://ton-app.com';

function parseTarget(argument: string | undefined): string | undefined {
  if (!argument || !URL.canParse(argument)) return undefined;
  const url = new URL(argument);
  return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
}

async function main(): Promise<number> {
  const target = parseTarget(process.argv[2]);
  if (!target) {
    console.error(USAGE);
    return 1;
  }
  console.error(
    "Rappel : ne scanne que des apps qui t'appartiennent ou que tu as l'autorisation de tester.\n",
  );
  try {
    const result = await scan(target);
    console.log(formatReport(result));
    return exitCode(result);
  } catch (error) {
    console.error(`Scan impossible : ${describeError(error)}`);
    return 1;
  }
}

process.exitCode = await main();
