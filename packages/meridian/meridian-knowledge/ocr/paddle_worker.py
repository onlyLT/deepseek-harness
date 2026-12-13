"""Local PP-OCR CPU worker. Load existing inference directories and accept only inline images."""
import base64
import contextlib
import io
import json
import os
from pathlib import Path
import sys

os.environ["PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK"] = "True"
os.environ["PADDLE_PDX_DISABLE_UPDATE_CHECK"] = "True"
os.environ["PADDLE_PDX_DISABLE_TELEMETRY"] = "1"


def load_engine(root):
    if root is None:
        from rapidocr_onnxruntime import RapidOCR
        return RapidOCR()
    models = {}
    for stage, name in (("detection", "PP-OCRv5_mobile_det"), ("recognition", "PP-OCRv5_mobile_rec")):
        folder = root / name
        for file in ("inference.yml", "inference.json", "inference.pdiparams"):
            if not (folder / file).is_file():
                raise FileNotFoundError(folder / file)
        models["text_" + stage + "_model_dir"] = str(folder)
        models["text_" + stage + "_model_name"] = name
    from paddleocr import PaddleOCR
    return PaddleOCR(device="cpu", use_doc_orientation_classify=False, use_doc_unwarping=False,
                     use_textline_orientation=False, text_rec_score_thresh=0.0, **models)


def rapid_blocks(engine, pixels, width, height):
    # RapidOCR 1.x returns quadrilaterals, text and a numeric string per region.
    boxes, _timings = engine(pixels, text_score=0.0)
    for quad, text, score in boxes or []:
        xs, ys = zip(*quad, strict=True)
        x1, x2 = max(0, int(min(xs))), min(width, int(max(xs)))
        y1, y2 = max(0, int(min(ys))), min(height, int(max(ys)))
        yield text, (x1, y1, x2, y2), score


def paddle_blocks(engine, pixels):
    result = next(iter(engine.predict(pixels)))
    yield from zip(result["rec_texts"], result["rec_boxes"], result["rec_scores"], strict=True)


def page(engine, data, max_pixels, max_blocks, rapid):
    import numpy as np
    from PIL import Image
    with Image.open(io.BytesIO(base64.b64decode(data, validate=True))) as image:
        width, height = image.size
        if width * height > max_pixels or getattr(image, "n_frames", 1) != 1:
            raise ValueError("Unsupported size or multi-frame image")
        pixels = np.ascontiguousarray(np.asarray(image.convert("RGB"))[:, :, ::-1])
    recognized = rapid_blocks(engine, pixels, width, height) if rapid else paddle_blocks(engine, pixels)
    blocks = []
    for text, box, score in recognized:
        if len(blocks) >= max_blocks:
            raise ValueError("Too many OCR blocks")
        x1, y1, x2, y2 = map(int, box)
        if text.strip():
            blocks.append(dict(text=text, x=x1, y=y1, width=x2-x1, height=y2-y1, confidence=float(score)))
    return dict(width=width, height=height, blocks=blocks)


def main():
    root, max_pixels, max_blocks = sys.argv[1:]
    with contextlib.redirect_stdout(sys.stderr):
        engine = load_engine(None if root == "--rapid" else Path(root))
    print("ready", flush=True)
    for line in sys.stdin.buffer:
        try:
            with contextlib.redirect_stdout(sys.stderr):
                result = page(engine, line.strip(), int(max_pixels), int(max_blocks), root == "--rapid")
            print(json.dumps(result, allow_nan=False, separators=(",", ":")), flush=True)
        except Exception:
            print("failed", flush=True)


if __name__ == "__main__":
    main()
