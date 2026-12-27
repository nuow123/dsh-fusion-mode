# Fusion 提示词缓存：本地生成链回归

这个检查回答的是**同一模型和配置下，本地到底改了哪部分请求**，不是“服务端命中了多少 token”。不需要模型密钥，不发送网络请求，不接触真实助手记录、persona.md、会话或用户安装配置。不要用真实提示词运行此夹具。

## 在隔离环境复验

准备已有的三个 DSH 运行时副本（其中包含 node_modules）、Node 24 与可读的 Git 基线对象。使用真实 Desktop 安装路径时只读取其 runtime.json 和 app.asar 中指定的程序模块，不启动 Desktop。以下为路径占位示例，从项目根目录执行：

~~~powershell
python -B tests/cache-probe.py --node "D:\lab\node.exe" --runtime "D:\lab\host4" --runtime "D:\lab\host5" --runtime "D:\lab\qa-alpha" --desktop "D:\lab\Desktop" --out "D:\lab\cache-report-new.json"
~~~

--runtime 可重复；支持 0.3.0-rc.4、0.3.0-rc.5 和 0.4.0-alpha.1。不传 --desktop 时不会对照安装包，不得声称已执行 ASAR 对照。--out 必须是新文件；不传时在标准输出返回 JSON。不要将宿主数据库、认证文件、个人项目或真实会话作为输入。

基线是 v2.1.2 提交 0343e5491cf92beef0c5c9ed2e32f5d11474696d。脚本从 Git 对象及当前工作树各复制一小组白名单代码文件，分别运行同一组断言，并比较所有合成请求指纹和指标。测试只运行指定宿主的正式程序集。内存会话、固定模型选择、两个无副作用的示例 schema、项目约束样本、UTC 测试时钟和供应商 SSE 响应为夹具；todo_write 工具、原生工具次序、系统段准入、会话投影、时间上下文、AgentLoop、Messages 适配器和用量解析是真实 DSH 模块。候选的裸宿主模块导入解析到所选运行时，不对实现打补丁，也不代表插件管理器安装验收。

## 读结果

- 每个宿主、每一侧 14 个独立合成会话、28 个请求。覆盖固定输入重放、改显示名和注册令牌、工具注册顺序变化、短/长间隔、同轮真实 todo_write 结果、偏好追加与替换、模型改变、工具 schema 和权限收紧、跨会话隔离，以及原生会话中一次显式历史替换。显式替换使用固定测试摘要，不是自动压缩或在线摘要模型验收。
- comparisons 分开记录控制字段、system、tools、messages 以及完整 JSON。systemCommonUtf8Bytes 是系统字符串的相同 UTF-8 前缀；toolsCommonJsonBytes 是工具声明 JSON 的相同字节数；firstDifferentMessage/Block 从 0 开始。完整 HTTP body 字段的 JSON 排列**不是**供应商内部模板/分词顺序。这些值不能换算成实际命中量或费用。
- mockUsageOnly 与 sameBodiesWithDifferentMockUsage 的数值由测试主动注入，不能当作实际使用量。真实适配器分别接收 input_tokens、output_tokens、cache_read_input_tokens、cache_creation_input_tokens。输入、输出、读缓存、写缓存是不同字段；单个步骤和会话累计也不同。原始响应未带缓存读数时，测试保留 null；token-meter 累计对未提供的缓存分项按零加总。
- 在本夹具中，5 秒变为 1 小时后，宿主在**本轮用户消息的末尾**追加时间快照，不改历史、系统或工具。随后出现的工具调用与结果是新增输入，不代表原有前缀失效。mock SSE 可以让完全相同的请求产生不同的缓存读数，这只证明客户端字节和供应商计量需要分开观察。
- 如果真实图表仍出现 512 或 0，应区分同一供应商、模型、账号/路由与请求位置，对照**获授权的、脱敏的**请求级用量和是否发生工具、模型、规则或历史变化。缺少服务端证据时不能断言 TTL、节点迁移、计费错误或节省；不要保活或把生产提示词、对话、工具输出/密钥写进诊断日志。
