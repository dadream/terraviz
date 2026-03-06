#!/bin/bash
set -e

# 1. 启动服务 (后台运行)
./vicrepo-lite &
SERVER_PID=$!

echo "Server started with PID $SERVER_PID. Waiting for warmup..."
sleep 2

# 2. 测试 Health Check
echo "Testing Health Check..."
curl -v http://localhost:8080/health

# 3. 测试 Blob 读取 (使用 PoC 0.1 中发现的 Key)
# Key [0]: (264241152, 268435456, 268435456)
echo "Testing Blob Fetch..."
# 404 检查
HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:8080/api/v1/dataset/ps/terrain/blob?i=264241152&j=268435456&k=268435456&layer=data")

if [ "$HTTP_CODE" == "200" ]; then
    echo "✅ Success: Got 200 OK for valid blob."
else
    echo "❌ Failed: Got $HTTP_CODE"
    kill $SERVER_PID
    exit 1
fi

echo "Testing Meta Fetch..."
HTTP_CODE2=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:8080/api/v1/dataset/ps/terrain-meta")
if [ "$HTTP_CODE2" == "200" ] || [ "$HTTP_CODE2" == "404" ]; then
    echo "✅ Success: Metadata endpoint routing is alive ($HTTP_CODE2)."
else
    echo "❌ Failed: Got $HTTP_CODE2"
    kill $SERVER_PID
    exit 1
fi

# 4. 清理
kill $SERVER_PID
echo "Test Finished."
