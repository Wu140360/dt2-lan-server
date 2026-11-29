#!/bin/sh
# 一键部署：解压后在本目录执行 ./install.sh
set -e
cd "$(dirname "$0")"

echo "==> 检查 docker"
command -v docker >/dev/null 2>&1 || { echo "需要先安装 Docker"; exit 1; }
if ! docker compose version >/dev/null 2>&1; then
  echo "需要 docker compose 插件（docker compose version 不可用）"; exit 1
fi

echo "==> 构建并启动"
docker compose up -d --build

PORT=$(grep -oE '"[0-9]+:[0-9]+"' docker-compose.yml | head -1 | cut -d: -f1 | tr -d '"')
echo "==> 完成，访问 http://<本机IP>:${PORT:-8650}/"
echo "    管理后台 /admin（首次启动会生成 admin/admin123，请登录后修改）"
echo "    数据保存在 ./data（存档、聊天记录、游戏包）"
