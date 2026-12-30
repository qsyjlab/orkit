import { pathToFileURL } from 'node:url'

import { ConfigError, ExecutionError, UsageError } from './errors.ts'
import { normalizeMode } from './mode.ts'
import { Logger, shouldUseColor } from './output.ts'
import type { CommandContext, CommandResult } from './context.ts'
import { buildCommand } from './commands/build.ts'
import { devCommand } from './commands/dev.ts'
import { doctorCommand } from './commands/doctor.ts'
import { installCommand } from './commands/install.ts'
import { microPlanCommand } from './commands/micro-plan.ts'
import { nginxCommand } from './commands/nginx.ts'
import { planCommand } from './commands/plan.ts'
import { releaseCommand } from './commands/release.ts'
import { restartCommand } from './commands/restart.ts'
import { startCommand } from './commands/start.ts'
import { statusCommand } from './commands/status.ts'
import { stopCommand } from './commands/stop.ts'
import type { TaskName } from './types.ts'

type Spec = 'bool' | 'value' | 'optional'

const GLOBAL_SPECS: Record<string, Spec> = {
  cwd: 'value',
  json: 'bool',
  profile: 'value',
  'no-color': 'bool',
  verbose: 'bool',
  quiet: 'bool',
  yes: 'bool',
  help: 'bool',
}

const COMMAND_SPECS: Record<string, Record<string, Spec>> = {
  plan: {
    project: 'value',
    affected: 'bool',
    since: 'value',
    tasks: 'value',
    mode: 'value',
  },
  install: { project: 'value', force: 'bool', mode: 'value' },
  build: {
    project: 'value',
    continue: 'bool',
    'no-cache': 'bool',
    concurrency: 'value',
    mode: 'value',
  },
  dev: {
    project: 'value',
    open: 'bool',
    'no-health': 'bool',
    'keep-going': 'bool',
    'port-retries': 'value',
  },
  start: { project: 'value', 'skip-build': 'bool', force: 'bool' },
  stop: { project: 'value', force: 'bool' },
  restart: { project: 'value', 'skip-build': 'bool', force: 'bool' },
  status: { project: 'value', mode: 'value' },
  micro: {},
  nginx: {
    out: 'value',
    stdout: 'bool',
    'web-root': 'value',
    layout: 'value',
    listen: 'value',
    'server-name': 'value',
  },
  doctor: { fix: 'optional', force: 'bool', mode: 'value' },
  release: {
    mode: 'value',
    strategy: 'value',
    project: 'value',
    affected: 'bool',
    since: 'value',
    bump: 'value',
    'skip-build': 'bool',
    'allow-dirty': 'bool',
    overwrite: 'bool',
    'no-cache': 'bool',
    'fail-fast': 'bool',
    'dry-run': 'bool',
    force: 'bool',
    'pack-only': 'bool',
    'no-prompt': 'bool',
    'pack-dir': 'value',
  },
}

const HELP = `orkit — 通用多仓 / 单仓工程管理工具

用法:
  orkit <command> [options]

命令:
  plan        展示工程图、执行顺序与缓存预计（Phase 0 全部为 unknown）
  install     安装依赖并记录安装戳
  build       按依赖图构建工程
  dev         前台开发会话：启动带 runtime 的工程（端口分配 / 健康门禁 / 日志）；Ctrl+C 整组停止
  start       后台常驻启动 runtime 工程（detached、健康后返回；用 stop 停止）
  stop        停止 orkit start 启动的后台实例（SIGTERM→6s→SIGKILL；不动前台 dev 会话）
  restart     重启后台实例（stop + start）
  status      查看版本、最近构建、运行实例与发布版本
  micro plan  只读查看微前端工程、计划端口与浏览器入口（原生 orkit.config.ts）
  nginx       按配置生成 nginx server 配置（基座/微应用/API/WebSocket；默认写 deploy/nginx.conf）
  release     构建并归档（project / snapshot；TTY 交互选版本 patch/minor/major/仅打包；--bump 直接升版；--pack-only 仅打包）
  doctor      体检；--fix[=L1] 清理陈旧租约/锁/临时目录

模式:
  plan / install / build / status / release / doctor 支持 --mode <name>，默认 prod。
  name 为 kebab-case（如 dev、prod、staging、canary）；dev 使用 devOutDir，
  其他模式使用 outDir 或 release.modeDirs[name]，未配置时为 <outDir>-<name>。

全局参数:
  -C, --cwd <dir>      起始目录（仍会向上查找 orkit.config.*）
  --profile <name>     环境 profile，默认 dev
  --json               机器可读输出（人类日志写 stderr）
  --no-color           禁用颜色
  -v, --verbose        展开细节
  -q, --quiet          只输出错误与最终结果
  -y, --yes            跳过确认
  -h, --help           帮助

示例:
  orkit plan
  orkit install
  orkit dev
  orkit release --mode=dev
  orkit release --mode=staging
  orkit build --mode=staging
  orkit doctor --fix=L1

说明:
  - 配置：orkit.config.ts（规范）/ .mjs / .js / .json
  - 尚未实现：--affected、deploy、rollback、repo sync、init、L2/L3 修复、任务缓存
  - dev 与 start 的区别：dev 是前台会话（日志到终端、Ctrl+C 停止）；start 是后台常驻（日志落盘、用 stop 停止）
  - release 仅打包（不升版本/不写版本文件/不改发布状态/不改 current）：orkit release --pack-only [--pack-dir <dir>]；产物在 <release.packOutDir>/<releaseId>/（默认 release/packages/<releaseId>/，与正式发布共用 release/ 根）
`

interface ParsedArgs {
  command: string
  positionals: string[]
  options: Map<string, string | boolean>
}

export async function main(argv: string[]): Promise<number> {
  let parsed: ParsedArgs
  try {
    parsed = parseArgs(argv)
  } catch (error) {
    const message = (error as Error).message
    process.stderr.write(`[orkit] 错误: ${message}\n\n${HELP}`)
    return 2
  }

  const wantsHelp = parsed.options.get('help') === true || parsed.command === 'help'
  if (wantsHelp) {
    process.stdout.write(HELP)
    return 0
  }
  if (!parsed.command) {
    process.stdout.write(HELP)
    return 0
  }

  const json = parsed.options.get('json') === true
  const noColor = parsed.options.get('no-color') === true
  const quiet = parsed.options.get('quiet') === true
  const logger = new Logger({
    json,
    quiet,
    verbose: parsed.options.get('verbose') === true,
    color: shouldUseColor(json, noColor),
  })

  const cwdOption = parsed.options.get('cwd')
  const cwd = typeof cwdOption === 'string' ? cwdOption : process.cwd()
  const profileOption = parsed.options.get('profile')
  const context: CommandContext = {
    cwd,
    json,
    quiet,
    verbose: parsed.options.get('verbose') === true,
    profile: typeof profileOption === 'string' ? profileOption : 'dev',
    logger,
  }

  try {
    const result = await dispatch(context, parsed)
    if (json && !result.streamed) {
      printJson(parsed.command, result)
    }
    return result.exitCode
  } catch (error) {
    const exitCode = errorExitCode(error)
    if (json) {
      const payload = {
        ok: false,
        command: parsed.command,
        error: {
          code: errorCode(error),
          message: (error as Error).message,
          details: error instanceof ConfigError ? error.details : undefined,
        },
      }
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`)
    } else {
      logger.error((error as Error).message)
      if (error instanceof ConfigError) {
        for (const item of error.details) {
          process.stderr.write(`  - ${item.path}: ${item.message} (${item.code})\n`)
        }
      }
      if (context.verbose && !(error instanceof ConfigError || error instanceof UsageError)) {
        process.stderr.write(`${(error as Error).stack ?? ''}\n`)
      }
    }
    return exitCode
  }
}

async function dispatch(context: CommandContext, parsed: ParsedArgs): Promise<CommandResult> {
  switch (parsed.command) {
    case 'plan': {
      const tasks = splitList(stringOption(parsed, 'tasks')).map(value => value as TaskName)
      return planCommand(context, {
        projects: splitList(stringOption(parsed, 'project')),
        tasks,
        affected: parsed.options.get('affected') === true,
        since: stringOption(parsed, 'since'),
        mode: stringOption(parsed, 'mode'),
      })
    }
    case 'install':
      return installCommand(context, {
        projects: splitList(stringOption(parsed, 'project')),
        force: parsed.options.get('force') === true,
        mode: stringOption(parsed, 'mode'),
      })
    case 'build':
      if (parsed.options.get('concurrency') !== undefined) {
        context.logger.warn('--concurrency 在 Phase 0 无效：当前按拓扑顺序串行执行')
      }
      return buildCommand(context, {
        projects: splitList(stringOption(parsed, 'project')),
        continueOnError: parsed.options.get('continue') === true,
        noCache: parsed.options.get('no-cache') === true,
        mode: stringOption(parsed, 'mode'),
      })
    case 'dev': {
      const rawRetries = stringOption(parsed, 'port-retries')
      let portRetries: number | undefined
      if (rawRetries !== undefined) {
        const value = Number(rawRetries)
        if (!Number.isInteger(value) || value < 0 || value > 20) {
          throw new UsageError(`--port-retries 需要 0-20 的整数，收到: ${rawRetries}`)
        }
        portRetries = value
      }
      return devCommand(context, {
        projects: splitList(stringOption(parsed, 'project')),
        open: parsed.options.get('open') === true,
        noHealth: parsed.options.get('no-health') === true,
        keepGoing: parsed.options.get('keep-going') === true,
        portRetries,
      })
    }
    case 'start':
      return startCommand(context, {
        projects: splitList(stringOption(parsed, 'project')),
        skipBuild: parsed.options.get('skip-build') === true,
        force: parsed.options.get('force') === true,
      })
    case 'stop':
      return stopCommand(context, {
        projects: splitList(stringOption(parsed, 'project')),
        force: parsed.options.get('force') === true,
      })
    case 'restart':
      return restartCommand(context, {
        projects: splitList(stringOption(parsed, 'project')),
        skipBuild: parsed.options.get('skip-build') === true,
        force: parsed.options.get('force') === true,
      })
    case 'status':
      return statusCommand(context, {
        projects: splitList(stringOption(parsed, 'project')),
        mode: stringOption(parsed, 'mode'),
      })
    case 'micro': {
      const sub = parsed.positionals[0]
      if (sub !== 'plan') {
        throw new UsageError(`micro 需要子命令: plan${sub ? `（收到: ${sub}）` : ''}`)
      }
      return microPlanCommand(context)
    }
    case 'doctor': {
      const fix = parsed.options.get('fix')
      return doctorCommand(context, {
        fix: fix === 'L2' ? 'L2' : fix ? 'L1' : null,
        force: parsed.options.get('force') === true,
        mode: stringOption(parsed, 'mode'),
      })
    }
    case 'nginx': {
      const layoutRaw = stringOption(parsed, 'layout')
      if (layoutRaw !== undefined && layoutRaw !== 'flat' && layoutRaw !== 'versioned') {
        throw new UsageError(`--layout 仅支持 flat | versioned，收到: ${layoutRaw}`)
      }
      const listenRaw = stringOption(parsed, 'listen')
      let listen: number | undefined
      if (listenRaw !== undefined) {
        const value = Number(listenRaw)
        if (!Number.isInteger(value) || value < 1 || value > 65535) {
          throw new UsageError(`--listen 需要 1-65535 的整数，收到: ${listenRaw}`)
        }
        listen = value
      }
      return nginxCommand(context, {
        out: stringOption(parsed, 'out'),
        stdout: parsed.options.get('stdout') === true,
        webRoot: stringOption(parsed, 'web-root'),
        layout: layoutRaw as 'flat' | 'versioned' | undefined,
        listen,
        serverName: stringOption(parsed, 'server-name'),
      })
    }
    case 'release':
      return releaseCommand(context, {
        mode: normalizeMode(stringOption(parsed, 'mode') ?? 'prod'),
        projects: splitList(stringOption(parsed, 'project')),
        dryRun: parsed.options.get('dry-run') === true,
        skipBuild: parsed.options.get('skip-build') === true,
        allowDirty: parsed.options.get('allow-dirty') === true,
        overwrite: parsed.options.get('overwrite') === true,
        failFast: parsed.options.get('fail-fast') === true,
        affected: parsed.options.get('affected') === true,
        bump: stringOption(parsed, 'bump'),
        strategy: stringOption(parsed, 'strategy'),
        force: parsed.options.get('force') === true,
        yes: parsed.options.get('yes') === true,
        packOnly: parsed.options.get('pack-only') === true,
        noPrompt: parsed.options.get('no-prompt') === true,
        packDir: stringOption(parsed, 'pack-dir'),
      })
    default:
      throw new UsageError(`未知命令: ${parsed.command}`)
  }
}

function parseArgs(argv: string[]): ParsedArgs {
  const commandIndex = findCommandIndex(argv)
  const command = commandIndex >= 0 ? argv[commandIndex] ?? '' : ''
  const rest = commandIndex >= 0 ? argv.filter((_, index) => index !== commandIndex) : argv

  const specs: Record<string, Spec> = { ...GLOBAL_SPECS, ...(COMMAND_SPECS[command] ?? {}) }
  const options = new Map<string, string | boolean>()
  const positionals: string[] = []

  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]
    if (token === '--') {
      positionals.push(...rest.slice(index + 1))
      break
    }

    if (token === '-C') {
      const value = rest[index + 1]
      if (!value) {
        throw new UsageError('-C 需要一个目录参数')
      }
      options.set('cwd', value)
      index += 1
      continue
    }
    if (token === '-v' || token === '-q' || token === '-h' || token === '-y') {
      const key = token === '-v' ? 'verbose' : token === '-q' ? 'quiet' : token === '-h' ? 'help' : 'yes'
      options.set(key, true)
      continue
    }

    if (token.startsWith('--')) {
      const body = token.slice(2)
      const equalIndex = body.indexOf('=')
      const key = equalIndex >= 0 ? body.slice(0, equalIndex) : body
      const inline = equalIndex >= 0 ? body.slice(equalIndex + 1) : undefined
      const spec = specs[key]
      if (!spec) {
        throw new UsageError(`未知参数: --${key}`)
      }

      if (spec === 'bool') {
        if (inline !== undefined) {
          throw new UsageError(`--${key} 不接受值`)
        }
        options.set(key, true)
        continue
      }

      if (spec === 'optional') {
        options.set(key, inline ?? 'L1')
        continue
      }

      const value = inline ?? rest[index + 1]
      if (!value || value.startsWith('-')) {
        throw new UsageError(`--${key} 需要一个值`)
      }
      if (inline === undefined) {
        index += 1
      }
      if (key === 'project') {
        const previous = options.get('project')
        options.set('project', previous ? `${previous},${value}` : value)
      } else {
        options.set(key, value)
      }
      continue
    }

    positionals.push(token)
  }

  return { command, positionals, options }
}

function findCommandIndex(argv: string[]): number {
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token === '-C' || token === '--cwd' || token === '--profile') {
      index += 1
      continue
    }
    if (token.startsWith('--cwd=') || token.startsWith('--profile=')) {
      continue
    }
    if (token.startsWith('-')) {
      continue
    }
    return index
  }
  return -1
}

function stringOption(parsed: ParsedArgs, key: string): string | undefined {
  const value = parsed.options.get(key)
  return typeof value === 'string' ? value : undefined
}

function splitList(value: string | undefined): string[] {
  if (!value) {
    return []
  }
  return value
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
}

function printJson(command: string, result: CommandResult): void {
  const payload = result.ok
    ? { ok: true, command, data: result.data }
    : {
        ok: false,
        command,
        error: result.error ?? { code: 'FAILED', message: '执行失败' },
      }
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`)
}

function errorExitCode(error: unknown): number {
  if (error instanceof UsageError || error instanceof ConfigError) {
    return 2
  }
  if (error instanceof ExecutionError) {
    return error.exitCode
  }
  return 1
}

function errorCode(error: unknown): string {
  if (error instanceof UsageError || error instanceof ConfigError || error instanceof ExecutionError) {
    return error.code
  }
  return 'INTERNAL'
}

// 直接 `node --experimental-strip-types src/cli.ts` 时自启动；
// bin/orkit.mjs 以子进程方式加载本文件时也走这里。
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2))
    .then(code => {
      process.exitCode = code
    })
    .catch(error => {
      process.stderr.write(`[orkit] ${(error as Error).message}\n`)
      process.exitCode = 1
    })
}
