#!/usr/bin/env python3
"""LoRA fine-tuning entrypoint for SafeAgent's fraud-specialized small model.

Input is the SFT JSONL exported by scripts/distill/export-dataset.ts. Each row
contains a `messages` column compatible with the base model's chat template.
"""

from __future__ import annotations

import argparse
from pathlib import Path

from datasets import load_dataset
from peft import LoraConfig
from transformers import AutoModelForCausalLM, AutoTokenizer
from trl import SFTConfig, SFTTrainer


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="SafeAgent anti-fraud LoRA trainer")
    parser.add_argument("--model", default="Qwen/Qwen2.5-7B-Instruct", help="base model name or local path")
    parser.add_argument("--train-file", type=Path, default=Path(".safeagent-data/distill/sft-train.jsonl"))
    parser.add_argument("--val-file", type=Path, default=Path(".safeagent-data/distill/sft-val.jsonl"))
    parser.add_argument("--output-dir", type=Path, default=Path(".safeagent-data/distill/lora-adapter"))
    parser.add_argument("--epochs", type=float, default=2.0)
    parser.add_argument("--batch-size", type=int, default=1)
    parser.add_argument("--gradient-accumulation", type=int, default=8)
    parser.add_argument("--learning-rate", type=float, default=2e-4)
    parser.add_argument("--max-length", type=int, default=1024)
    parser.add_argument("--max-steps", type=int, default=-1, help="set a positive value for a smoke run")
    parser.add_argument("--seed", type=int, default=42)
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    if not args.train_file.exists():
        raise SystemExit(f"训练文件不存在：{args.train_file}。请先运行 npm run distill:export。")
    if not args.val_file.exists():
        raise SystemExit(f"验证文件不存在：{args.val_file}。请先运行 npm run distill:export。")

    dataset = load_dataset(
        "json",
        data_files={"train": str(args.train_file), "validation": str(args.val_file)},
    )

    tokenizer = AutoTokenizer.from_pretrained(args.model, trust_remote_code=False)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    # device_map="auto" lets accelerate place the model on available GPU memory.
    model = AutoModelForCausalLM.from_pretrained(
        args.model,
        torch_dtype="auto",
        device_map="auto",
        trust_remote_code=False,
    )

    # The work package specifies r=16, alpha=32. Qwen2.5 uses these projection names.
    peft_config = LoraConfig(
        r=16,
        lora_alpha=32,
        lora_dropout=0.05,
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=[
            "q_proj", "k_proj", "v_proj", "o_proj",
            "gate_proj", "up_proj", "down_proj",
        ],
    )

    training_args = SFTConfig(
        output_dir=str(args.output_dir),
        num_train_epochs=args.epochs,
        per_device_train_batch_size=args.batch_size,
        per_device_eval_batch_size=args.batch_size,
        gradient_accumulation_steps=args.gradient_accumulation,
        learning_rate=args.learning_rate,
        max_steps=args.max_steps,
        max_length=args.max_length,
        logging_steps=10,
        save_strategy="epoch",
        eval_strategy="epoch",
        report_to="none",
        seed=args.seed,
        gradient_checkpointing=True,
        bf16=True,
    )

    trainer = SFTTrainer(
        model=model,
        args=training_args,
        train_dataset=dataset["train"],
        eval_dataset=dataset["validation"],
        peft_config=peft_config,
    )
    trainer.train()
    trainer.save_model(str(args.output_dir))
    tokenizer.save_pretrained(str(args.output_dir))
    print(f"LoRA adapter saved to: {args.output_dir.resolve()}")


if __name__ == "__main__":
    main()
