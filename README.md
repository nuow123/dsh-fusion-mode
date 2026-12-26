# DSH 融合助手 2.1.2

为 DeepSeek DSH 提供独立的本地助手偏好、原生设置与模式选择器集成。项目采用 MIT 许可证；既有 DeepSeek 和 BOWLUNA 材料保留各自的 MIT 声明，来源与改编范围见 [NOTICE.md](NOTICE.md)。本项目不是 DeepSeek、OpenAI 或 Anthropic 官方插件，也不提供模型账号或密钥。

## 选对包（精确版本，不可混装）

| 宿主 | 本地包文件 | npm 包 |
| --- | --- | --- |
| Harness 0.3.0-rc.4 | `dsh-fusion-mode-2.1.2-0.3.0-rc.4.tgz` | 不适用 |
| Harness 0.3.0-rc.5 | `dsh-fusion-mode-2.1.2-0.3.0-rc.5.tgz` | 不适用 |
| Desktop 0.4.0-alpha.1 (Windows) | `dsh-fusion-mode-2.1.2-0.4.0-alpha.1.tgz` | `dsh-fusion-mode@2.1.2`，仅 Desktop 专用 |

本地三包身份均为 `@local/dsh-fusion-mode`，精确 `engines.dsh` 限制保持不变。npm 专用 tgz 使用 `dsh-fusion-mode` 不带私有标记，也保持 Desktop 精确引擎限制。两种身份共享原有 Fusion preset ID、API 路径及助手资料目录，必须二选一，禁止同时启用或安装。三个本地包的下载入口是 [GitHub v2.1.2 Release](https://github.com/nuow123/dsh-fusion-mode/releases/tag/v2.1.2)，请使用该 Release 附件清单核验。仓库根目录的 `SHA256SUMS.txt` 同时记录三份本地包和一份 npm 候选；npm 是否已上架须以官方 registry 的版本记录为准。

## 2.1.2 完整语义适配

融合、Codex 风格和 Claude Code 风格现在共享项目核查、权限边界、验证与交付约定。Codex 风格侧重执行和验收，Claude Code 风格侧重探索、协作与克制修改，融合风格同时覆盖两者。三个宿主的旧「融合模式」默认前缀与设置中展示的融合正文一致。自定义风格使用简短基础偏好；个人文本追加或替换的行为不变。此次仅更新文字，不增加工具或权限。

## 2.1.0 有什么变化

- 写入的回执晚到时，按操作编号查询，再核对助手 ID 与提交修订号，不按名字猜测，也不重新提交。暂时查不到不代表没写入。
- 在 **设置 → 融合助手 → 提示词管理 → 查看提示词位置与内容** 复制宿主侧路径模板，浏览四种内置风格，或预览选中助手已保存的偏好和当前草稿。页面不读取私人 persona.md，也不展示完整系统提示。历史摘要不带偏好正文。
- 输入法组合期间的导航不应触发放弃草稿。复制被拒时可手动复制。回归使用合成输入与隔离浏览器，没有操作真实系统剪贴板。

## 使用与回退

1. 先切换 Standard，结束活动会话、关闭宿主并备份当前旧包及用户主目录 `.dsh-fusion-mode`（不要上传备份）。核对 `SHA256SUMS.txt` 中对应候选的 SHA-256。
2. 通过宿主正式插件管理入口选取匹配版本的 tgz，遵守原有权限与审批；如是包身份切换，先移除旧包，再安装新包。完整重启宿主，确认只启用一个 Fusion 插件。不要编辑引擎约束或绕过宿主兼容检查。
3. 在原生设置页“融合助手”创建独立助手，并在原生模式选择器中明确选择。旧 persona 文件由原加载路径只读保留；新助手只在明确保存时更新本地记录。若名册仍未刷新，关闭设置或刷新客户端，必要时重启宿主并新开会话。
4. 需要回退时先切回 Standard、结束会话、关闭宿主。通过正式管理入口移除当前包，装回此前备份中精确匹配的发行件并完整重启；不要删除助手数据。旧 1.3.0 不识别新的 assistants-v2 数据，回退时也应保留它们。

## 已知限制与安全边界

只支持上述固定三个宿主版本，接口指纹漂移时拒绝工作。新助手偏好只作用于 persona 前缀，不替换整体系统指令；保留宿主权限、工具、项目指令和运行时上下文。旧助手数据不会自动迁移到其他助手。设置页显式保存，超大请求拒绝；网络不确定时核对同一操作收据，不重复写入。强制刷新、宿主崩溃或 SPA 强制卸载不保证草稿恢复。不要在偏好文本中输入密钥或敏感个人信息；选择后的文本可能进入宿主真实模型请求。本文只描述隔离安装与组件回归，不声称完整 Desktop GUI、真实登录、系统剪贴板、真实模型、真实用户资料迁移或生产环境已验收。

更多详细行为、协议与精确构建步骤见 [README.zh.md](README.zh.md)。源文件、测试、构建脚本与三份许可证保留在本仓，官方宿主文件与测试运行数据不随代码分发。需自行从授权、原版宿主获得精确依赖。

## 构建与测试（隔离环境）

先将官方精确版本的 `@deepseek-ai` 包目录（或授权原版 Desktop 安装目录）自行准备至独立位置。生成新目录，不覆盖已有包：

```powershell
python -B host/generate.py --official-rc4 "<rc4-official-packages>" --official-rc5 "<rc5-official-packages>" --official-alpha "<alpha-official-packages>" --output "<fresh-bundles>"
python -B build.py --bundles "<fresh-bundles>" --output "<fresh-tgz-output>"
python -B build-npm.py --desktop-bundle "<fresh-bundles>/0.4.0-alpha.1" --output "<fresh-npm-source>"
# 在空白 npm 配置、缓存与 HOME 的离线隔离环境中运行：
npm pack "<fresh-npm-source>" --offline --ignore-scripts --pack-destination "<fresh-tgz-output>"
```

不要对真实 user profile 执行集成测试。创建空白的合成 HOME、TMP、DSH_HOME 等，指定独立 `FUSION_TEST_ROOT`，然后运行：

```powershell
node --test tests/backend.test.mjs tests/data-reliability.test.mjs tests/native-roster-view.test.mjs tests/receipt-client.test.mjs tests/prompt-view.test.mjs
```

另外保留原生 host、传输与浏览器 fixture；见脚本用法。测试输入应仅含合成数据、授权的精确官方依赖。本仓不自动执行 npm publish、GitHub release、推送、安装或更新宿主。旧版本的真实发行物、用户配置与日志不属于本仓。
