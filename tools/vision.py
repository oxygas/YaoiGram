"""Encode rows received from the catalog tool over a private pipe."""

import base64
import hashlib
import json
import os
import sys
from functools import cache
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

ROOT = Path(sys.argv[1])
MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)


@cache
def checked(name):
    hashes = json.loads(Path(__file__).with_name("vision-model.json").read_text())
    path = ROOT / name
    with path.open("rb") as handle:
        if hashlib.file_digest(handle, "sha256").hexdigest() != hashes[name]:
            raise ValueError("Model checksum failed. Run tools/vision-setup.sh.")
    return path


@cache
def model(kind):
    path = checked(f"{kind}_model_quantized.onnx")
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = min(4, os.cpu_count() or 1)
    opts.inter_op_num_threads = 1
    opts.log_severity_level = 3
    providers = []
    if not os.environ.get("VISION_CPU_ONLY"):
        for name in ("MIGraphXExecutionProvider", "ROCMExecutionProvider"):
            if name in ort.get_available_providers():
                providers.append(name)
    providers.append("CPUExecutionProvider")
    try:
        session = ort.InferenceSession(path, opts, providers=providers)
    except RuntimeError:
        if len(providers) == 1:
            raise
        session = ort.InferenceSession(path, opts, providers=["CPUExecutionProvider"])
    print(f"{kind} encoder: {session.get_providers()[0]}", file=sys.stderr)
    return session


def normalize(rows):
    norms = np.linalg.norm(rows, axis=-1, keepdims=True)
    if not np.isfinite(norms).all() or np.any(norms < 1e-8):
        raise ValueError("Cannot normalize this embedding")
    return rows / norms


def vectors(rows):
    return np.round(normalize(rows).astype(np.float64), 6).tolist()


def pictures(images):
    batch = np.stack(
        [
            np.frombuffer(base64.b64decode(data, validate=True), dtype=np.uint8)
            .reshape(224, 224, 3)
            for data in images
        ]
    )
    values = (batch.astype(np.float32) / 255 - MEAN) / STD
    inputs = {"pixel_values": np.ascontiguousarray(values.transpose(0, 3, 1, 2))}
    return vectors(model("vision").run(["image_embeds"], inputs)[0])


def concepts(groups):
    tokenizer = Tokenizer.from_file(str(checked("tokenizer.json")))
    if hasattr(tokenizer, "compile"):
        tokenizer = tokenizer.compile()
    session = model("text")
    encoded = {}
    for key, group in groups.items():
        # CLIP pools the first end-of-text token. Preserve it when truncating.
        ids = np.full((len(group), 77), 49407, dtype=np.int64)
        for i, prompt in enumerate(group):
            tokens = tokenizer.encode(prompt).ids[:76]
            ids[i, : len(tokens)] = tokens
        embedding = session.run(["text_embeds"], {"input_ids": ids})[0]
        # A phrase with a larger raw magnitude should not dominate its group.
        encoded[key] = vectors(normalize(embedding).mean(axis=0))
    return encoded


if __name__ == "__main__":
    for line in sys.stdin:
        job = json.loads(line)
        result = pictures(job["images"]) if "images" in job else concepts(job["prompts"])
        print(json.dumps(result, allow_nan=False, separators=(",", ":")), flush=True)
