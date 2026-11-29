/**
 * 在浏览器里提取文档文字（PDF / Word / Markdown / 纯文本）。
 * 放在前端做：解析很耗 CPU，Worker 免费额度的 CPU 时间不够；文件本身也不必先上传就能预览。
 */
export async function extractText(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) return extractPdf(file);
  if (name.endsWith(".docx")) return extractDocx(file);
  if (/\.(md|markdown|txt)$/.test(name)) return file.text();
  throw new Error("暂只支持 PDF、Word（.docx）、Markdown、TXT");
}

async function extractPdf(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    let line = "";
    const lines: string[] = [];
    for (const item of content.items) {
      if (!("str" in item)) continue;
      line += item.str;
      if (item.hasEOL) {
        lines.push(line);
        line = "";
      }
    }
    if (line) lines.push(line);
    pages.push(lines.join("\n"));
  }
  return pages.join("\n\n");
}

async function extractDocx(file: File): Promise<string> {
  // @ts-expect-error 浏览器版没有类型声明
  const mammoth = (await import("mammoth/mammoth.browser.js")).default;
  const r = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return r.value as string;
}

export async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
