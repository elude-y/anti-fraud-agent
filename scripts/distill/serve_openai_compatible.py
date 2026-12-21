#!/usr/bin/env python3
"""Minimal OpenAI-compatible server for a SafeAgent LoRA adapter.

This server is intended for local demos and small-scale evaluation. For
production traffic, place the same adapter behind a dedicated inference server.
"""

from __future__ import annotations

import argparse
import time
import uuid
from typing import Literal

import torch
import uvicorn
from fastapi import FastAPI
from peft import PeftModel
from pydantic import BaseModel, Field
from transformers import AutoModelForCausalLM, AutoTokenizer


class Message(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str


class ChatRequest(BaseModel):
    model: str = "safeagent-qwen2.5-7b-lora"
    messages: list[Message] = Field(min_length=1)
    temperature: float = 0.0
    max_tokens: int = 260


def build_app(base_model: str, adapter_path: str, model_name: str) -> FastAPI:
    app = FastAPI(title="SafeAgent Distilled Model")
    tokenizer = AutoTokenizer.from_pretrained(base_model, trust_remote_code=False)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    base = AutoModelForCausalLM.from_pretrained(
        base_model,
        torch_dtype="auto",
        device_map="auto",
        trust_remote_code=False,
    )
    model = PeftModel.from_pretrained(base, adapter_path)
    model.eval()

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "model": model_name}

    @app.post("/v1/chat/completions")
    @torch.inference_mode()
    def chat_completions(request: ChatRequest) -> dict:
        prompt = tokenizer.apply_chat_template(
            [message.model_dump() for message in request.messages],
            tokenize=False,
            add_generation_prompt=True,
        )
        inputs = tokenizer(prompt, return_tensors="pt")
        device = next(model.parameters()).device
        inputs = {key: value.to(device) for key, value in inputs.items()}
        generate_kwargs = {
            "max_new_tokens": max(16, min(request.max_tokens, 1024)),
            "do_sample": request.temperature > 0,
            "pad_token_id": tokenizer.pad_token_id,
        }
        if request.temperature > 0:
            generate_kwargs["temperature"] = request.temperature
        output = model.generate(**inputs, **generate_kwargs)
        generated = output[0][inputs["input_ids"].shape[1]:]
        content = tokenizer.decode(generated, skip_special_tokens=True)
        prompt_tokens = int(inputs["input_ids"].shape[1])
        completion_tokens = int(generated.shape[0])
        return {
            "id": f"chatcmpl-{uuid.uuid4().hex}",
            "object": "chat.completion",
            "created": int(time.time()),
            "model": model_name,
            "choices": [{
                "index": 0,
                "message": {"role": "assistant", "content": content},
                "finish_reason": "stop",
            }],
            "usage": {
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "total_tokens": prompt_tokens + completion_tokens,
            },
        }

    return app


def main() -> None:
    parser = argparse.ArgumentParser(description="Serve a SafeAgent LoRA adapter over an OpenAI-compatible API")
    parser.add_argument("--base-model", default="Qwen/Qwen2.5-7B-Instruct")
    parser.add_argument("--adapter", default=".safeagent-data/distill/lora-adapter")
    parser.add_argument("--model-name", default="safeagent-qwen2.5-7b-lora")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8001)
    args = parser.parse_args()
    app = build_app(args.base_model, args.adapter, args.model_name)
    uvicorn.run(app, host=args.host, port=args.port)


if __name__ == "__main__":
    main()
