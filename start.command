#!/bin/bash
# 《經典電影：聽聲辨影》Mac 一鍵啟動腳本（100% 離線可用）
cd "$(dirname "$0")"

PORT=8765
echo "=========================================="
echo "  經典電影：聽聲辨影｜尾牙互動遊戲伺服器"
echo "=========================================="
echo "本機網址：http://localhost:${PORT}/"
echo "請勿關閉此終端機視窗，活動結束後按 Ctrl+C 即可關閉。"
echo ""

# 延遲 1 秒自動開啟瀏覽器入口頁
(sleep 1 && open "http://localhost:${PORT}/index.html") &

python3 -m http.server ${PORT}
