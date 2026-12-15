// The source project keeps scripts/codex-acp and scripts/framework side by side. This package ships them in
// zimber-acp-15-codex/scripts/codex-acp and zimber-acp-15-claude/scripts/framework. Resolve a framework file in
// either layout. ACP_FRAMEWORK_DIR overrides both.
import {existsSync} from 'node:fs'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export function frameworkFile(name) {
  for (const dir of [process.env.ACP_FRAMEWORK_DIR, join(here, '../framework'),
    join(here, '../../../zimber-acp-15-claude/scripts/framework')]) {
    if (dir && existsSync(join(dir, name))) return resolve(dir, name)
  }
  throw Error('Missing scripts/framework/' + name + '. Install it next to scripts/codex-acp or set ACP_FRAMEWORK_DIR.')
}
export const frameworkUrl = name => pathToFileURL(frameworkFile(name)).href
