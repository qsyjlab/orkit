import assert from 'node:assert/strict'
import test from 'node:test'

import {
  artifactTemplateVars,
  renderArtifactTarget,
  usesVersionPlaceholder,
  validateArtifactTargetTemplate,
} from '../src/artifact-template.ts'

const baseContext = {
  project: 'web-portal',
  repo: 'self',
  module: 'portal',
  mode: 'prod',
  strategy: 'snapshot' as const,
  releaseId: '20261228-120000-abcd',
}

test('artifact-template: 提取占位符并渲染 {project}/{repo}/{module}/{mode}/{strategy}/{releaseId}', () => {
  assert.deepEqual(artifactTemplateVars('web/{module}/{project}-{mode}'), ['module', 'project', 'mode'])
  assert.equal(renderArtifactTarget('web/{module}-{mode}', baseContext), 'web/portal-prod')
  assert.equal(renderArtifactTarget('web/{module}/{project}', baseContext), 'web/portal/web-portal')
  assert.equal(renderArtifactTarget('out/{repo}/{strategy}/{releaseId}', baseContext), 'out/self/snapshot/20261228-120000-abcd')
  // 尾部斜杠语义保留（file 型产物 to 以 / 结尾时表示目录）
  assert.equal(renderArtifactTarget('jar/{module}/', baseContext), 'jar/portal/')
})

test('artifact-template: {version} 仅在有版本时可用；flat/仅打包的规则由调用方保证', () => {
  assert.equal(usesVersionPlaceholder('web/{module}/{version}'), true)
  assert.equal(usesVersionPlaceholder('web/{module}'), false)
  assert.equal(renderArtifactTarget('web/{module}/{version}', { ...baseContext, version: '1.2.3' }), 'web/portal/1.2.3')
  assert.throws(
    () => renderArtifactTarget('web/{module}/{version}', baseContext),
    /不解析版本/,
  )
})

test('artifact-template: 未知占位符 / 非法花括号 / 绝对路径 / .. 越界在静态校验报错', () => {
  assert.match(validateArtifactTargetTemplate('web/{unknown}').join('；'), /未知占位符 \{unknown\}/)
  assert.match(validateArtifactTargetTemplate('web/{module').join('；'), /格式非法/)
  assert.match(validateArtifactTargetTemplate('/web/{module}').join('；'), /相对发布根/)
  assert.match(validateArtifactTargetTemplate('../{module}').join('；'), /不能包含 \.\./)
  assert.match(validateArtifactTargetTemplate('web/../../x').join('；'), /不能包含 \.\./)
  assert.deepEqual(validateArtifactTargetTemplate('web/{module}/{mode}'), [])
})
