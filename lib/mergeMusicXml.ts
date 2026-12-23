function parseMusicXml(xml: string): Document {
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.querySelector("parsererror")) {
    throw new Error("The converted score was not valid MusicXML.");
  }
  if (!document.querySelector("score-partwise")) {
    throw new Error("The converted score was not a partwise MusicXML file.");
  }
  return document;
}

function partsOf(document: Document): Element[] {
  return [...document.querySelectorAll("score-partwise > part")];
}

function measuresOf(part: Element): Element[] {
  return [...part.children].filter((child) => child.tagName === "measure");
}

export function mergeMusicXmlPages(pages: string[]): string {
  if (pages.length === 0) {
    throw new Error("No MusicXML pages were produced.");
  }
  if (pages.length === 1) {
    return pages[0];
  }

  const documents = pages.map(parseMusicXml);
  const merged = documents[0];
  const mergedParts = partsOf(merged);

  for (const page of documents.slice(1)) {
    const pageParts = partsOf(page);
    const count = Math.min(mergedParts.length, pageParts.length);
    for (let index = 0; index < count; index += 1) {
      for (const measure of measuresOf(pageParts[index])) {
        mergedParts[index].appendChild(merged.importNode(measure, true));
      }
    }
  }

  for (const part of mergedParts) {
    measuresOf(part).forEach((measure, index) => {
      measure.setAttribute("number", String(index + 1));
    });
  }

  return new XMLSerializer().serializeToString(merged);
}
