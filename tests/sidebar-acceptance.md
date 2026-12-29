# 融合助手侧栏 / 设置页：离线复验

入口是 DSH 左侧栏「新会话」下方的「融合助手」。收起时显示同名图标，Enter 可打开同一个设置区；原「设置 → 融合助手」保留。只改插件界面，不切换会话或改变模式、权限、个人设置。宿主没有经过授权的原生设置壳、没有合适的 root 插槽或有其他插件占据同名位置时，不创建替代入口。

复验只使用经过摘要核对的官方静态样本、全新临时目录和合成记录。不要填入真实 DSH 或浏览器 profile。先按 candidate-guide.md 离线构建出两种身份的 2.3.0 本地包。下列命令里的 `$node` 是 v24.22.3，`$edge` 是已安装的 Edge 可执行文件；路径均使用完整绝对路径。输出目录必须不存在。

```powershell
& $node --test tests/sidebar-entry.test.mjs tests/native-roster-view.test.mjs tests/receipt-client.test.mjs
& $node tests/client-transport.test.mjs host/client-wrapper.js fixed
& $node tests/frontend-usability.browser.mjs "$stage/host4/node_modules/@deepseek-ai" '0.3.0-rc.4' $edge $freshOut "$build/1/bundles/0.3.0-rc.4"
```

最后一项参数指向刚构建的解包内容；换成 `$build/1/npm-source` 测 npm 身份，省略该参数则运行原有 50 项设置面板回归。其他静态样本是 host5 / 0.3.0-rc.5、qa-alpha / 0.4.0-alpha.1、qa-rc1 / 0.4.0-rc.1。rc.1 是额外界面样本，使用可移植的 alpha 构建目录或 npm-source；不代表验证了整个版本范围。

侧栏模式加载原版 Sidebar、Settings、React、SlotCore、主题和基础组件。注册的实际 SidebarRoot/SettingsRoot/SettingsPanel 在本地浏览器运行；远程服务、Cordis 生命周期、store adapter、部分插槽装配与数据为隔离替身，不是完整 Electron。浏览器自己分配调试端口，测试只读其独占数据目录的 DevToolsActivePort 并核验端点。没有该文件或沙箱不能启动时应记录为未验，不降低浏览器安全设置。

每个结果含 result.json（版本、来源文件摘要、断言、请求类型、截图摘要、退出结果）。截图只包含合成界面，不需要登录、密钥或真实对话。

## 2.3.0：沿用第二轮的固定浏览器四宿主回归

先按 candidate-guide.md 用新目录生成双身份两次可重复构建。用**完整路径**，不要使用 Windows 8.3 的短路径、现有 DSH profile 或个人浏览器目录。Windows 样本锁定 **Edge 159.0.4402.78** 的启动器和引擎 DLL SHA-256，且每次用新资料，核对实际 CDP product。升级浏览器要重新核验来源与摘要，不要删除检查。一次只运行一组以减少启动抖动。

~~~powershell
python -B tests/sidebar-matrix.test.py -v
python -B tests/sidebar-matrix.py --stage $stage --build $build --node $node --browser $edge --out $newMatrix
~~~

`matrix.json` 列出全部 4×2 样本。每组 34 项，覆盖侧栏入口、折叠、焦点进入和归还、离页默认保留草稿、真实浏览器 beforeunload 取消、干净页面重载、只写一次；125%、150%、200% 的 CSS 视口和 PNG 物理像素一起检查。这里的比例是浏览器渲染，不代表 Windows 全局缩放、读屏或完整 Electron 窗口。每组的 PNG、`result.json` 及断言清单在它自己的目录。输入或测试器错误、浏览器发现/启动失败、进入页面后的界面失败和已通过的断言分栏记录。不要在原目录重跑、用他人的调试端口、放宽 CSP 或关闭沙箱。

六个历史红测的复验：用完全隔离的 HOME、USERPROFILE、DSH_HOME、APPDATA、TEMP 及 FUSION_TEST_ROOT，运行 candidate-guide.md 中六组 Node 测试，然后跑 `tests/compat-run.py`。六组默认使用 Python 生成双身份包的内存投影（如需指定 Python，设置 `FUSION_TEST_PYTHON`）。旧参考仍逐字核验 2.1.2，只有已发布的两处身份文字差异获准。实际 2.3.0 的前缀在原生注册名册、受保护的设置目录和组装后的段中逐字比较，不再把旧 YAML 当作安装入口。
