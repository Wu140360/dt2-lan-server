# dt2-lan-server

Dead Trigger 2 的**服务端后台**：客户端（H5 游戏包）通过 HTTP 连过来，服务器接管全部云端请求、
管账号和存档；游戏包不跟服务器绑在一起，由管理员在后台上传、挂载。

```
H5 包（任意静态托管）──net.js 桥接──> POST /api/route ──> 服务端 runtime/server.js ──> data/saves/<账号>.json
                                            ▲
                              管理后台 /admin ─┘（上传游戏包、发金币、重置存档）
```

## 1. 起服务

```bash
node src/server.js 8650        # 或 docker compose up -d --build
```

首次启动会自动创建管理员：`admin` / `admin123`（`DT2_ADMIN_USER` / `DT2_ADMIN_PASS` 可改），
**上线前务必改掉**。

- `/` 落地页：列出已挂载的游戏包，点进去就玩
- `/admin` 管理后台：管理员登录
- `/play/<id>/` 挂载出来的游戏

## 2. 管理后台

只有 `role=admin` 的账号能登录（玩家账号会被拒绝）。后台三块：

**游戏包**
- 选 `.zip` 上传 → 自动解包（`config.json` + `game_files/` 结构）→ 自动挂载
- 列表里可以「打开 / 卸载 / 挂载 / 删除」；卸载后 `/play/<id>/` 立刻 404
- 包落在 `data/packages/<id>/`，`data/packages/index.json` 记录元数据

**玩家**
- 列表：账号、注册时间、最近登录、金钱、金币、存档大小
- **+ 金币**：直接在服务端存档上加（客户端已经没有加金币入口）
- 存档：下载当前存档 / 重置

## 3. 客户端（H5 包）

服务器不再托管游戏，客户端是独立的一份包。包里的 `config.js` 决定后台地址：

```js
window.DT2_API = '';   // 同源留空；跨域填 http://192.168.3.100:8650
```

也可以在打开时用 `?api=http://192.168.3.100:8650`，会记到 localStorage。

`client/` 里的文件覆盖进包：

```
index.html   net.js   gate.js   config.js   display.js
```

- `net.js`：把 `DT2Offline.route` 换成 `DT2Server.route`（POST `/api/route`，带 `X-DT2-Token`）
- `gate.js`：登录/注册浮层
- `display.js`：分辨率/帧率面板（**已移除加金币按钮**）
- 包里不再有 `cheats.js`

打包：`python tools/make-client-package.py` → `dt2-client.zip`（会自动跳过 `cheats.js`）。

## 4. 服务端不需要游戏本体

`runtime/` 只有 `server.js` + `data/cloud/*.json`（1.6 MB），是游戏云端逻辑的副本；镜像不包含
任何游戏资源，`game/` 目录也不再需要。真实游戏资源只在客户端的包里。

## 4.1 接管范围

客户端发往官方域名的请求全部由服务器答复，`data/route.log` 会按「状态 主机 URL」去重记录每一条，
方便发现还没实现的接口。

| 目标 | 处理 |
|---|---|
| `api.madfingergames.com` 的命令 | `runtime/server.js` 的 50 多个 handler（成就/任务/藏身处/商店/世界图…） |
| 未知命令 | 返回 `{httpResult:{code:200},data:{}}` 并记日志，客户端不会报错 |
| 兑换码类命令（含 code/voucher/redeem/promo） | 查 `data/codes.json`，校验、发奖、防重复 |
| `deadtrigger2-fb.ssl.hwcdn.net/iap/products/*.html` | 现场生成商品页（名称 + 价格 + SKU），不再 404 |
| 其他 CDN 资源 | 200 空响应，避免商店/新闻界面卡住 |
| `graph.facebook.com` | 伪造成 Survivor 用户 |
| `*.cloud.unity3d.com` | `{}`（Unity 统计/配置） |
| 其余主机 | 200 空响应（不再有 404） |

**兑换码**在后台「兑换码」卡片里管理：填码、金币、金钱即可。物品奖励需要手改
`data/codes.json` 的 `items` 字段（`{"id":"Weapon.MP5","count":1}`）。兑换过的码按账号记录，一次性码重复兑换会返回 409。

## 5. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/register` `/api/login` | 玩家账号 |
| GET | `/api/me` | 账号 + 存档摘要 |
| GET/POST | `/api/save` | 下载 / 上传自己的存档 |
| POST | `/api/reset` | 清空自己的存档 |
| POST | `/api/route` | 客户端命令转发 |
| POST | `/api/admin/login` | 管理员登录（非 admin 拒绝） |
| GET | `/api/admin/overview` | 玩家 + 游戏包 |
| POST | `/api/admin/gold` | `{user, amount}` 加金币 |
| POST | `/api/admin/player/reset` | 重置某玩家存档 |
| GET | `/api/admin/player/save?user=` | 下载某玩家存档 |
| POST | `/api/admin/packages` | 原始 zip 包体 + `X-Package-Name` 头 |
| POST | `/api/admin/packages/mount` `/unmount` | `{id}` |
| DELETE | `/api/admin/packages?id=` | 删除 |
| GET/POST/DELETE | `/api/admin/codes` | 兑换码列表 / 新建更新 / 删除（`?code=`） |

## 6. Docker

```bash
docker compose up -d --build
```

镜像基于 `node:22-alpine`，只拷 `src/ public/ runtime/`；`data/` 挂载到宿主机持久化。
`.dockerignore` 排除了 `client/ tools/ data/`，构建上下文 2 MB 左右。

飞牛 NAS 实测（192.168.3.100）：

```
/vol1/docker/dt2-lan-server/
  src/ public/ runtime/ Dockerfile docker-compose.yml
  data/                    账号、存档、游戏包
容器 dt2-lan-server，端口 8650，restart: unless-stopped
```

## 7. 已知问题

- 没有 TLS，只适合局域网；跨公网请套 nginx/caddy。
- 会话不主动清理，`data/sessions.json` 会慢慢变大。
- 上传大包（500 MB）时后台会等解包完成才返回，期间进度条停在 100%。

## 目录

```
src/server.js     HTTP + 玩家 API + 管理 API + /play 静态
src/shim.js       沙箱加载 runtime/server.js，按账号隔离，含 addGold
src/accounts.js   账号/角色/会话
src/packages.js   游戏包安装、挂载、解析
src/zip.js        无依赖 zip 解包（流式）
public/admin.html 管理后台
public/account.html 玩家自助页
client/           覆盖进 H5 包的客户端文件
runtime/          服务端需要的游戏逻辑副本（server.js + data/cloud）
```
