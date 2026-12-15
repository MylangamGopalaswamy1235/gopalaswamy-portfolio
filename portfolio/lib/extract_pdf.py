import json
import sys
from pypdf import PdfReader


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Missing PDF path", "text": ""}))
        return

    pdf_path = sys.argv[1]
    try:
        reader = PdfReader(pdf_path)
        pages = []
        for idx, page in enumerate(reader.pages, start=1):
            text = (page.extract_text() or "").strip()
            if text:
                pages.append(f"[Page {idx}]\n{text}")
        print(json.dumps({"pages": len(reader.pages), "text": "\n\n".join(pages)}))
    except Exception as exc:
        print(json.dumps({"error": str(exc), "text": ""}))


if __name__ == "__main__":
    main()
