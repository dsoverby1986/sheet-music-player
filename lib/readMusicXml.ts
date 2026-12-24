import JSZip from "jszip";

function looksLikeZip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

async function xmlFromZip(data: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(data);
  const container = zip.file("META-INF/container.xml");
  if (container) {
    const containerXml = await container.async("string");
    const document = new DOMParser().parseFromString(
      containerXml,
      "application/xml",
    );
    const rootPath = document
      .querySelector("rootfile")
      ?.getAttribute("full-path");
    if (rootPath) {
      const scoreFile = zip.file(rootPath);
      if (scoreFile) {
        return scoreFile.async("string");
      }
    }
  }

  const fallback = Object.keys(zip.files).find(
    (path) =>
      !path.startsWith("META-INF/") &&
      !zip.files[path].dir &&
      /\.(musicxml|xml)$/i.test(path),
  );
  if (!fallback) {
    throw new Error("The compressed MusicXML file did not contain a score.");
  }
  return zip.files[fallback].async("string");
}

export async function readMusicXmlText(
  musicXml: string | Blob,
): Promise<string> {
  if (typeof musicXml === "string") {
    return musicXml;
  }

  const buffer = await musicXml.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (looksLikeZip(bytes)) {
    return xmlFromZip(buffer);
  }
  return new TextDecoder().decode(bytes);
}
