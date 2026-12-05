# 非遗小舞台场务服务

给展演场务提供日程候选、实际进退场、提示办理和对外场次公告。示例为虚构资料，时间字段均为 Unix 秒。Node.js 22 提供 HTTP 和 SQLite。用已锁定的 npm 依赖构建。

```sh
npm run build
npm start
npm test
npm run acceptance
```

默认监听 `127.0.0.1:4000`，可用 `HOST` 和 `PORT` 修改。正式数据库由 `STAGE_DB` 指定，默认 `var/stage.sqlite3`。初次读取 `STAGE_REGISTRY` 所指的 JSON 名录，未设时使用 `examples/registry.json`。已有数据库要求启动名录相同。通过 `STAGE_KEYS_JSON` 配置值守编号及各自至少 24 字符的独立随机密钥，不设时只有公开接口可用。部署在公网入口时由运行方提供 TLS。密钥只在请求头中传递，服务不需要第三方接口。

## 公开查询

- `GET /programme` 返回现行日程，可用 `revision` 查看旧版。
- `GET /notices?after=0&limit=20` 返回公告游标。接收方按序拉取。
- `GET /now` 返回现场或即将开始的场次状态。
- `GET /health` 验证存档已载入。

## 值守办理

值守头包含 `X-Stage-Actor` 与 `Authorization: Bearer <密钥>`。写入走 `POST /ops/commands`，请求体为 `{request, expected, type, target, args}`。请求编号由操作人员生成，同一人用完全相同的请求重试会得到原回执。不同请求使用最新期望修订；版本竞争失败后读取当前状态再办理。提交时刻取服务器时钟。候选、公开日程、现场状态和事件分别可查，命令落账和事件写入使用同一事务。

- 编排员用 `propose` 给出 `id,title,base,slots`，值班负责人用 `activate` 选定候选。舞台、入口、设备撤换、场务窗口都会核对。共享资源的相接预约使用半开时间区间，已经开门的场次锁定当时版本。
- 负责人用 `open` 引用当前日程与场次。入场人员在 `headcount` 记进出；数量不足或关门时的拒绝也有回执。暂停恢复后负责人可用 `reopen` 重新开放入口。
- 观众临时转场由原场入口 `relay` 立据：写明接收场次、人数与名额保留时刻，接收端据此留位但不计入在场。原场 `depart` 确认**真正离开**才计清出，接收场 `checkin` 确认**真正到达**才计入在场，两侧独立办理；同一请求编号重试只回放原回执，重复到达不二次入账。到达者可由原场 `transfer-return` 分批返回，名额逐次核减；未出发可 `transfer-cancel` 改主意留下。`transfer-expire` 在过了告知时刻后使承诺失效，原场 `end` 明确终止时未办结承诺一并失效。承诺仍有效时即使现场无人，`clear` 也会以 `transfer-open` 拒绝交出舞台。已到达接收场的人仍可按接收场 `headcount` 规则离开。`GET /ops/transfers?slot=` 查询在场、在路上、仍可返回、预留量与两种可用余量（实际在场口径 `sparePresent`、含预留承诺口径 `spareCommitted`），该板块也并入 `/ops/turn`。
- `check` 确认当前场次的人员、舞台、观众区及设备。`attest` 由内容负责人和操作员分别按冻结的节目版本与素材包留证，必要时可 `withdraw`。条件齐后使用 `start`。
- 操作员按各提示的前置和时点用 `cue` 处理。故障通过 `trouble` 和 `repair` 记录。关键提示未执行且对应设备发生故障时会暂停。修复记录后还要复验设备，才可以 `resume`。负责人可用 `hold` 主动暂停。
- `end` 区分正常办结和提前终止，进入清场。实际退场全部登记且达到清场最短时长后，可 `clear`。后续设备仍有实际拆装缓冲。场次交接通过 `handoff` 及另一班组的 `receive` 决定接收凭据。
- 观察员可用 `ack` 确认自己的公告游标。值守界面可通过 `/ops/overview`、`/ops/forecast`、`/ops/turn`、`/ops/candidate`、`/ops/events` 及 `/ops/receipts` 查询现场和对外进展。

`npm run acceptance` 使用真实 HTTP 和独立临时 SQLite，执行一份含两场的合成日程，沿开场、故障、暂停、修复、清场及服务重开复查记录。相关输入结构可参见 `examples/registry.json` 与 `tests/acceptance.ts`。
