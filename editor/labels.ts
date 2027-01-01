const labels = {
  run: ['Run', '运行'],
  runTip: ['Run current Python file (Ctrl+F5 / ⌘ Enter)', '运行当前 Python 文件 (Ctrl+F5 / ⌘ Enter)'],
  stop: ['Stop', '停止'],
  stopTip: ['Stop this run (Shift+F5)', '停止本次运行 (Shift+F5)'],
  output: ['Output', '输出'],
  config: ['Run settings', '运行设置'],
  resize: ['Resize output', '调整输出高度'],
  expand: ['Maximize output', '最大化输出'],
  restore: ['Restore output', '还原输出'],
  hide: ['Hide output', '隐藏输出'],
  copy: ['Copy output', '复制输出'],
  copied: ['Copied', '已复制'],
  clear: ['Clear output', '清空输出'],
  empty: ['Press Ctrl+F5 or click ▶ to run this file.', '点击右上角 ▶ 或按 Ctrl+F5 运行当前文件。'],
  input: ['Standard input · Enter to send', '标准输入 · 按 Enter 发送'],
  end: ['Close standard input (Ctrl+D)', '结束标准输入 (Ctrl+D)'],
  send: ['Send input (Enter)', '发送输入 (Enter)'],
  interpreter: ['Default Python interpreter', '默认 Python 解释器'],
  pickEnv: ['Select Python interpreter', '选择 Python 解释器'],
  currentWorkspace: ['This workspace', '当前工作区'],
  filterEnv: ['Filter by name, version or path', '搜索环境名、版本或路径'],
  refreshEnv: ['Refresh environments', '刷新环境列表'],
  enterPath: ['Enter interpreter path…', '输入解释器路径…'],
  manualPath: ['Absolute path to Python', '请输入 Python 解释器的绝对路径'],
  useDefault: ['Use default', '使用默认设置'],
  selectEnv: ['Select', '选择'],
  backEnv: ['Back to list', '返回列表'],
  readingEnv: ['Finding Python interpreters…', '正在查找 Python 解释器…'],
  noMatches: ['No matching interpreters', '没有匹配的解释器'],
  missingEnv: ['Python unavailable', '解释器不可用'],
  projectEnv: ['Workspace', '工作区'],
  globalEnv: ['System', '系统'],
  defaultEnv: ['Default', '默认'],
  defaultPython: ['Automatic · PATH', '自动查找 · PATH'],
  pythonHelp: ['Absolute path without arguments. Workspace selections in the status bar take priority.',
    '填写解释器绝对路径，留空使用 PATH。优先使用右下角为当前工作区选择的环境。'],
  cwd: ['Working directory', '工作目录'],
  workspace: ['Workspace root', '工作区根目录'],
  script: ['Script directory', '脚本所在目录'],
  args: ['Script arguments · this tab', '脚本参数 · 当前标签页'],
  argsHelp: ['One argument per line, without extra quotes.', '每行一个参数，含空格时无需另加引号。'],
  privacy: ['Arguments stay in this tab. The plugin runs local scripts with your user permissions.',
    '参数只保留在当前标签页。脚本以你的系统用户权限在本机运行。'],
  cancel: ['Cancel', '取消'],
  save: ['Save', '保存'],
  choose: ['Choose the script path', '选择脚本路径'],
  chooseHelp: ['Orca shares the editor text without its path. Select the matching file to use for imports and __file__.',
    'Orca 只提供了编辑器文本。请选择对应文件，供模块导入和 __file__ 使用。'],
  ready: ['Ready', '就绪'],
  preparing: ['Starting…', '正在启动…'],
  running: ['Running', '运行中'],
  stopping: ['Stopping…', '正在停止…'],
  stopped: ['Stopped', '已停止'],
  failed: ['Failed', '运行失败'],
  exit: ['Exit', '退出码'],
  buffer: ['Editor buffer', '编辑器内容'],
  temporary: ['No unique file path. Running the editor text at the workspace root as __orca_buffer__.py.',
    '未匹配到脚本路径，按工作区根目录的 __orca_buffer__.py 运行当前文本。'],
  readonly: ['Read only', '只读'],
  clipped: ['… Earlier output trimmed …', '… 已截去较早的输出 …'],
  conflict: ['The file changed during sync. Review the current text and run again.', '同步时文件已变化，请检查当前内容后重新运行。'],
  noWorkspace: ['Open the script in a local Orca workspace first.', '请在 Orca 本地工作区打开脚本。'],
  remote: ['This workspace is remote. Python Runner only runs scripts in local workspaces.', '当前为远程工作区。Python Runner 支持本机工作区。'],
  moved: ['Workspace changed. Return to the original file and run again.', '工作区已切换，请回到原文件重新运行。'],
  python: ['No Python 3 on PATH. Select an interpreter at the bottom right.', 'PATH 中未找到 Python 3，请点击右下角选择解释器。'],
  invalidPython: ['Check the Python executable path or select another interpreter.', '请检查 Python 解释器路径或重新选择环境。'],
  size: ['Source exceeds the 400 KiB run limit. Use the workspace terminal.', '脚本超过 400 KiB 运行上限，请在工作区终端运行。'],
  invalidArgs: ['Use at most 128 arguments and 8192 characters.', '参数最多 128 个，总长度不超过 8192 个字符。'],
  busy: ['This tab already has a running script.', '当前标签页已有脚本在运行。'],
  limit: ['Stop one of the eight running scripts before starting another.', '最多同时运行 8 个脚本，请先停止其中一个。'],
  missing: ['The selected file changed. Run again to match the current document.', '所选文件已变化，请重新运行以匹配当前文档。'],
  expired: ['This run is no longer available. Run the file again.', '本次运行已结束或已过期，请重新运行。'],
  badInput: ['Could not send input. Check that the program is still reading stdin.', '发送失败，请检查程序是否仍在读取标准输入。'],
  failStop: ['Could not stop the process. Try again.', '停止进程失败，请重试。'],
  invalid: ['Invalid run request.', '运行请求无效。'],
  manualCopy: ['Output selected. Press Ctrl+C or ⌘C to copy.', '输出已选中，按 Ctrl+C 或 ⌘C 复制。']
} as const

export type Label = keyof typeof labels
export const zh = () => /^zh\b/i.test(orca.locale)
export const t = (key: Label) => labels[key][zh() ? 1 : 0]

export function localize() {
  document.documentElement.lang = zh() ? 'zh-CN' : 'en'
  document.querySelectorAll<HTMLElement>('[data-label]').forEach(el => {
    el.textContent = t(el.dataset.label as Label)
  })
  document.querySelectorAll<HTMLElement>('[data-tip]').forEach(el => {
    el.title = t(el.dataset.tip as Label)
    el.setAttribute('aria-label', el.title)
  })
  document.querySelectorAll<HTMLInputElement>('[data-placeholder]').forEach(el => {
    el.placeholder = t(el.dataset.placeholder as Label)
    el.setAttribute('aria-label', el.placeholder)
  })
}
