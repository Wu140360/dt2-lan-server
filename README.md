# dt2-lan-server

Dead Trigger 2 的 **H5 游戏包当客户端，这台服务器当后台**：服务器接管客户端的全部云端请求，
提供账号注册登录和存档管理。

```
H5 包（浏览器）──net.js 桥接──> POST /api/route ──> 服务器里的 game/server.js ──> data/saves/<账号>.json
```

游戏本体（任务、藏身处、制作、商店）的逻辑仍然用原离线版 `game/server.js`，只是从“跑在页面里、
存 localStorage”改成“跑在服务器上、按账号存档”。客户端不需要改游戏逻辑，只加一层转发和登录页。

## 1. 起后台

```bash
node src/server.js 8650
# 游戏目录默认 ../DeadTrigger2Offline/game，可用 DT2_GAME_DIR 指定
# Windows 双击 start.bat
```

- 账号页：`http://127.0.0.1:8650/account`（存档下载/导入/重置/退出）
- 服务器同时也能直接托管游戏（`http://127.0.0.1:8650/`），适合本机一把梭。

## 1.1 Docker 部署（NAS / 服务器）

目录结构（容器只挂两个卷，镜像本身不到 60 MB）：

```
dt2-lan-server/
  Dockerfile  docker-compose.yml  package.json  src/  client/  public/
  game/       # 游戏本体（只读挂载到 /game）
  data/       # 账号与存档（挂载到 /app/data，备份这个目录即可）
```

```bash
docker compose up -d --build
docker compose logs -f            # 看 [route] 日志
```

`docker-compose.yml` 已经把 `game/` 只读挂进容器、`data/` 持久化；`build: .` 用 `.dockerignore`
排除了 `game/` 和 `data/`，构建上下文很小，重建镜像不会把 1 GB 的游戏重新打包。

飞牛 NAS 上的实际部署（已验证）：

```
/vol1/docker/dt2-lan-server/     docker compose 项目目录
  data/saves/nasuser.json        存档落在宿主机，容器重建不丢
容器：dt2-lan-server，端口 8650，restart: unless-stopped
访问：http://192.168.3.100:8650/
```

## 2. 让 H5 包连到这台服务器

包里的 `config.js` 决定后台地址：

```js
// client/config.js
window.DT2_API = 'http://192.168.1.10:8650';   // 后台地址，结尾不要带 /
```

- **同源部署**（服务器托管游戏 / 平台把包和 API 放同一个域名）：留空 `''` 即可。
- **跨域部署**（包放在静态托管、GitHub Pages、游戏平台，后台在另一台机器）：填后台地址。
  服务器已开启 CORS（`Access-Control-Allow-Origin` 回显来源、允许 `X-DT2-Token` 头、处理 OPTIONS）。

把 `client/` 里的四个文件覆盖进包：

```
game/index.html    多两行：<script src="config.js"> <script src="gate.js">
game/net.js        把 DT2Offline.route 换成 DT2Server.route（POST /api/route）
game/gate.js       登录/注册浮层
game/config.js     后台地址
```

服务器托管时会自动用 `client/` 覆盖同名文件，**不用手工拷贝**；只有把包放到别处托管时才需要覆盖。

## 3. 客户端请求是怎么被接管的

原来的 `net.js` 用从 RNG 日志里还原的 3DES 密钥把请求解密，然后交给页面里的 `DT2Offline.route`。
现在只改最后一步：把**已解密的命令**连同 `url/host/method/query` POST 到 `/api/route`，
带 `X-DT2-Token` 头；服务器把命令交给沙箱里的 `game/server.js`，返回同样的 JSON。

服务器侧 `src/shim.js`：

- `localStorage` → 每账号的内存存储，400ms 防抖写 `data/saves/<账号>.json`（格式与浏览器完全一致）
- `fetch('data/cloud/*.json')` → 读游戏目录，进程内缓存共享
- `location.search` → 透传页面查询串，`?skiptutorial` 仍然有效
- 首次 `getLinkedUsers` 时**预建并绑定账号**，客户端直接走 `playerAuthenticate`，不必自己 createUser

## 4. 账号与存档

| 内容 | 位置 |
|---|---|
| 账号（scrypt 哈希 + 盐） | `data/accounts.json` |
| 会话（32 字节 token，30 天） | `data/sessions.json` |
| 存档（每账号一个） | `data/saves/<账号>.json` |

存档就是离线版 `localStorage` 的那一份 JSON，可以直接和浏览器里的存档互相导入导出。

## 5. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/register` | `{user, pass}` → `{token, user}` |
| POST | `/api/login` | `{user, pass}` → `{token, user}` |
| POST | `/api/logout` | 注销 |
| GET | `/api/me` | 账号信息 + 存档摘要 |
| GET | `/api/save` | 下载存档 |
| POST | `/api/save` | 上传/覆盖存档 |
| POST | `/api/reset` | 清空存档 |
| POST | `/api/route` | 游戏命令转发 `{url, host, method, query, search, json}` → `{status, body}` |

## 6. 实测

- 注册 → 登录 → 标题页 → 开始游戏 → 藏身处，全流程走通
  （`playerAuthenticate` → `playerSetId` → `playerSynchro` → `worldGet` 均 200）
- 存档落盘：`data/saves/survivor.json` 里能看到 user / sessions / links(DeviceID, FacebookID)
- 跨域：`OPTIONS /api/route` 返回 204 + 允许头，`POST /api/login` 回显 Origin

## 7. 调试

- `DT2_VERBOSE=1 node src/server.js`：打印每条命令、批量命令内容、账号命令参数
- 页面加 `?netlog`：客户端把每条请求的结果和 JS 错误回报到 `[client]` 日志

## 8. 已知问题

- 商店页（`deadtrigger2-fb.ssl.hwcdn.net/iap/...`）仍然 404，和离线版一致，不影响游戏。
- 没有 TLS，只在局域网/本机使用；跨公网请自己套 nginx/caddy。
- 会话不主动清理，`data/sessions.json` 会慢慢变大，可定期删除。

## 目录

```
src/server.js    HTTP + API + 静态资源（client/ 优先）
src/shim.js      沙箱加载 game/server.js、账号级实例、存档、预绑定
src/accounts.js  注册/登录/会话
src/store.js     JSON 原子读写
client/          index.html / net.js / gate.js / config.js（覆盖进 H5 包）
public/          account.html 账号页
data/            运行时生成
```
