#!/usr/bin/env bash
# Copy the optional thumbnail encoder beside the binary for offline imports.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")/.."
dest="$HOME/.local/opt/yaoigram/vision"
test -x qa-data/vision-env/bin/python
test -f qa-data/vision-model/vision_model_quantized.onnx
test -d node_modules/sharp
mkdir -p "$dest"/{tools,qa-data,node_modules}
install -m 600 tools/vision.{cjs,py} tools/vision-model.json "$dest/tools/"
install -m 600 library-remote.cjs library-similarity.cjs "$dest/"
cp -a --reflink=auto node_modules/{sharp,@img,detect-libc,semver} "$dest/node_modules/"
cp -a --reflink=auto qa-data/{vision-model,vision-env} "$dest/qa-data/"
"$dest/qa-data/vision-env/bin/python" -I -B -c 'import numpy, onnxruntime, tokenizers'
node -e 'require(process.argv[1])' "$dest/tools/vision.cjs"
