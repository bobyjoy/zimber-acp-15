// One bounded local ref pass per repo. No fetch, checkout, generated board or timer.
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'

const phases = '.planning/phases'
const relevant = /-(?:PLAN|PROGRESS|SUMMARY)\.md$/
const sha = /^[a-f0-9]{40}$/
const git = (cwd, args, input) => execFileSync('git', ['--no-optional-locks', ...args], {
  cwd, input, windowsHide: true, timeout: 10000, maxBuffer: 32 * 1024 * 1024,
  encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']
})

// Settings (OWNER-REPORT.json): landed (the home branch, dev without it), drafts (a folder of NN-PLAN.md drafts), tracks, otherRepos, recentDays.
export function branchFiles(root, setup, now) {
  const home = setup.landed ?? 'dev', paths = setup.drafts ? [phases, setup.drafts] : [phases]
  const branches = [], omitted = []
  const named = new Set(setup.tracks?.flatMap(t=>t.branches)??[])
  for (const repo of [root, ...(setup.otherRepos ?? [])]) {
    const main = repo === root
    const tips = new Map()
    const cutoff = now - Math.max(setup.recentDays ?? 0,45) * 86400000
    for (const line of git(repo, ['for-each-ref', '--format=%(objectname) %(committerdate:unix) %(refname:strip=2) %(worktreepath)', 'refs/heads']).trim().split('\n')) {
      const [id, seconds, name, tree] = line.split(' ')
      if (!sha.test(id) || !name) throw Error('Invalid local ref')
      if (!(main && name === home) && !named.has(name) && !tree && Number(seconds)*1000 <= cutoff) {
        omitted.push(main?name:'other:'+name)
        continue
      }
      if (!tips.has(id)) tips.set(id, [])
      tips.get(id).push(main ? name : 'other:' + name)
    }
    const filesAt = id => git(repo, ['ls-tree','-r','--name-only',id,'--',...paths]).split('\n').filter(f => relevant.test(f))
    // Files the home branch already holds count once, and a summary there wins.
    // Keep distinct track names even when two refs point to a single tip.
    if (main) {
      const base = [...tips].find(([,names]) => names.includes(home))?.[0]
      if (!base) throw Error('Missing '+home)
      branches.push({branch:home,files:filesAt(base)})
      tips.delete(base)
      const input = [...tips.keys()].map(id => id+' '+base+'\n').join('')
      if (input) {
        const changes = git(repo, ['diff-tree','--stdin','-r','--no-renames','--name-only','--diff-filter=A','--',...paths],input)
        let files
        for (const line of changes.split('\n')) {
          if (sha.test(line)) {
            files = []
            for (const branch of tips.get(line)) branches.push({branch,files})
          } else if (relevant.test(line)) files.push(line)
        }
      }
    } else {
      // Another repository has a dev or a main of its own: only this one's home branch means landed.
      for (const [id,names] of tips) {
        const files = filesAt(id)
        for (const branch of names) branches.push({branch,files})
      }
    }
  }
  return {branches,omitted}
}

export function readInputs(root, now) {
  const read = path => JSON.parse(readFileSync(join(root,path),'utf8'))
  const setup = read('.planning/workstreams/dev/OWNER-REPORT.json')
  let last
  try { last = read(setup.state ?? '.deploy-temp/owner-report-last.json') }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  return {setup, last, ...branchFiles(root,setup,now)}
}
