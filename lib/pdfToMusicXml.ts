import type { PageTextItem, Progress, Recognizer } from "homr-web";
import type { PDFPageProxy } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import type { PageViewport } from "pdfjs-dist/types/src/display/page_viewport";
import { mergeMusicXmlPages } from "./mergeMusicXml";
import {
  hintsFromPdfText,
  normalizeConvertedXml,
} from "./normalizeConvertedXml";
import {
  UnsupportedEngravedPdfError,
  vectorPdfToMusicXml,
} from "./vectorPdfToMusicXml";

const PDF_RENDER_DPI = 300;
const PDF_POINTS_PER_INCH = 72;

export type PdfConvertProgress = {
  page: number;
  pageCount: number;
  message: string;
};

let recognizerPromise: Promise<Recognizer> | null = null;

function stageMessage(progress: Progress): string {
  switch (progress.stage) {
    case "models":
      return progress.total > 0
        ? `Downloading recognition models (${Math.round((progress.done / progress.total) * 100)}%)`
        : "Downloading recognition models";
    case "segment":
      return "Finding staves";
    case "detect":
      return "Detecting notes";
    case "dewarp":
      return "Straightening staves";
    case "staff":
      return "Reading staves";
    case "ocr":
      return "Reading titles and chords";
    case "xml":
      return "Writing MusicXML";
    case "tab":
      return "Reading tablature";
    default:
      return "Reading the page";
  }
}

function recognizeErrorMessage(error: string, log: string): string {
  switch (error) {
    case "engine_missing":
      return "Could not load the sheet-music recognition models. Run npm run prepare-omr, then reload.";
    case "not_music":
      return "No printed staff notation was found on this page.";
    case "tablature_only":
      return "This page looks like tablature, which this player cannot convert yet.";
    case "bad_input":
      return "This PDF page could not be read as an image.";
    case "cancelled":
      return "PDF conversion was cancelled.";
    default: {
      const detail = log.trim().split("\n").at(-1);
      return detail
        ? `Could not convert this PDF page: ${detail}`
        : "Could not convert this PDF page.";
    }
  }
}

async function getRecognizer(): Promise<Recognizer> {
  if (!recognizerPromise) {
    recognizerPromise = (async () => {
      const { createRecognizer } = await import("homr-web");
      return createRecognizer({
        baseUrl: "/models/",
        wasmPaths: "/ort/",
      });
    })().catch((error) => {
      recognizerPromise = null;
      throw error;
    });
  }
  return recognizerPromise;
}

async function loadPdfJs() {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  return pdfjs;
}

function isTextItem(item: TextItem | { type?: string }): item is TextItem {
  return "str" in item;
}

function textLayerFromPage(
  items: Array<TextItem | { type?: string }>,
  viewport: PageViewport,
): PageTextItem[] {
  return items.filter(isTextItem).flatMap((item) => {
    if (item.str.trim() === "") {
      return [];
    }
    const [, , c, d, e, f] = item.transform;
    const size = Math.hypot(c, d);
    const [x0, y1] = viewport.convertToViewportPoint(e, f);
    const [x1, y0] = viewport.convertToViewportPoint(e + item.width, f + size);
    return [
      {
        text: item.str,
        x0: Math.min(x0, x1) / viewport.width,
        x1: Math.max(x0, x1) / viewport.width,
        y0: Math.min(y0, y1) / viewport.height,
        y1: Math.max(y0, y1) / viewport.height,
      },
    ];
  });
}

async function renderPagePng(
  page: PDFPageProxy,
): Promise<{ blob: Blob; textLayer: PageTextItem[] }> {
  const viewport = page.getViewport({
    scale: PDF_RENDER_DPI / PDF_POINTS_PER_INCH,
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    throw new Error("Could not create a canvas for this PDF page.");
  }
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;

  const textContent = await page.getTextContent();
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) {
        resolve(result);
      } else {
        reject(new Error("Could not encode this PDF page as an image."));
      }
    }, "image/png");
  });

  return {
    blob,
    textLayer: textLayerFromPage(textContent.items, viewport),
  };
}

async function pdfTextHints(file: File) {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({
    data,
    wasmUrl: "/pdfjs/wasm/",
  });
  try {
    const pdf = await loadingTask.promise;
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push(
        content.items
          .filter(isTextItem)
          .map((item) => item.str)
          .join("\n"),
      );
      page.cleanup();
    }
    return hintsFromPdfText(pages.join("\n"));
  } finally {
    await loadingTask.destroy();
  }
}

async function recognizePdfPages(
  file: File,
  onProgress?: (progress: PdfConvertProgress) => void,
): Promise<string> {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({
    data,
    wasmUrl: "/pdfjs/wasm/",
  });

  try {
    const pdf = await loadingTask.promise;
    const pageCount = pdf.numPages;
    if (pageCount < 1) {
      throw new Error("This PDF has no pages.");
    }

    onProgress?.({
      page: 0,
      pageCount,
      message: "Starting sheet-music recognition",
    });
    const recognizer = await getRecognizer();
    const pages: string[] = [];

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      onProgress?.({
        page: pageNumber,
        pageCount,
        message: `Rendering page ${pageNumber} of ${pageCount}`,
      });
      const page = await pdf.getPage(pageNumber);
      const rendered = await renderPagePng(page);
      const result = await recognizer.recognizePage(rendered.blob, {
        textLayer: rendered.textLayer,
        onProgress: (progress) => {
          onProgress?.({
            page: pageNumber,
            pageCount,
            message: `${stageMessage(progress)} · page ${pageNumber} of ${pageCount}`,
          });
        },
      });
      page.cleanup();

      if (!result.ok) {
        if (result.error === "not_music" && pages.length > 0) {
          continue;
        }
        throw new Error(
          pageCount > 1
            ? `Page ${pageNumber}: ${recognizeErrorMessage(result.error, result.log)}`
            : recognizeErrorMessage(result.error, result.log),
        );
      }
      pages.push(result.musicXml);
    }

    if (pages.length === 0) {
      throw new Error("No printed staff notation was found in this PDF.");
    }

    onProgress?.({
      page: pageCount,
      pageCount,
      message: "Joining converted pages",
    });
    return mergeMusicXmlPages(pages);
  } finally {
    await loadingTask.destroy();
  }
}

export async function pdfToMusicXml(
  file: File,
  onProgress?: (progress: PdfConvertProgress) => void,
): Promise<string> {
  const hints = await pdfTextHints(file).catch(() => ({}));

  try {
    onProgress?.({
      page: 0,
      pageCount: 0,
      message: "Reading engraved notation",
    });
    const engraved = await vectorPdfToMusicXml(file, onProgress);
    onProgress?.({
      page: 0,
      pageCount: 0,
      message: "Preparing the converted score",
    });
    return normalizeConvertedXml(engraved, hints);
  } catch (error) {
    if (!(error instanceof UnsupportedEngravedPdfError)) {
      throw error;
    }
  }

  return recognizePdfPages(file, onProgress);
}
