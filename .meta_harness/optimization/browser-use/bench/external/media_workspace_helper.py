#!/usr/bin/env python3
"""Workspace deliverable collector & multimodal PDF/image/spreadsheet helper for OMNE Browser Harness.

Implements:
1. `collect_findings`: faithful Odysseys2/Browser-Use-Pi `findings.py` deliverable packager
   (600,000-char water-filling budget, middle-out clipping, `.xlsx` formula-preserving CSV preview,
   `.pdf` per-page text preview, and deliverable PNG image previews for the multimodal judge).
2. `extract_pdf_stdin`: fast `pymupdf` (+ `pypdf` fallback) text & table extraction from raw PDF bytes,
   explicitly flagging scanned/graphical PDFs so the agent switches to `Media.renderPdf` + `Media.showImage`.
3. `render_pdf`: downloads or reads a PDF inside `workspace`, renders selected pages to crisp `<= 2048px` PNGs,
   and extracts per-page text + embedded links.
4. `crop_image`: crops normalized `[0..1]` or pixel `[x0, y0, x1, y1]` regions into workspace deliverable PNGs.
5. `contact_sheet`: fetches/loads up to 24 product/evidence images into a labeled grid PNG (`<= 2048px`) for
   1-turn visual classification via `Media.showImage`.
6. `prepare_image`: normalizes any PNG/JPEG/WebP/GIF (including palette PNGs) to plain RGBA PNG `<= 2048px`.
7. `write_xlsx`: writes multi-sheet `.xlsx` workbooks inside `workspace`.
"""

from __future__ import annotations

import base64
import csv
import io
import json
import math
import sys
import urllib.request
from pathlib import Path

OUTPUT_TOTAL_MAX_CHARS = 600_000
OUTPUT_MAX_FILES = 50
MAX_IMAGE_SIDE = 2048


def _safe_path(workspace: Path, rel: str) -> Path:
    ws = workspace.resolve()
    cleaned = str(rel or "").lstrip("/").replace("\x00", "")
    if not cleaned:
        raise ValueError("empty relative path")
    candidate = (ws / cleaned).resolve()
    if candidate != ws and not candidate.is_relative_to(ws):
        raise ValueError(f"path escapes workspace: {rel}")
    return candidate


def _resize_to_png_bytes(img) -> tuple[bytes, int, int]:
    from PIL import Image

    if img.mode not in ("RGB", "RGBA"):
        img = img.convert("RGBA")
    w, h = img.size
    if max(w, h) > MAX_IMAGE_SIDE:
        scale = MAX_IMAGE_SIDE / float(max(w, h))
        w = max(1, int(round(w * scale)))
        h = max(1, int(round(h * scale)))
        img = img.resize((w, h), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue(), w, h


def _fetch_bytes(url: str, timeout: float = 25.0) -> bytes:
    is_sec = "sec.gov" in url.lower()
    ua = (
        "ResearchBot/1.0 (automated-benchmark-client)"
        if is_sec
        else "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    )
    req = urllib.request.Request(url, headers={"User-Agent": ua, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _extract_pdf_bytes(raw: bytes, max_pages: int = 60) -> dict:
    try:
        import pymupdf

        doc = pymupdf.open(stream=raw, filetype="pdf")
        page_count = len(doc)
        pages_text = []
        total_images = 0
        for idx in range(min(page_count, max_pages)):
            page = doc[idx]
            txt = (page.get_text("text") or "").strip()
            imgs = len(page.get_images(full=False))
            total_images += imgs
            pages_text.append(f"[page {idx + 1}/{page_count}]\n{txt}" if txt else f"[page {idx + 1}/{page_count}] (no text; {imgs} images)")
        non_empty_chars = sum(len((doc[i].get_text("text") or "").strip()) for i in range(min(page_count, max_pages)))
        joined = "\n\n".join(pages_text)
        if non_empty_chars < 40 and total_images > 0:
            joined = (
                f"[Scanned or graphical PDF: {page_count} pages, {non_empty_chars} text chars, {total_images} embedded images. "
                f"Call `await Media.renderPdf({{url, pages:[1,2,3,...]}})` and `await Media.showImage({{path}})` inside Code.execute to inspect pages visually!]\n\n"
                + joined
            )
        return {"ok": True, "page_count": page_count, "text_chars": non_empty_chars, "images": total_images, "text": joined}
    except Exception:
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(raw))
        page_count = len(reader.pages)
        chunks = []
        total_chars = 0
        for idx, p in enumerate(reader.pages[:max_pages], start=1):
            t = (p.extract_text() or "").strip()
            total_chars += len(t)
            chunks.append(f"[page {idx}/{page_count}]\n{t}")
        return {"ok": True, "page_count": page_count, "text_chars": total_chars, "images": 0, "text": "\n\n".join(chunks)}


def _render_binary_for_judge(path: Path, raw: bytes) -> tuple[str, str] | None:
    suffix = path.suffix.lower()
    try:
        if suffix in (".xlsx", ".xlsm"):
            from openpyxl import load_workbook

            wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=False)
            out = io.StringIO()
            for ws in wb.worksheets:
                out.write(f"[sheet: {ws.title}]\n")
                writer = csv.writer(out)
                for row in ws.iter_rows(values_only=True):
                    writer.writerow(["" if v is None else v for v in row])
            return out.getvalue(), "xlsx rendered as csv text per sheet"
        if suffix == ".pdf":
            info = _extract_pdf_bytes(raw, max_pages=60)
            return info["text"], "pdf rendered as extracted text per page"
    except Exception:
        return None
    return None


def _budget_outputs(lengths: list[int]) -> list[int]:
    limits = [0] * len(lengths)
    remaining = OUTPUT_TOTAL_MAX_CHARS
    for taken, i in enumerate(sorted(range(len(lengths)), key=lambda j: lengths[j])):
        share = remaining // (len(lengths) - taken)
        limits[i] = min(lengths[i], share)
        remaining -= limits[i]
    return limits


def _clip_middle(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    template = "...[{} characters omitted from the middle]..."
    budget = limit - len(template.format(f"{len(text):,}"))
    if budget <= 0:
        return text[:limit]
    marker = template.format(f"{len(text) - budget:,}")
    head = budget // 3
    return text[:head] + marker + text[-(budget - head) :]


def cmd_collect_findings(workspace: Path) -> dict:
    from PIL import Image

    if not workspace.exists():
        return {"formatted_text": "", "files": [], "deliverable_images": []}
    excluded = {".journal", ".browser-use", "node_modules", ".git", "judge_screenshots"}
    paths = sorted(
        p
        for p in workspace.rglob("*")
        if p.is_file()
        and not p.is_symlink()
        and not any(part in excluded for part in p.relative_to(workspace).parts)
    )[:OUTPUT_MAX_FILES]
    rendered = []
    deliverable_images = []
    for p in paths:
        raw = p.read_bytes()
        rel_name = str(p.relative_to(workspace))
        if bin_preview := _render_binary_for_judge(p, raw):
            rendered.append((rel_name, len(raw), bin_preview[0], bin_preview[1]))
            continue
        if p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".gif"}:
            rendered.append((rel_name, len(raw), None, "image artifact"))
            if len(deliverable_images) < 4:
                try:
                    im = Image.open(io.BytesIO(raw))
                    png_bytes, w, h = _resize_to_png_bytes(im)
                    deliverable_images.append(
                        {
                            "name": rel_name,
                            "width": w,
                            "height": h,
                            "data_url": "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii"),
                        }
                    )
                except Exception:
                    pass
            continue
        try:
            rendered.append((rel_name, len(raw), raw.decode("utf-8"), None))
        except UnicodeDecodeError:
            rendered.append((rel_name, len(raw), None, "binary file"))

    limits = _budget_outputs([len(text or "") for _, _, text, _ in rendered])
    files_meta = []
    formatted_blocks = []
    for (name, size, text, kind), limit in zip(rendered, limits):
        clipped_text = _clip_middle(text, limit) if text is not None else None
        is_clipped = bool(text is not None and len(text) > limit)
        files_meta.append(
            {
                "name": name,
                "size": size,
                "rendered": kind,
                "clipped": is_clipped,
            }
        )
        header = f"=== FILE: {name} ({size} bytes{f', {kind}' if kind else ''}{', middle-clipped' if is_clipped else ''}) ==="
        formatted_blocks.append(f"{header}\n{clipped_text if clipped_text is not None else '(binary/image deliverable saved on disk)'}")

    return {
        "formatted_text": "\n\n".join(formatted_blocks),
        "files": files_meta,
        "deliverable_images": deliverable_images,
    }


def cmd_render_pdf(workspace: Path, payload: dict) -> dict:
    import pymupdf
    from PIL import Image

    src = str(payload.get("url") or payload.get("path") or "").strip()
    if not src:
        raise ValueError("render_pdf requires url or path")
    if src.startswith("http://") or src.startswith("https://"):
        raw = _fetch_bytes(src)
        save_pdf = _safe_path(workspace, str(payload.get("save_pdf") or "_fetched.pdf"))
        save_pdf.parent.mkdir(parents=True, exist_ok=True)
        save_pdf.write_bytes(raw)
    else:
        raw = _safe_path(workspace, src).read_bytes()

    doc = pymupdf.open(stream=raw, filetype="pdf")
    page_count = len(doc)
    req_pages = payload.get("pages")
    if isinstance(req_pages, list) and req_pages:
        page_nums = [int(p) for p in req_pages if 1 <= int(p) <= page_count][:16]
    else:
        page_nums = list(range(1, min(page_count, 10) + 1))

    dpi = max(72, min(220, int(payload.get("dpi") or 150)))
    prefix = str(payload.get("out_prefix") or "pdf_pages/page").lstrip("/").replace("..", "")
    out_pages = []
    for pno in page_nums:
        page = doc[pno - 1]
        pix = page.get_pixmap(dpi=dpi, alpha=False)
        im = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        png_bytes, w, h = _resize_to_png_bytes(im)
        rel_out = f"{prefix}_{pno:03d}.png"
        full_out = _safe_path(workspace, rel_out)
        full_out.parent.mkdir(parents=True, exist_ok=True)
        full_out.write_bytes(png_bytes)
        links = [lnk.get("uri") for lnk in page.get_links() if lnk.get("uri")]
        out_pages.append(
            {
                "page": pno,
                "png_path": str(full_out.relative_to(workspace)),
                "width": w,
                "height": h,
                "text": (page.get_text("text") or "").strip()[:3000],
                "links": links[:25],
            }
        )
    return {"ok": True, "page_count": page_count, "rendered_pages": out_pages}


def cmd_crop_image(workspace: Path, payload: dict) -> dict:
    from PIL import Image

    src_path = _safe_path(workspace, str(payload.get("path") or ""))
    im = Image.open(src_path)
    w, h = im.size
    box = payload.get("box")
    if not isinstance(box, list) or len(box) != 4:
        raise ValueError("box must be [x0, y0, x1, y1]")
    x0, y0, x1, y1 = [float(v) for v in box]
    if all(0.0 <= v <= 1.0 for v in (x0, y0, x1, y1)) and (x1 <= 1.0 and y1 <= 1.0):
        px_box = (int(round(x0 * w)), int(round(y0 * h)), int(round(x1 * w)), int(round(y1 * h)))
    else:
        px_box = (int(round(x0)), int(round(y0)), int(round(x1)), int(round(y1)))
    px_box = (
        max(0, min(w - 1, px_box[0])),
        max(0, min(h - 1, px_box[1])),
        max(1, min(w, px_box[2])),
        max(1, min(h, px_box[3])),
    )
    cropped = im.crop(px_box)
    png_bytes, cw, ch = _resize_to_png_bytes(cropped)
    out_rel = str(payload.get("out_path") or f"crops/{src_path.stem}_crop.png")
    out_full = _safe_path(workspace, out_rel)
    out_full.parent.mkdir(parents=True, exist_ok=True)
    out_full.write_bytes(png_bytes)
    return {
        "ok": True,
        "out_path": str(out_full.relative_to(workspace)),
        "width": cw,
        "height": ch,
        "bytes": len(png_bytes),
    }


def cmd_contact_sheet(workspace: Path, payload: dict) -> dict:
    from PIL import Image, ImageDraw

    items = payload.get("items") or []
    if not isinstance(items, list) or not items:
        raise ValueError("contact_sheet requires non-empty items list")
    items = items[:24]
    cols = max(1, min(6, int(payload.get("cols") or 4)))
    rows = int(math.ceil(len(items) / float(cols)))
    cell_w = max(180, min(480, int(payload.get("cell_size") or 360)))
    header_h = 34
    cell_h = cell_w + header_h
    sheet = Image.new("RGB", (cols * cell_w, rows * cell_h), (248, 249, 250))
    draw = ImageDraw.Draw(sheet)
    loaded = []
    for idx, item in enumerate(items):
        if isinstance(item, str):
            src, label = item, f"#{idx + 1}"
        else:
            src = str(item.get("url") or item.get("path") or "").strip()
            label = str(item.get("label") or f"#{idx + 1}")[:44]
        r_idx, c_idx = divmod(idx, cols)
        ox, oy = c_idx * cell_w, r_idx * cell_h
        draw.rectangle([ox, oy, ox + cell_w - 1, oy + cell_h - 1], outline=(205, 210, 218), width=1)
        draw.rectangle([ox + 1, oy + 1, ox + cell_w - 2, oy + header_h - 1], fill=(32, 38, 48))
        draw.text((ox + 8, oy + 9), f"{idx + 1}. {label}", fill=(255, 255, 255))
        try:
            raw = (
                _fetch_bytes(src, timeout=15.0)
                if src.startswith("http://") or src.startswith("https://")
                else _safe_path(workspace, src).read_bytes()
            )
            im = Image.open(io.BytesIO(raw)).convert("RGB")
            im.thumbnail((cell_w - 12, cell_w - 12), Image.Resampling.LANCZOS)
            ix = ox + (cell_w - im.width) // 2
            iy = oy + header_h + (cell_w - im.height) // 2
            sheet.paste(im, (ix, iy))
            loaded.append({"index": idx + 1, "label": label, "ok": True})
        except Exception as err:
            draw.text((ox + 10, oy + header_h + 20), f"ERR: {str(err)[:36]}", fill=(190, 30, 30))
            loaded.append({"index": idx + 1, "label": label, "ok": False, "error": str(err)[:120]})

    png_bytes, sw, sh = _resize_to_png_bytes(sheet)
    out_rel = str(payload.get("out_path") or "contact_sheet.png")
    out_full = _safe_path(workspace, out_rel)
    out_full.parent.mkdir(parents=True, exist_ok=True)
    out_full.write_bytes(png_bytes)
    return {
        "ok": True,
        "out_path": str(out_full.relative_to(workspace)),
        "width": sw,
        "height": sh,
        "items": loaded,
    }


def cmd_prepare_image(workspace: Path, payload: dict) -> dict:
    from PIL import Image

    src_path = _safe_path(workspace, str(payload.get("path") or ""))
    im = Image.open(src_path)
    png_bytes, w, h = _resize_to_png_bytes(im)
    return {
        "ok": True,
        "path": str(src_path.relative_to(workspace)),
        "width": w,
        "height": h,
        "data_url": "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii"),
    }


def cmd_write_xlsx(workspace: Path, payload: dict) -> dict:
    from openpyxl import Workbook

    out_rel = str(payload.get("out_path") or payload.get("path") or "output.xlsx")
    if not out_rel.lower().endswith(".xlsx"):
        out_rel += ".xlsx"
    out_full = _safe_path(workspace, out_rel)
    out_full.parent.mkdir(parents=True, exist_ok=True)
    sheets = payload.get("sheets") or {}
    wb = Workbook()
    default_ws = wb.active
    first = True
    for title, rows in sheets.items():
        ws = default_ws if first else wb.create_sheet()
        ws.title = str(title)[:31] or "Sheet1"
        first = False
        for row in rows or []:
            if isinstance(row, dict):
                ws.append(list(row.values()))
            elif isinstance(row, (list, tuple)):
                ws.append(list(row))
            else:
                ws.append([row])
    wb.save(out_full)
    return {"ok": True, "out_path": str(out_full.relative_to(workspace)), "bytes": out_full.stat().st_size}


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "extract_pdf_stdin":
        raw = sys.stdin.buffer.read()
        res = _extract_pdf_bytes(raw)
        sys.stdout.write(json.dumps(res, ensure_ascii=False))
        return

    workspace = Path(sys.argv[2]).resolve()
    workspace.mkdir(parents=True, exist_ok=True)
    if cmd == "collect_findings":
        sys.stdout.write(json.dumps(cmd_collect_findings(workspace), ensure_ascii=False))
        return

    payload = json.loads(sys.stdin.read() or "{}")
    if cmd == "render_pdf":
        res = cmd_render_pdf(workspace, payload)
    elif cmd == "crop_image":
        res = cmd_crop_image(workspace, payload)
    elif cmd == "contact_sheet":
        res = cmd_contact_sheet(workspace, payload)
    elif cmd == "prepare_image":
        res = cmd_prepare_image(workspace, payload)
    elif cmd == "write_xlsx":
        res = cmd_write_xlsx(workspace, payload)
    else:
        raise ValueError(f"unknown command: {cmd}")
    sys.stdout.write(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
