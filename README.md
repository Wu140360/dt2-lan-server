# dt2-lan-server

把 Dead Trigger 2 离线 WebGL 版的“页面内假服务器”换成真正的本地服务器：账号注册登录、存档落在
服务器磁盘、游戏请求经 HTTP 转发。

```
浏览器 ──(net.js 桥接)──> POST /api/route ──> 服务器里的 game/server.js ──> data/saves/<账号>.json
```

> 状态：账号、存档、请求转发链路已通；游戏登录流程在 createUser 之后还有一步没走通（见“已知问题”），
> 需要继续调。

## 快速开始

```bash
# 需要 Node 18+；游戏目录默认 ../DeadTrigger2Offline/game，也可以用环境变量指定
DT2_GAME_DIR=/path/to/DeadTrigger2Offline/game node src/server.js 8650
```

打开 `http://127.0.0.1:8650/` → 注册/登录 → 进入游戏。账号管理页：`http://127.0.0.1:8650/account`。

Windows 上直接双击 `start.bat`（读取同目录 `game-dir.txt` 或默认路径）。

## 它做了什么

| 层 | 说明 |
|---|---|
| 账号 | `data/accounts.json`，密码用 scrypt + 每人随机盐；登录发 32 字节 token，30 天有效 |
| 会话 | `data/sessions.json`，`X-DT2-Token` 头 |
| 存档 | 每个账号一个 `data/saves/<账号>.json`，格式与浏览器 localStorage 完全一致，可直接导入导出 |
| 游戏 API | `POST /api/route` 把客户端已经解密的命令交给服务器上的 `game/server.js`（原离线服务端，逻辑一行没改） |
| 静态资源 | 游戏本体；`client/` 下的同名文件优先（用于覆盖 `net.js`、加登录页） |

`game/server.js` 是在 Node 的 VM 里跑的：`localStorage` 换成每账号的内存存储（400ms 防抖落盘），
`fetch('data/cloud/*.json')` 换成读磁盘（进程内缓存共享），其余代码原样运行。所以任务、藏身处、
制作、市场这些逻辑与离线版完全一致。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/register` | `{user, pass}` → `{token, user}` |
| POST | `/api/login` | `{user, pass}` → `{token, user}` |
| POST | `/api/logout` | 注销当前 token |
| GET | `/api/me` | 账号信息 + 存档摘要（金钱/金币/大小） |
| GET | `/api/save` | 下载存档 JSON |
| POST | `/api/save` | 上传/覆盖存档（body 为存档 JSON） |
| POST | `/api/reset` | 清空存档 |
| POST | `/api/route` | 游戏命令转发，`{url, host, method, query, json}` → `{status, body}` |

## 客户端改动（client/）

- `index.html`：在 `<head>` 里加一行 `<script src="gate.js"></script>`，其余不变。
- `net.js`：把 `window.DT2Offline.route(req)` 改成 `window.DT2Server.route(req)`，并追加一个
  桥接对象（把 `url/host/method/query/json` POST 到 `/api/route`，带 token）。
- `gate.js`：登录/注册浮层；成功后写 token 并刷新页面。

服务器启动时会优先返回 `client/` 下的同名文件，所以**不用把文件复制进游戏目录**；想离线单机玩，
把这三个文件拷进 `game/` 即可退回浏览器内假服务器（此时 `net.js` 需换回原版）。

## 调试

- `DT2_VERBOSE=1` 启动：每条 `/api/route` 都打印 `[route] 用户 命令 -> 状态`，批量命令会打印内容。
- 游戏地址加 `?netlog`：客户端每条请求都会回报 `[client] 命令 -> 状态 (字节数)`。
- `data/saves/*.json` 是明文，可直接看存档内容。

## 已知问题

1. **登录流程停在 createUser**（阻塞项）。客户端顺序是：

   ```
   getLinkedUsers → batchCommand(userExists × N 查重) → createUser →（到此为止）
   ```

   `createUser` 返回 200 且内容与离线版一致（`{"httpResult":...,"data":{"primaryKey":...}}`），
   但客户端之后不再发 `playerSetId` / `playerAuthenticate`，标题页弹“登录 Facebook 失败”。
   离线版（页面内假服务器）跑同一段 `game/server.js` 是能进藏身处的，说明差异不在服务器逻辑，
   而在传输层或客户端状态机。已排除：401（路由前已绑定最新用户）、JS 异常（`?netlog` 上报为空）、
   响应体格式、`?skiptutorial`、cookie/鉴权头。

   下一步建议：在客户端把 `net.js` 里 `FakeXHR.prototype.send` 的 `req.json` 与 `res.body` 全量
   落盘（`?netlog` 已能抓 cmd/状态，再补 body 即可），对比离线版同一时刻的调用栈；或者在
   `createUser` 的响应里补一个 `sid` 试一次（离线版没有，但可以验证客户端是否在等它）。
2. 尚未实现心跳/超时清理僵尸会话，长期运行需要自行定期清理 `data/sessions.json`。
3. 只做了 HTTP，没有 TLS；请只在局域网/本机使用。

## 目录

```
src/server.js    HTTP 服务 + API + 静态资源（含 client 覆盖）
src/shim.js      VM 加载 game/server.js，账号级实例与存档读写
src/accounts.js  注册/登录/会话
src/store.js     JSON 原子读写
client/          index.html / net.js / gate.js
public/          account.html 账号页
data/            运行时生成（accounts/sessions/saves）
```
