"""In-browser engraved PDF conversion: ungrave without the proof renderer."""
import os
import traceback

os.environ["UNGRAVE_DATA"] = ""
import ungrave  # noqa: E402


def convert(pdf_path):
    out = "/tmp/out.musicxml"
    if os.path.exists(out):
        os.remove(out)
    try:
        warnings = ungrave.convert(
            pdf_path,
            out,
            breaks=True,
            overwrite=True,
        )
    except ungrave.UnsupportedPDF as error:
        return {
            "ok": False,
            "unsupported": True,
            "error": str(error).replace(pdf_path + ": ", ""),
        }
    except Exception:
        return {
            "ok": False,
            "unsupported": False,
            "error": traceback.format_exc(),
        }
    with open(out, encoding="utf-8") as handle:
        musicxml = handle.read()
    return {
        "ok": True,
        "musicxml": musicxml,
        "warnings": list(warnings),
    }
