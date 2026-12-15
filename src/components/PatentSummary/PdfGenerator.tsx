import { useState, type RefObject } from "react";
import { FileDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { loadKoreanFont, addKoreanFontToDoc } from "@/lib/koreanFont";
import { fitDatasheet, unfitDatasheet } from "@/lib/datasheet";

interface TextItem {
  text: string;
  /** px, relative to the captured element */
  x: number;
  y: number;
  width: number;
  fontSize: number;
}

/** Collect every visible text run with its position so the PDF keeps selectable text. */
function collectTextItems(root: HTMLElement): TextItem[] {
  const rootRect = root.getBoundingClientRect();
  const items: TextItem[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);

  let node = walker.nextNode() as Text | null;
  while (node) {
    const raw = node.nodeValue ?? "";
    if (raw.trim()) {
      const parent = node.parentElement;
      if (parent) {
        const style = window.getComputedStyle(parent);
        if (style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0") {
          const range = document.createRange();
          range.selectNodeContents(node);
          const rects = Array.from(range.getClientRects());
          const fontSize = parseFloat(style.fontSize) || 12;
          // Single-rect nodes keep their full text; wrapped nodes are split per line by ratio.
          const total = raw.length;
          let consumed = 0;
          const widthSum = rects.reduce((sum, r) => sum + r.width, 0) || 1;
          rects.forEach((rect, index) => {
            if (rect.width < 1 || rect.height < 1) return;
            const share = Math.round((rect.width / widthSum) * total);
            const slice =
              rects.length === 1
                ? raw
                : index === rects.length - 1
                  ? raw.slice(consumed)
                  : raw.slice(consumed, consumed + share);
            consumed += share;
            const text = slice.replace(/\s+/g, " ").trim();
            if (!text) return;
            items.push({
              text,
              x: rect.left - rootRect.left,
              y: rect.bottom - rootRect.top - Math.max(1, rect.height * 0.2),
              width: rect.width,
              fontSize,
            });
          });
          range.detach?.();
        }
      }
    }
    node = walker.nextNode() as Text | null;
  }

  return items;
}

interface PdfGeneratorProps {
  content: string;
  patentNumber: string;
  printRef: RefObject<HTMLDivElement | null>;
  /** 모든 섹션 로딩이 끝났는지 여부 (false면 버튼 비활성화) */
  ready?: boolean;
}

const PRINTING_CLASS = "ais-printing";
const PRINT_TARGET_CLASS = "ais-print-target";
const PDF_CAPTURE_CLASS = "ais-pdf-capture";

interface BlockBound {
  top: number;
  bottom: number;
}

/** Collect boxes (cards, rows, headings, images) that should never be split across pages. */
function collectBlockBounds(root: HTMLElement): BlockBound[] {
  const rootRect = root.getBoundingClientRect();
  const nodes = root.querySelectorAll<HTMLElement>(
    "div,section,article,li,tr,h1,h2,h3,h4,p,img,table,figure",
  );
  const bounds: BlockBound[] = [];
  nodes.forEach((node) => {
    const rect = node.getBoundingClientRect();
    if (rect.height < 8 || rect.width < 8) return;
    bounds.push({ top: rect.top - rootRect.top, bottom: rect.bottom - rootRect.top });
  });
  return bounds;
}

/**
 * html2canvas lays text out as blocks, so flex/grid boxes that center a single label
 * (badges, score tiles, TRL steps, tags) end up with the text drifting off-center.
 * Mark those boxes so the capture stylesheet can re-center them deterministically,
 * and pin each line box height so the baseline is computed from a real number.
 */
function normalizeCenteredBoxes(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>("*").forEach((el) => {
    const cs = window.getComputedStyle(el);
    const display = cs.display;
    const isFlexLike = display.includes("flex") || display.includes("grid");
    const centered =
      cs.alignItems === "center" ||
      cs.textAlign === "center" ||
      cs.placeItems.includes("center");
    if (!isFlexLike || !centered) return;

    const children = Array.from(el.childNodes).filter(
      (n) => n.nodeType === 1 || (n.nodeType === 3 && (n.nodeValue ?? "").trim()),
    );
    if (children.length !== 1) return;
    // Only single-line labels — multi-line content must keep its normal flow.
    if ((el.textContent ?? "").trim().length > 24) return;
    // A ::before/::after marker makes it a row (dot + title), not a lone label.
    const hasMarker = ["::before", "::after"].some((pseudo) => {
      const content = window.getComputedStyle(el, pseudo).content;
      return content !== "none" && content !== "normal";
    });
    if (hasMarker) return;
    el.classList.add("pdf-box-center");
  });

  // Give every text run an explicit line-height so html2canvas baselines stay put.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  while (node) {
    const parent = node.parentElement;
    if (parent && (node.nodeValue ?? "").trim() && !parent.dataset.pdfLh) {
      const cs = window.getComputedStyle(parent);
      if (cs.lineHeight === "normal") {
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getClientRects()[0];
        range.detach?.();
        if (rect && rect.height > 0) {
          parent.style.lineHeight = `${rect.height}px`;
          parent.dataset.pdfLh = "1";
        }
      }
    }
    node = walker.nextNode() as Text | null;
  }
}

/**
 * html2canvas는 줄이 바뀌는 inline 요소의 배경을 한 덩어리 상자로 칠해, 두 줄에 걸친 강조가 둘째 줄 전체를 덮는다.
 * 캡처본에서만 강조 배경을 끄고, 실제 줄 조각마다 같은 높이의 띠를 글자 뒤에 따로 놓는다.
 * 배치가 끝난 뒤(fitDatasheet 다음)에 불러야 위치가 맞는다.
 */
export function drawCaptureHighlights(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>("strong").forEach((mark) => {
    const cs = window.getComputedStyle(mark);
    if (!cs.backgroundImage.includes("gradient")) return;
    let host = mark.parentElement;
    while (host && window.getComputedStyle(host).display.startsWith("inline")) host = host.parentElement;
    if (!host) return;
    const rects = Array.from(mark.getClientRects()).filter((r) => r.width > 1 && r.height > 1);
    if (!rects.length) return;
    const hostStyle = window.getComputedStyle(host);
    if (hostStyle.position === "static") host.style.position = "relative";
    if (hostStyle.zIndex === "auto") host.style.zIndex = "0"; // 띠가 상자 배경 위·글자 아래에 오도록 쌓임 맥락을 만든다
    const origin = host.getBoundingClientRect();
    const left = origin.left + host.clientLeft;
    const top = origin.top + host.clientTop;
    rects.forEach((r) => {
      const band = document.createElement("span");
      band.className = "pdf-mark-band";
      band.style.left = `${r.left - left}px`;
      band.style.top = `${r.top - top + r.height * 0.58}px`;
      band.style.width = `${r.width}px`;
      band.style.height = `${r.height * 0.42}px`;
      host!.appendChild(band);
    });
    mark.classList.add("pdf-marked");
  });
}

const waitForImages = async (element: HTMLElement) => {
  await Promise.all(
    Array.from(element.querySelectorAll("img")).map((image) => {
      if (image.complete) return Promise.resolve();
      return new Promise<void>((resolve) => {
        image.addEventListener("load", () => resolve(), { once: true });
        image.addEventListener("error", () => resolve(), { once: true });
        window.setTimeout(resolve, 2500);
      });
    }),
  );
};

/** Export the visible web report as a real, multi-page A4 PDF file. */
export async function downloadWebSummaryPdf(
  element: HTMLDivElement | null,
  patentNumber: string,
): Promise<boolean> {
  if (!element) return false;

  const safeNumber = patentNumber.replace(/[^0-9A-Za-z가-힣_-]/g, "_");
  const clone = element.cloneNode(true) as HTMLDivElement;
  clone.querySelectorAll(".ais-web-only").forEach(node => node.remove());
  clone.querySelectorAll(".ais-pending").forEach(node => { node.textContent = "확인 보류"; });
  clone.classList.add(PDF_CAPTURE_CLASS);
  const isDatasheet = !!clone.querySelector(".ds-sheet");
  if (isDatasheet) clone.classList.add("ais-ds-capture");
  clone.querySelectorAll<HTMLElement>(".print\\:hidden, [data-print-exclude='true']")
    .forEach((node) => node.remove());
  document.body.appendChild(clone);

  try {
    // Loaded on click so summary views don't download the PDF libraries up front.
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
      import("html2canvas"),
      import("jspdf"),
    ]);
    if (document.fonts?.ready) await document.fonts.ready;
    await waitForImages(clone);
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });

    if (isDatasheet) {
      clone.querySelectorAll<HTMLElement>(".ds-sheet").forEach(normalizeCenteredBoxes);
      fitDatasheet(clone);
      drawCaptureHighlights(clone);
      if (!clone.querySelector(".ds-sheet.ds-free")) {
        await saveDatasheetPdf(clone, html2canvas, jsPDF, patentNumber, safeNumber);
        return true;
      }
    }

    normalizeCenteredBoxes(clone);
    if (!isDatasheet) drawCaptureHighlights(clone);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    const textItems = collectTextItems(clone);
    const blocks = collectBlockBounds(clone);
    const cloneWidth = clone.offsetWidth || clone.scrollWidth || 1;

    const canvas = await html2canvas(clone, {
      scale: 2,
      useCORS: true,
      allowTaint: false,
      backgroundColor: "#ffffff",
      logging: false,
      imageTimeout: 8000,
      windowWidth: clone.scrollWidth,
      windowHeight: clone.scrollHeight,
    });

    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });

    let hasKoreanFont = false;
    try {
      const fontBase64 = await loadKoreanFont();
      addKoreanFontToDoc(pdf, fontBase64);
      hasKoreanFont = true;
    } catch (fontError) {
      console.warn("Korean font unavailable for PDF text layer:", fontError);
    }

    const pageWidth = 210;
    const pageHeight = 297;
    const marginX = 10;
    const marginY = 10;
    const printableWidth = pageWidth - marginX * 2;
    const printableHeight = pageHeight - marginY * 2;
    const pageSliceHeight = Math.floor(canvas.width * (printableHeight / printableWidth));
    let sourceY = 0;
    let pageIndex = 0;
    const scaleRatio = canvas.width / cloneWidth;
    const minSlice = pageSliceHeight * 0.45;

    /** Pull the page break up to the nearest boundary that does not cut a card or line. */
    const findSafeSlice = (startY: number, maxSlice: number) => {
      if (startY + maxSlice >= canvas.height) return maxSlice;
      let cut = (startY + maxSlice) / scaleRatio;
      const startCss = startY / scaleRatio;
      for (let pass = 0; pass < 12; pass += 1) {
        let highest = Infinity;
        blocks.forEach((b) => {
          if (b.top < cut - 0.5 && b.bottom > cut + 0.5 && b.bottom - b.top < maxSlice / scaleRatio) {
            if (b.top < highest) highest = b.top;
          }
        });
        if (highest === Infinity) break;
        cut = highest - 2;
      }
      const slice = Math.floor((cut - startCss) * scaleRatio);
      if (slice < minSlice || slice > maxSlice) return maxSlice;
      return slice;
    };

    while (sourceY < canvas.height) {
      const maxSlice = Math.min(pageSliceHeight, canvas.height - sourceY);
      const sliceHeight = findSafeSlice(sourceY, maxSlice);
      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = canvas.width;
      pageCanvas.height = sliceHeight;
      const context = pageCanvas.getContext("2d");
      if (!context) throw new Error("PDF canvas context is unavailable");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
      context.drawImage(
        canvas,
        0,
        sourceY,
        canvas.width,
        sliceHeight,
        0,
        0,
        canvas.width,
        sliceHeight,
      );

      if (pageIndex > 0) pdf.addPage("a4", "portrait");
      const renderedHeight = (sliceHeight * printableWidth) / canvas.width;
      pdf.addImage(
        pageCanvas.toDataURL("image/jpeg", 0.94),
        "JPEG",
        marginX,
        marginY,
        printableWidth,
        renderedHeight,
        undefined,
        "FAST",
      );
      // Invisible text layer over the image so the PDF text stays selectable/copyable.
      if (hasKoreanFont) {
        const canvasScale = canvas.width / cloneWidth;
        const cssToMm = printableWidth / cloneWidth;
        const topCss = sourceY / canvasScale;
        const bottomCss = (sourceY + sliceHeight) / canvasScale;
        pdf.setFont("NotoSansKR", "normal");
        pdf.setTextColor(0, 0, 0);
        textItems.forEach((item) => {
          if (item.y < topCss || item.y > bottomCss) return;
          const sizePt = Math.max(4, item.fontSize * cssToMm * (72 / 25.4));
          pdf.setFontSize(sizePt);
          try {
            pdf.text(item.text, marginX + item.x * cssToMm, marginY + (item.y - topCss) * cssToMm, {
              renderingMode: "invisible",
              maxWidth: Math.max(1, item.width * cssToMm) * 1.6,
            });
          } catch {
            /* skip unrenderable runs */
          }
        });
      }

      sourceY += sliceHeight;
      pageIndex += 1;
    }

    pdf.setProperties({
      title: `AIS 특허요약 ${patentNumber}`,
      subject: "Agri IP Summary AI 기술분석 요약서",
      creator: "Agri IP Summary (AIS)",
    });
    pdf.save(`AIS_특허요약_${safeNumber || "report"}.pdf`);
    return true;
  } catch (error) {
    console.error("Summary PDF export error:", error);
    return false;
  } finally {
    clone.remove();
  }
}

/**
 * 데이터시트형 요약서 PDF: .ds-sheet 한 장을 A4 한 쪽(여백 10mm 안 190×277mm)에 그대로 놓는다.
 * 글자는 이미지 위에 보이지 않는 글자층으로 겹쳐 PDF에서도 선택·복사할 수 있게 한다.
 */
async function saveDatasheetPdf(
  clone: HTMLElement,
  html2canvas: (el: HTMLElement, opts?: Record<string, unknown>) => Promise<HTMLCanvasElement>,
  JsPDF: new (opts: Record<string, unknown>) => import("jspdf").jsPDF,
  patentNumber: string,
  safeNumber: string,
) {
  const pdf = new JsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  let hasKoreanFont = false;
  try {
    addKoreanFontToDoc(pdf, await loadKoreanFont());
    hasKoreanFont = true;
  } catch (fontError) {
    console.warn("Korean font unavailable for PDF text layer:", fontError);
  }
  const marginX = 10, marginY = 10.5, width = 190, height = 276;
  const sheets = Array.from(clone.querySelectorAll<HTMLElement>(".ds-sheet"));
  for (let i = 0; i < sheets.length; i++) {
    const sheet = sheets[i];
    const textItems = collectTextItems(sheet);
    const cssWidth = sheet.offsetWidth || 1;
    const canvas = await html2canvas(sheet, { scale: 2, useCORS: true, allowTaint: false, backgroundColor: "#ffffff", logging: false, imageTimeout: 8000 });
    if (i > 0) pdf.addPage("a4", "portrait");
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.94), "JPEG", marginX, marginY, width, height, undefined, "FAST");
    if (hasKoreanFont) {
      const cssToMm = width / cssWidth;
      pdf.setFont("NotoSansKR", "normal");
      pdf.setTextColor(0, 0, 0);
      textItems.forEach((item) => {
        pdf.setFontSize(Math.max(4, item.fontSize * cssToMm * (72 / 25.4)));
        try {
          pdf.text(item.text, marginX + item.x * cssToMm, marginY + item.y * cssToMm, { renderingMode: "invisible", maxWidth: Math.max(1, item.width * cssToMm) * 1.6 });
        } catch {
          /* skip unrenderable runs */
        }
      });
    }
  }
  pdf.setProperties({ title: `AIS 특허요약 ${patentNumber}`, subject: "Agri IP Summary AI 기술분석 요약서", creator: "Agri IP Summary (AIS)" });
  pdf.save(`AIS_특허요약_${safeNumber || "report"}.pdf`);
}

/** 인쇄 상태로 바꾼다: 요약서만 남기고 A4 두 쪽에 맞춘다. 이미 인쇄 상태면 false. */
export function enterSummaryPrint(element: HTMLElement | null): boolean {
  if (!element || document.body.classList.contains(PRINTING_CLASS)) return false;
  document.body.classList.add(PRINTING_CLASS);
  element.classList.add(PRINT_TARGET_CLASS);
  fitDatasheet(element);
  return true;
}

export function leaveSummaryPrint(element: HTMLElement | null): void {
  unfitDatasheet(element);
  document.body.classList.remove(PRINTING_CLASS);
  element?.classList.remove(PRINT_TARGET_CLASS);
}

/**
 * Print the visible web report so the saved PDF matches the page.
 * 휴대폰 Chrome 등은 window.print()가 인쇄 창을 띄운 채 바로 돌아오므로, 인쇄 상태는 afterprint(인쇄 창이 닫힘)에서만 푼다.
 * 바로 풀면 화면 전체가 인쇄된다.
 */
export async function printWebSummary(
  element: HTMLDivElement | null,
  patentNumber: string,
): Promise<boolean> {
  if (!element) return false;

  const previousTitle = document.title;
  const safeNumber = patentNumber.replace(/[^0-9A-Za-z가-힣_-]/g, "_");
  const printMedia = typeof window.matchMedia === "function" ? window.matchMedia("print") : null;
  let cleaned = false;

  const onMediaChange = (e: MediaQueryListEvent) => { if (!e.matches) cleanup(); };
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    leaveSummaryPrint(element);
    document.title = previousTitle;
    window.removeEventListener("afterprint", cleanup);
    window.removeEventListener("pointerdown", cleanup, true);
    window.removeEventListener("keydown", cleanup, true);
    printMedia?.removeEventListener?.("change", onMediaChange);
  };

  leaveSummaryPrint(element); // 남아 있던 인쇄 상태가 있으면 지우고 새로 맞춘다
  enterSummaryPrint(element);
  document.title = `AIS_특허요약_${safeNumber || "report"}`;
  window.addEventListener("afterprint", cleanup, { once: true });

  try {
    if (document.fonts?.ready) await document.fonts.ready;
    await waitForImages(element);
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    // 글꼴·이미지가 들어온 뒤 다시 맞춘다
    fitDatasheet(element);
    printMedia?.addEventListener?.("change", onMediaChange);
    window.print();
    // afterprint를 보내지 않는 브라우저 대비: 인쇄 창이 닫힌 뒤 처음 누르거나 키를 치면 화면으로 돌아온다
    setTimeout(() => {
      if (cleaned) return;
      window.addEventListener("pointerdown", cleanup, true);
      window.addEventListener("keydown", cleanup, true);
    }, 500);
    return true;
  } catch (error) {
    cleanup();
    console.error("Summary print error:", error);
    return false;
  }
}

export function PdfGenerator({ content, patentNumber, printRef, ready = true }: PdfGeneratorProps) {
  const [isPreparing, setIsPreparing] = useState(false);

  const handlePdfDownload = async () => {
    if (!content || isPreparing || !ready) return;
    setIsPreparing(true);
    const opened = await downloadWebSummaryPdf(printRef.current, patentNumber);
    setIsPreparing(false);
    if (!opened) toast.error("PDF 파일을 만들지 못했습니다. 다시 시도해주세요.");
  };

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={handlePdfDownload}
      className="gap-2"
      disabled={!content || isPreparing || !ready}
      title={!ready ? "모든 항목 분석이 끝나면 다운로드할 수 있어요" : undefined}
    >
      {ready ? <FileDown className="w-4 h-4" /> : <Loader2 className="w-4 h-4 animate-spin" />}
      {isPreparing ? "PDF 준비 중" : ready ? "PDF 다운로드" : "분석 완료 대기 중"}
    </Button>
  );
}
