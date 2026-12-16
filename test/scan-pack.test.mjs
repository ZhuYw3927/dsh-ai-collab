// W4: scripts/scan-pack.mjs 的纯函数测试（不真的打 npm 包；CLI 端到端由发布前手动跑）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkFileList, createRules, scanText } from '../scripts/scan-pack.mjs'

test('scan-pack: 清单白名单拒绝工作区协作层/生成物，放行模板自带文件', () => {
  assert.deepEqual(checkFileList([
    'Runtime/index.js',
    'Project/template/.ai/docs/workflow.md',
    'Project/template/.ai/llm.ps1',
    'docs/CHANGELOG.md'
  ]), [])
  const bad = checkFileList(['.ai/log.jsonl', '.ai/status.json', 'worklog/x.md', 'AGENTS.md', 'TASKS.html', 'disciplines.json', 'Project/disciplines.json', '.ai'])
  const paths = bad.map((b) => b.path)
  for (const p of ['.ai/log.jsonl', '.ai/status.json', 'worklog/x.md', 'AGENTS.md', 'TASKS.html', 'disciplines.json', 'Project/disciplines.json', '.ai']) {
    assert.ok(paths.includes(p), `应拒绝 ${p}`)
  }
  assert.equal(bad.length, 8)
})

test('scan-pack: 规则命中本机路径/主机名/DSH_HOME/仓库根/令牌/私钥/自定义 deny', () => {
  const rules = createRules({
    env: { DSH_HOME: 'D:\\Deepseek_Harness\\dsh-home' },
    home: 'C:\\Users\\Alice',
    hostname: 'DESKTOP-TEST',
    cwd: 'F:\\proj\\demo',
    deny: ['private-repo-name']
  })
  const hit = (text) => scanText(text, rules)
  assert.ok(hit('路径 C:\\Users\\Alice\\x').includes('本机用户目录'))
  assert.ok(hit('path C:/Users/Alice/x').includes('本机用户目录'))
  assert.ok(hit('{"root":"C:\\\\Users\\\\Alice\\\\x"}').includes('本机用户目录'))
  assert.ok(hit('host DESKTOP-TEST').includes('本机主机名'))
  assert.ok(hit('dsh D:\\Deepseek_Harness\\dsh-home\\tools').includes('DSH_HOME 真实值'))
  assert.ok(hit('cwd F:\\proj\\demo\\AGENTS.md').includes('仓库根路径'))
  assert.ok(hit('token npm_' + 'a'.repeat(36)).includes('npm 令牌'))
  assert.ok(hit('ghp_' + 'A'.repeat(36)).includes('GitHub 令牌'))
  assert.ok(hit('github_pat_' + 'B'.repeat(30)).includes('GitHub 令牌'))
  assert.ok(hit('-----BEGIN RSA PRIVATE KEY-----').includes('私钥块'))
  assert.ok(hit('see private-repo-name here').some((l) => l.includes('自定义禁止串')))
  // 占位符示例写法与普通文本不应命中
  assert.deepEqual(hit('示例 C:\\Users\\<用户名>\\file 与 F:\\path\\to\\dsh-ai-collab 以及 npm token E403'), [])
  assert.deepEqual(hit('普通中文说明文字，没有任何本机信息。'), [])
})
