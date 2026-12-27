# 2.3.0：离线复验

计划在 Windows 运行，测试使用 Python 3.12+（本次 3.14）及宿主 Node v24.22.3。仅使用已有的官方软件、安装件与独立临时工作目录。不要填入真实用户 profile、生产数据或个人 persona 路径；不要用现有目录作输出。`SHA256SUMS.txt` 以本次交付目录为准，源码根同名文件记录这次本地交付的双包摘要，不代表网络发布。

1. 准备独立实验根目录 `$stage`。其 `host4/node_modules`、`host5/node_modules` 分别是两个 Harness 官方样本。Desktop 需包含实际的持久化和原生依赖，若旧缓存不完整，使用本机原版程序读取静态资源（不运行 Electron、不联网、不安装）。只从原始 ASAR 及它标记的 unpacked 子树按文件摘要提取：
```powershell
python -B tests/candidate-desktop-sample.py --desktop $desktop --out "$stage/qa-alpha"
```
另用 Desktop 0.4.0-rc.1 执行同一提取命令，输出到 `$stage/qa-rc1`，兼容测试会自动覆盖第四个样本。

2. 从源码根运行。令 `$node` 为已核验的宿主 node.exe，`$npmCli` 为现有 npm 的 bin/npm-cli.js，`$pnpm` 为宿主自带 pnpm.cjs，`$old` 为原版 2.1.2 含 GitHub 和 Desktop-npm 的发行目录；$previous220 指保留的原版 2.2.0 双包目录（不是第二轮 UI 测试包）。其他输出均须新建。构建脚本核对三套样本、两次构建并对比每个归档成员。npm pack 不连接注册表、不执行生命周期脚本：
```powershell
python -B tests/build-candidate.py --stage $stage --node $node --npm-cli $npmCli --out $build
python -B tests/candidate-matrix.py --stage $stage --node $node --pnpm $pnpm --old $old --packages "$build/1/packages" --out $matrix
# 在另一个全新输出目录中，测试相邻版本 2.2.0 → 2.3.0 → 2.2.0（同身份、四个宿主）
python -B tests/candidate-matrix.py --stage $stage --node $node --pnpm $pnpm --previous-portable $previous220 --packages "$build/1/packages" --out $portableMatrix
python -B tests/compat-run.py --stage $stage --node $node --output $compat
python -B tests/cache-probe.py --node $node --runtime "$stage/host4" --runtime "$stage/host5" --runtime "$stage/qa-alpha" --desktop $desktop --out $cacheJson
```
3. 六组矩阵以正式插件管理器加载候选 tgz。三个 @local 和 Desktop npm 组实跑原位升级及恢复旧包。两个 Harness 不接受 2.1.2 的 npm 身份，测试只冷装/移除 2.3.0，不豁免旧版本。原生浏览器集成使用独立 headless Chrome，真实宿主设置组件/键盘交互还可用独立 Edge 复验（须有独立空输出）：
```powershell
& $node tests/frontend-usability.browser.mjs "$stage/host4/node_modules/@deepseek-ai" '0.3.0-rc.4' $edge $newEvidence
```
另两版分别改为 host5 / 0.3.0-rc.5、qa-alpha / 0.4.0-alpha.1。不要禁用浏览器沙箱或 CSP 来让测试通过。隔离帐户下无可用图形进程时报告未验；测试不需要真实登录或供应商模型。
4. 功能、传输与回执（独立 HOME；FUSION_TEST_ROOT 指已创建的空测试目录）：
```powershell
& $node --test tests/backend.test.mjs tests/data-reliability.test.mjs tests/native-roster-view.test.mjs tests/prompt-view.test.mjs tests/receipt-client.test.mjs tests/semantic-styles.test.mjs
& $node tests/client-transport.test.mjs host/client-wrapper.js fixed
python -B tests/run-protected-transport.py --rc4-modules "$stage/host4/node_modules" --rc5-modules "$stage/host5/node_modules" --alpha-modules "$stage/qa-alpha/node_modules" --bundles "$build/1/bundles" --node $node --out $newTransport
& $node tests/receipt-transport.mjs "$build/1/npm-source" "$stage/qa-alpha/node_modules/@deepseek-ai" $newHome $receiptJson
```
断线回执会用真实 adapter.apply、registry、SystemPrompt 和 owner 载体。容量基准也走该入口；`smoke` 仅检验一次小样本功能，不可用来推断性能或供应商缓存。要逐成员校验 2.3.0 的归档，在源码根运行 `python -B tests/verify-release.py --current "$build/1/packages" --previous $previousUI --output $newAuditJson`；$previousUI 是第二轮验收所留的两包目录，脚本独立核对其固定摘要。当前状态见本次交付的《Fusion-2.3.0-本地验收.md》；侧栏组件复验见 tests/sidebar-acceptance.md。