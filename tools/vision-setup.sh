#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")/.."

export UV_CACHE_DIR="$PWD/qa-data/vision-cache"
runtime=qa-data/vision-env
weights=qa-data/vision-model
mkdir -p -- "$weights"
if [[ ! -x "$runtime/bin/python" ]]; then
  uv venv --python 3.12 "$runtime"
fi
uv pip install --python "$runtime/bin/python" --only-binary :all: \
  'numpy==2.5.5' 'onnxruntime==1.32.0' 'tokenizers==1.0.1'

base=https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523
staging=$(mktemp -d "$weights/.weights.XXXXXXXX")
trap 'rm -f -- "$staging/part"; rmdir -- "$staging"' EXIT
for file in onnx/vision_model_quantized.onnx onnx/text_model_quantized.onnx tokenizer.json; do
  name=$(basename -- "$file")
  expected=$(node -p "require('./tools/vision-model.json')['$name']")
  if [[ -f "$weights/$name" ]] && printf '%s  %s\n' "$expected" "$weights/$name" | sha256sum --check --status; then
    continue
  fi
  curl --fail --location --proto '=https' --connect-timeout 15 --max-time 900 --retry 2 \
    --output "$staging/part" "$base/$file"
  printf '%s  %s\n' "$expected" "$staging/part" | sha256sum --check --status
  mv -f -- "$staging/part" "$weights/$name"
done
echo 'CLIP files verified. Run node tools/vision.cjs to index local thumbnails.'
