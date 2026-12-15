import { Command, CommanderError } from 'commander'
import { register as auth } from './commands/auth.js'
import { register as call } from './commands/call.js'
import { register as env } from './commands/env.js'
import { register as workflows } from './commands/workflows.js'
import { CliError } from './errors.js'
import { dim, info, red } from './output.js'
import { VERSION } from './version.js'

const program = new Command()
  .name('fabrik')
  .description('The Fabrik command line. Docs: https://docs.fbrk.cloud')
  .version(VERSION, '-v, --version')
  .option('--url <url>', 'Fabrik app URL (default $FABRIK_URL, then https://app.fbrk.cloud)')
  .showHelpAfterError('(run fabrik --help for usage)')
  .exitOverride()

auth(program)
env(program)
workflows(program)
call(program)

program.addHelpText(
  'after',
  `
Environment:
  FABRIK_URL     the Fabrik app to use, e.g. http://localhost:3000
  FABRIK_TOKEN   an access token to use instead of the saved login
  NO_COLOR       turn off colour`,
)

try {
  await program.parseAsync()
} catch (e) {
  if (e instanceof CommanderError) process.exit(e.exitCode)
  if (e instanceof CliError) {
    info(`${red('Error:')} ${e.message}`)
    if (e.hint) info(dim(e.hint))
    process.exit(e.exitCode)
  }
  info(`${red('Error:')} ${(e as Error).message ?? String(e)}`)
  if (process.env.DEBUG) console.error(e)
  process.exit(1)
}
