// sweep-survey: which test files each vitest config of a repository runs, and what every test reaches, in one pass over the import
// graph (sweep-readers.mjs). A config the grammar cannot read gives an error on its row instead of files: run that group whole.
import {carryGlobs,fileReaches,readAt,reachGlobs} from './sweep-readers.mjs'

// The config's short name: vitest.config.ts is unit, vitest.NAME.config.ts is NAME.
export const configName=config=>/^vitest\.config\.[^.]+$/.test(config) ? 'unit' :
  (/^vitest\.(.+)\.config\.[^.]+$/.exec(config)?.[1] ?? config).replace(/[^\w.-]/g,'_')
const configsOf=ctx=>ctx.files.filter(f=>/^vitest.*\.config\..*$/s.test(f)).sort()

// options go to fileReaches; {strict:true} is for a landing that keeps earlier passes: it refuses a config with an environment of its own.
export function survey(tree,ctx,options) {
  const configs=configsOf(ctx), texts=readAt(ctx,configs), rows=[]
  for (const config of configs) {
    const row={config,name:configName(config)}
    try {
      const globs=(options?.strict ? carryGlobs : reachGlobs)(config,texts.get(config) ?? '')
      row.tests=ctx.files.filter(f=>globs.some(g=>g.test(f))).sort()
    } catch (e) { row.error=e.message }
    rows.push(row)
  }
  const reach=fileReaches(tree,[...new Set(rows.flatMap(r=>r.tests ?? []))],ctx,options)
  for (const row of rows) if (row.tests) {
    row.alwaysFiles=row.tests.filter(f=>reach.get(f).always).map(file=>({file,why:reach.get(file).why}))
    row.alwaysShare=row.tests.length ? row.alwaysFiles.length/row.tests.length : 0
  }
  return {rows,reach:{tests:reach,ctx}}
}
