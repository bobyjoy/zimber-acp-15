import assert from 'node:assert/strict'
import test from 'node:test'
import {includesOf,pretestLines} from './pretest-list.mjs'

test('the include list is read without its comments',()=>{
  assert.deepEqual(includesOf("test: {\n include: ['a/**/*.test.ts',\n // 'old/*.test.ts'\n 'b/x.test.ts'],\n}"),['a/**/*.test.ts','b/x.test.ts'])
})
test('changed files stand first, the rest only for a whole config, and a file has one config',()=>{
  const configs=[{name:'one',matches:f=>f.startsWith('one/')},{name:'two',matches:f=>/^(?:one|two)\//.test(f)}]
  const files=['one/a.test.ts','one/b.test.ts','two/c.test.ts','two/d.test.ts','else/e.test.ts']
  assert.deepEqual(pretestLines(configs,files,new Set(['one/b.test.ts','two/d.test.ts','else/e.test.ts']),['one']),[
    'part1 one :: npx vitest run --config vitest.one.config.ts one/b.test.ts',
    'part1 two :: npx vitest run --config vitest.two.config.ts two/d.test.ts',
    'part2 one :: npx vitest run --config vitest.one.config.ts one/a.test.ts'])
})
