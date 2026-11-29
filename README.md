# dt2-lan-server

Dead Trigger 2 的**本地服务端**：H5 客户端通过 `POST /api/route` 把云端请求交给这里的
`runtime/server.js` 处理，账号、存档、藏身处、聊天全部落在本机 `data/`。

```
H5 包 ──net.js 桥接──> POST /api/route ──> runtime/server.js ──> data/saves/<账号>.json
                                            │
                              管理后台 /admin ┘  上传游戏包 / 发金币 / 调试工具
```

## 目录

```
src/                     宿主服务（Node）
  server.js                启动 + 路由分发（只做分发，不含业务）
  http-util.js             CORS / JSON / 请求体 / 静态文件
  guards.js                玩家、管理员鉴权
  routes/pages.js          /  /account  /admin  /play/<包>
  routes/player.js         注册 / 登录 / 存档
  routes/game.js           /api/route（游戏桥）、/api/client-log
  routes/admin.js          /api/admin/*（含调试接口）
  shim.js                  sandbox 实例、存档读写、聊天存储、管理辅助
  accounts.js packages.js store.js zip.js

runtime/parts/*.js       游戏协议逻辑（16 个模块，按编号拼接）
runtime/server.js        由 parts 生成的产物，勿手改
tools/build-runtime.js   拼接脚本（npm run build）

public/                  管理后台 / 玩家入口 / 存档页
client/                  注入到游戏页的桥接脚本（net.js / gate.js ...）
```

`runtime/server.js` 是**生成文件**：改逻辑请改 `runtime/parts/*.js`，然后：

```bash
npm run build      # 等价于 node tools/build-runtime.js
```

## 起服务

```bash
node src/server.js 8650        # 或 docker compose up -d --build
```

首次启动会创建管理员 `admin/admin123`（`DT2_ADMIN_USER` / `DT2_ADMIN_PASS` 可改），**上线前务必改掉**。

| 地址 | 用途 |
|---|---|
| `/` | 玩家入口：登录/注册 → 进入游戏 |
| `/account` | 账号与存档（下载 / 上传 / 重置） |
| `/admin` | 管理后台（玩家页与它完全分开） |
| `/play/<id>/` | 挂载出来的游戏包 |

## 管理后台

- **游戏包**：上传 zip → 自动解包 → 挂载 / 卸载 / 删除
- **兑换码**：`{gold, money, once, items}`
- **玩家**：发金币、重置存档、下载存档、模拟登录
- **调试工具**
  - 聊天记录：按频道读取 / 清空；存储上限 `maxCount`（条数）、`maxDays`（天数）、`pageSize`（每次下发）
  - 发放道具：`账号 + ItemID + 数量 + 等级`
  - 工位等级：`账号 + 工位 + 等级`
  - 日志：`client.log`（客户端上报）/ `route.log`（游戏命令）
  - 追踪开关：打开后每条命令打到容器日志

## 聊天存储

`data/chat/<房间>.json`，房间由客户端 `prodId` 决定（`dt2` 世界 / `dt2Chinese` 中文）。
保留策略在 `data/chat/config.json`，可在后台「调试工具 → 存储上限」调整。

## 开发流程（重要）

**main 只放验证过的代码。**

1. 新功能 / 试验性改动 → 推到 `dev` 分支
2. 部署到测试容器，实际跑通（进游戏验证、看日志）
3. 确认无回归后合并到 `main`

```bash
git checkout dev          # 从这里开始改
npm run build
git push origin dev
# 实测 OK 之后
git checkout main && git merge --ff-only dev && git push origin main
```

## 常见问题

- **改了 `runtime/parts` 没生效**：忘了 `npm run build`（Docker 构建会自动跑）
- **游戏里某功能没反应**：先看后台「调试工具 → 日志」，客户端报错会进 `client.log`
- **存档异常**：后台可下载存档 JSON 直接核对，或「重置存档」重新开始

## 一键部署

Release 里挂着 `dt2-lan-server.tar.gz`（源码 + Dockerfile + compose），解压即用：

```bash
tar xzf dt2-lan-server.tar.gz
cd dt2-lan-server
docker compose up -d --build      # 或 ./install.sh
```

数据都在 `./data`（存档、聊天记录、上传的游戏包），备份这个目录就够了。

发版：推 `v*` 标签，或手动 Run workflow（`.github/workflows/release.yml`），
构建时会先 `npm run build` 生成 `runtime/server.js`，再打包上传 Release。
