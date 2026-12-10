# Cycle Planner

一个本地优先的计划网页工具，用来记录任意周期内的焦点、早中晚安排和周期复盘；想法与计划按独立截止日期全局收纳，不绑定当前周期。也支持用「宏观版」管理 15-180 天的阶段规划。

## 使用

直接用浏览器打开 `index.html`，或在目录里启动静态服务：

```powershell
python -m http.server 4173 --bind 127.0.0.1
```

然后访问 `http://127.0.0.1:4173/`。

## 数据存储

默认数据保存在浏览器 `localStorage` 中。打开「同步设置」并输入同步口令后，可以拉取或上传计划。Worker 只读写 `qiutao20/private_data` 仓库 `main` 分支的 `weekly-planner-data.json`。

登录会话有效期为 8 小时，可以在同步设置里立即退出。退出后浏览器仍保留本地计划副本，借用电脑时请使用无痕窗口，用完后关闭窗口。升级时会清除页面以前保存的 GitHub Token，保留本地计划以及默认同步目标的同步记录。

### 部署同步后端

前端通过 `https://daily-api.qiutao20.online` 请求 Worker。用管理 `qiutao20.online` 的 Cloudflare 账号执行以下命令，当前目录为 `daily_program/worker`：

```powershell
npx.cmd --yes wrangler@4 login
npx.cmd --yes wrangler@4 deploy
npx.cmd --yes wrangler@4 secret put GITHUB_TOKEN
npx.cmd --yes wrangler@4 secret put PLANNER_PASSWORD
```

命令提示输入时，分别输入仅授权给 `private_data`、拥有 Contents 读取和写入权限的 GitHub fine-grained Token，以及 8 至 256 字符的独立口令。两个值也可以在 Worker 的 **Settings → Variables and Secrets** 中以 Secret 类型添加。Worker 使用 SQLite Durable Object 管理会话和登录尝试次数，可以部署在 Workers Free。配置好两个 Secret 后再发布前端。

更换 `PLANNER_PASSWORD` 后，旧登录会话失效，设备需要重新登录。

同步逻辑参考 `qiutao20/revise_tool`：本地优先保存，手动拉取/推送，支持自动拉取和修改后防抖自动推送，并用 GitHub Contents API 的 `sha` 检查降低误覆盖风险。


## 自动同步状态

未登录时修改计划会保存到当前浏览器。存在待同步修改时，页面顶部会显示登录提醒，可直接进入同步设置。

页面顶部显示同步状态。新浏览器第一次登录时会自动拉取远端计划。冲突、权限或网络异常会持续显示提示，可进入同步设置处理。网络和服务器临时故障会按 6–60 秒间隔重试；恢复联网、回到页面或每隔 3 分钟也会检查自动同步。同步期间的编辑会保留为待推送修改并排队上传。支持三方合并：以上次同步成功的数据为基准，自动合并不同格子、不同字段的修改。计划、想法、笔记按 ID 合并；同一字段的不同修改及删除与修改冲突需要逐项选择本地、远端或手动编辑。浏览器已保存本地计划且没有同步基准时，若两端数据不同，需要选择以哪份数据为起点。基准与待处理冲突按远端目标保存在浏览器本地，刷新后可继续处理。处理期间改变的冲突内容会要求重新确认。


合并逻辑与同步流程的回归验证：`node sync-merge.test.js`。测试使用模拟数据与模拟请求，不访问私有仓库。


## 调整计划格子高度

周期版的早、中、晚各有一个格子，原来的上下半格内容按顺序换行显示。编辑后，合并文本会保存在同日期、同时段的上半格，假期版仍可编辑上下半格。

周期版格子默认高 96px。拖动输入框底部的横向手柄调整高度，手机支持触摸拖动。双击手柄恢复默认高度，聚焦后可用上下方向键微调、Home 恢复默认。高度在 48–480px 内保存在当前浏览器，刷新后仍然保留。尺寸不参与云同步。
