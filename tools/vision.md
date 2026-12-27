# Local visual indexing

The optional indexer compares thumbnail pixels and English prompts using [CLIP ViT-B/32](https://huggingface.co/Xenova/clip-vit-base-patch32/tree/6b7c523703ae26e39be4b03774966f8571c7f523). The image and text encoders run locally. No image, rating or prompt goes to a model service.

## Set up once

From the source directory with Node, npm, uv and curl installed, run the following commands.

```sh
npm ci
bash tools/vision-setup.sh
node --test tools/vision.test.cjs
```

Setup downloads an isolated Python environment and about 156 MB of model files under the ignored `qa-data/` directory. It checks the pinned model files against `tools/vision-model.json`. The Python worker checks each file again before loading it.

The standard setup runs on the CPU with up to four inference threads. If a compatible ONNX Runtime build exposes MIGraphX or ROCm, the worker requests it first with CPU fallback. Set `VISION_PYTHON` to the path of that environment’s Python interpreter. Set `VISION_CPU_ONLY=1` to force the CPU. Use `VISION_MODEL_DIR` to point to a different local copy of the same weights.

## Index the gallery

```sh
node tools/vision.cjs
```

This command processes missing or changed local thumbnails. It can run offline. It preserves validated cache entries for online pictures. Run it again after imports or changes to the private prompts.

```sh
node tools/vision.cjs --online
```

The optional online pass requests missing thumbnails through the same public-post checks as the catalog verifier. Local-only mode in the gallery overrides this flag. Requests already in flight may finish when that setting changes. Online image bytes stay in memory. To recompute current entries, add `--force`. Run one pass at a time. A partial run reports unavailable images and exits with code 2. Rerunning without `--force` retries missing entries. An encoder failure leaves the previous file intact.

The indexer uses `$XDG_DATA_HOME/yaoigram/`, normally `~/.local/share/yaoigram/`. An optional private `vision-prompts.json` there maps each named concept to a list of short phrases. The application determines which keys it uses. To use another prompt file, pass `--prompts /path/to/file.json`.

The private `vision.json` cache contains content identifiers, fingerprints and 512-dimensional unit vectors for each indexed image and phrase group. Each phrase contributes equally to its group. The worker atomically replaces the cache with mode 0600 after processing. Treat these embeddings as private derived data.

To check a complete index, run `node tools/vision-audit.cjs`. This offline check retrieves the nearest other work by image similarity for each entry, then compares its fandom and mood labels against the rate expected from a uniformly chosen alternative. Treat this as a check on retrieval signal. An individual viewer may prefer variety.

CLIP uses a center crop of the thumbnail. Details at the edges can be lost. Similarities are approximate. They do not establish a person’s age, identity, consent or artistic authorship and cannot substitute for source review.
