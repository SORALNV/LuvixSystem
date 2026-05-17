#!/usr/bin/env python3
import json
import os
import sys
import urllib.error
import urllib.request


def load_dotenv(path: str) -> None:
    try:
        with open(path, "r", encoding="utf-8") as handle:
            for raw_line in handle:
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                key = key.strip()
                if not key or key in os.environ:
                    continue
                os.environ[key] = value.strip()
    except FileNotFoundError:
        return


load_dotenv(os.getenv("LUVIX_ENV_FILE", "/home/jetson/LuvixSystem/.env"))

BASE_URL = os.getenv("OPENCLAW_BASE_URL", "https://integrate.api.nvidia.com/v1").rstrip("/")
MODEL_ID = os.getenv("NVIDIA_MODEL_ID", "nvidia/nvidia-nemotron-nano-9b-v2")
API_KEY = os.getenv("NVIDIA_API_KEY", "").strip()


def main() -> int:
    if not API_KEY:
        print("NVIDIA_API_KEY is not set.", file=sys.stderr)
        return 1

    payload = {
        "model": MODEL_ID,
        "messages": [
            {
                "role": "system",
                "content": "/no_think\nYou are a concise setup smoke test. Reply with a short confirmation.",
            },
            {
                "role": "user",
                "content": "Reply with OK and the model id.",
            },
        ],
        "temperature": 0.2,
        "max_tokens": 64,
        "stream": False,
    }

    request = urllib.request.Request(
        url=f"{BASE_URL}/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {API_KEY}",
            "Content-Type": "application/json",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            body = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        print(f"HTTP {exc.code}: {exc.read().decode('utf-8', errors='replace')}", file=sys.stderr)
        return 2
    except Exception as exc:
        print(f"Request failed: {exc}", file=sys.stderr)
        return 3

    message_body = body["choices"][0]["message"]
    content = message_body.get("content")
    reply_source = "content"
    if isinstance(content, str) and content.strip():
        message = content.strip()
    elif isinstance(content, list):
        text_parts = [
            item.get("text", "").strip()
            for item in content
            if isinstance(item, dict) and item.get("type") == "text"
        ]
        message = "\n".join(part for part in text_parts if part)
    else:
        reasoning = message_body.get("reasoning_content") or message_body.get("reasoning")
        if isinstance(reasoning, str) and reasoning.strip():
            message = reasoning.strip()
            reply_source = "reasoning_content"
        else:
            print(json.dumps(body, indent=2, ensure_ascii=False), file=sys.stderr)
            return 4

    print(f"base_url={BASE_URL}")
    print(f"model={MODEL_ID}")
    print(f"reply_source={reply_source}")
    print(f"reply={message}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
