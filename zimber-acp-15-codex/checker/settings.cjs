'use strict'
// One place for everything that belongs to a project or a machine. Copy settings.example.json to settings.json beside
// this file (or point ACP_CHECKER_SETTINGS at it). Every value has a default, so an empty file works inside the repository.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const file=process.env.ACP_CHECKER_SETTINGS||path.join(__dirname,'settings.json')
let given={}
try{given=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))}catch(e){if(e.code!=='ENOENT')throw e}
const repo=path.resolve(given.repo||process.env.ACP_MAIN_REPO||process.cwd()).replace(/\\/g,'/')
const slug=p=>path.resolve(p).replace(/[^A-Za-z0-9]/g,'-')
const limits={diskFloorGiB:50,hourlyInput:10000000,readsPerChat:4,restartTokens:59999,helperStartTokens:59999,helperPeakTokens:200000,...given.limits}
module.exports={
  repo,
  homeBranch:given.homeBranch||'dev',
  claudeHome:given.claudeHome||path.join(os.homedir(),'.claude'),
  // Role name -> folder under <claudeHome>/projects. The coordinator role is required.
  claudeProjects:given.claudeProjects||{coordinator:slug(repo)},
  secondPcLink:given.secondPcLink||path.join(given.claudeHome||path.join(os.homedir(),'.claude'),'second-pc-link'),
  tzOffsetMinutes:Number.isFinite(given.tzOffsetHours)?given.tzOffsetHours*60:-new Date().getTimezoneOffset(),
  taskName:given.taskName||'CodexClaudePeerMonitor',
  codexCli:given.codexCli||null,
  // The integration lane of a daily landing, and the branch prefix of its landing branches.
  landingLane:String(given.landingLane||'landing'),
  landingPrefix:given.landingPrefix||'landing-',
  // Extra regular expressions: paths that count as rule changes, and commands that count as a deploy, a data write or a cron.
  rulePaths:given.rulePaths||null,
  deployPattern:given.deployPattern||'\\bdeploy\\.sh\\b|\\b(?:npm|pnpm|yarn)\\s+(?:run\\s+)?deploy\\b',
  dataPattern:given.dataPattern||'\\b(?:psql|mysql|mongosh)\\b',
  cronPattern:given.cronPattern||null,
  limits
}
