# 🃏 翻翻乐 (Memory Flip)

记忆翻牌游戏。Node.js + Socket.IO 实时对战,服务端维护牌局状态与配对判定。

## 技术栈
- Node.js + Express + Socket.IO
- 原生前端(零构建)

## 运行
```bash
npm install
node server.js    # 默认监听 0.0.0.0:3300
```

## 目录
| 路径 | 说明 |
|---|---|
| `server.js` | Socket.IO 服务与房间逻辑 |
| `public/` | 前端页面与静态资源 |

## 部署
systemd 托管,端口 3300;经 Caddy 反代暴露在 `/memory/`(WebSocket 透传)。
