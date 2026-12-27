# Веб-интерфейс DeFormer

Запуск из корня репозитория:

    .venv/bin/python webui/server.py

Интерфейс откроется на http://127.0.0.1:7860. Песни и дорожки лежат в `data/webui/`.

Установка с нуля:

    python3.10 -m venv .venv
    .venv/bin/python -m pip install -e . fastapi uvicorn python-multipart pytest
    curl -L --create-dirs -o checkpoints/deformer_s.pt https://huggingface.co/facebook/DeFormer/resolve/main/deformer_s.pt

Другая модель: `DEFORMER_CKPT=checkpoints/deformer_m.pt`. Другой порт: `PORT=8000`.

`lean.py` считает attention и дорожки порциями, чтобы модель помещалась в память Mac. Совпадение с
исходным `forward` проверяет `.venv/bin/python -m pytest webui/test_lean.py`.

## Разработка интерфейса

Исходники лежат в `frontend/` (React, Vite, Tailwind, shadcn/ui), сборка попадает в `static/`:

    cd webui/frontend
    npm install
    npm run dev      # при запущенном server.py
    npm run build
