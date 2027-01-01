# Python Runner for Orca

右下角选择 Python 环境，右上角点击 **▶ 运行**，执行当前 `.py` 文件。输出、报错、输入框和停止按钮都在同一个标签页里。

[插件市场](https://orca.dev/plugins/guanyue91141/orca-python-runner) · [English](#english) · [示例脚本](examples/weekly_report.py)

![Python Runner 在深色主题下运行 weekly_report.py](assets/dark.png)

## 安装和运行

1. 准备 Orca 桌面版 1.4.329 或更新版本，以及本机 Python 3。建议使用 Python 3.10 或更新版本。
2. 在 **设置 → 插件** 的社区市场搜索 **Python Runner**，确认发布者为 `guanyue91141`。查看权限并安装。
3. 在本地工作区打开 `.py` 文件。若文件已在 Source 中打开，点击视图切换器里的 **Python Runner**。
4. 点击右下角的 Python 环境名，选择当前工作区使用的解释器。直接运行会沿用默认设置。
5. 点击右上角 **▶ 运行**，或在编辑区按 **Ctrl+F5**。macOS 也可按 **⌘ Enter**。
6. 遇到 `input()`，在下方输入框填写内容并回车。**Ctrl+D** 或 **EOF** 会结束输入。点击 **■ 停止** 或按 **Shift+F5** 中断当前脚本。

也可以直接从 GitHub 安装。Orca 会列出权限并给出本次安装的确认命令。

```sh
orca plugin install guanyue91141/orca-python-runner@v1.1.1
```

## 选择 Python 环境

点击右下角的环境名，例如 **Python 3.12.12 (.venv)**。列表会优先显示工作区里的虚拟环境，也会查找 PATH、常见的 Conda、uv、pyenv 和系统安装位置。按名称、版本或路径搜索，点击一项或用方向键和回车选择。新建环境后可点击刷新。

- **输入解释器路径** 可以直接粘贴绝对路径，例如 `D:\project\.venv\Scripts\python.exe` 或 `/home/me/project/.venv/bin/python`。
- 选择会保存在当前工作区，供其中所有 Python 标签页使用。点击 **使用默认设置** 恢复全局默认解释器。若选中的解释器已删除，请重新选择。
- **运行设置** 在 ▶ 左边。默认解释器留空时从 PATH 查找 Python。工作目录选项对全部工作区生效。脚本参数只保留在当前标签页，每行一个，空格无需加引号。
- 查找环境只读取目录、路径和版本元数据。能识别版本时会显示版本号。请选用可信的解释器。点击运行后插件直接启动选中的可执行文件，调整子进程的 PATH 和虚拟环境变量，不执行激活脚本。

## 文件与权限

- 插件提供独立的 Python 编辑视图，可随时切回 Orca 的 Source。内置 CodeMirror 6，支持高亮、折叠、撤销、搜索替换以及 Python 关键字和局部名称补全。
- Orca 给自定义编辑器提供文本，省略文件路径。点击运行后，插件在当前本地工作区按内容匹配 `.py`，跳过符号链接及常见依赖、构建和缓存目录。多个匹配会弹出路径选择。再次运行会检查上次匹配的文件。
- 匹配到已保存的版本时，Python 直接运行该文件。编辑器有未保存改动时，插件把当前文本送给 Python，保留匹配到的 `__file__`、脚本参数和同目录导入。运行操作本身不写回文件，保存仍由 Orca 管理。
- 查找最多处理 50,000 个目录项、3,500 个目录、5,000 个脚本，约 4 秒。没有匹配时，以工作区根目录下的虚拟文件名 `__orca_buffer__.py` 运行，并在输出区提示。依赖真实文件路径、子进程重新导入或源码编码声明时，先保存脚本。
- 仅支持本地工作区，单份源代码上限 400 KiB，每个标签页同时运行一个脚本，全局最多八个。输出保留最近约 256K 字符或 1,200 个分块。输入和输出使用 UTF-8 文本管道，需要交互终端的程序请使用终端。
- 运行前确认脚本及依赖来源。插件的 Node 工作进程和 Python 脚本拥有当前系统用户的权限。插件申请 `workspace:read` 用于定位工作区，`settings:own` 用于保存运行选项。插件自身不上传代码，不包含遥测，打开文件不会自动运行脚本。

## 许可证

自 v1.1.1 起，Python Runner 的原创部分采用 [MIT + NO CLAUDE（MITNC-1.0）](LICENSE)。该许可证第 2 节列明了排除的主体和使用限制。分发副本或衍生作品时请保留许可声明及排除条款。

[v1.0.0](https://github.com/guanyue91141/orca-python-runner/blob/v1.0.0/LICENSE) 和 [v1.1.0](https://github.com/guanyue91141/orca-python-runner/blob/v1.1.0/LICENSE) 保留各自发布时的 MIT 许可。[第三方组件](THIRD_PARTY.md) 沿用各自的许可证。

## English

Click **▶ Run** in the top-right corner of a Python editor in Orca. The output pane shows stdout, stderr, input, exit code and elapsed time. Try [weekly_report.py](examples/weekly_report.py) with a local Python 3 interpreter.

Install **Python Runner** by **guanyue91141** from the [community directory](https://orca.dev/plugins/guanyue91141/orca-python-runner) in Orca desktop 1.4.329 or newer. Open a local `.py` file, or choose **Python Runner** beside **Source** in an existing tab. The button belongs to this custom editor. The offline CodeMirror editor supports highlighting, folding, undo, find and replace, and local completions.

| Action | Shortcut or control |
| --- | --- |
| Run | Ctrl+F5 or ⌘ Enter |
| Stop | Shift+F5 |
| Send a line to Python | Enter in the input field |
| Close stdin | Ctrl+D or EOF |
| Select an interpreter for this workspace | Python environment in the bottom-right status bar |
| Default interpreter, working directory and arguments | Sliders next to Run |

**Environments.** Click the interpreter in the bottom-right corner and filter by name, version or path. Use the arrows and Enter or click an entry. Discovery checks project virtual environments, PATH, and common Conda, uv, pyenv and system locations. It reads local metadata without starting candidate programs. Refresh the list or enter an absolute Python executable path if needed. Choose trusted environments. Each workspace remembers its selection across tabs. **Use default** clears the workspace choice. A missing selection requires you to pick again. Runs use the executable directly and adjust the child PATH and environment variables without sourcing activation scripts.

The global default uses PATH when left blank. The working directory preference applies to all workspaces. Arguments belong to the current tab, one per line, with spaces preserved.

**How paths work.** Orca provides editor text without a file path. On Run, the worker matches the document against local Python files, skipping symlinks and common dependency and build directories. Choose a path if multiple files match. A saved match runs directly. Edits run from memory with the matched filename and import directory. With no match, the pane reports a virtual `__orca_buffer__.py` in the workspace root. Save first if the script reopens its source or starts multiprocessing workers. Runs accept up to 400 KiB of source. Output is a bounded UTF-8 stream, with line input instead of a PTY.

**Permissions.** The Node worker and the code you run have your system user’s access. Run trusted scripts in trusted local projects. The plugin uses `workspace:read` to identify the focused workspace and `settings:own` for run preferences. It makes no network requests and never executes a script on open. Remote workspaces are excluded.

## Development

The release contains the offline editor bundle. Building it requires Node.js 24 and npm. The UI test uses Chrome or the executable named by `CHROME_PATH`. Use `TEST_PYTHON` to set the test interpreter.

```sh
npm ci
orca plugin types . --json
npm run build
npm run typecheck
npm test
npm run test:editor
npm run stage
orca plugin validate ./test-results/plugin --json
orca plugin test ./test-results/plugin --json
orca plugin check ./test-results/plugin --json
```

The staging directory omits developer dependencies. Run `orca plugin dev load ./test-results/plugin --json` to test it after reviewing the requested access. Run `orca plugin dev unload ./test-results/plugin --json` before switching to a published copy.

## License

Starting with v1.1.1, original work in Python Runner is licensed under [MIT + NO CLAUDE (MITNC-1.0)](LICENSE), identified as `LicenseRef-MITNC-1.0`. See Section 2 for the excluded parties and restrictions. Keep the license notice and exclusions when redistributing copies and derivatives. Versions 1.0.0 and 1.1.0 retain their MIT licenses. [Third-party components](THIRD_PARTY.md) retain their own licenses.
