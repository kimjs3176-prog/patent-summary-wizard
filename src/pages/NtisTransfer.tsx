import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { TECH_TRANSFER_URL } from "@/lib/services";
import { ntisPatentSearchUrl, resolveNtisPatentDetail } from "@/lib/ntisTransfer";
import { parseIpNumber } from "@/lib/ipNumber";

type Phase = "resolving" | "moving" | "failed" | "invalid";

/**
 * Opened in its own tab by 기술이전 신청. The tab looks up the NTIS detail and moves itself there, because a page
 * inside an embedded frame may not steer a tab it opened (the tab stayed blank).
 */
const NtisTransfer = () => {
  useDocumentTitle("NTIS 기술이전 신청으로 이동");
  const [params] = useSearchParams();
  const patentNumber = parseIpNumber(params.get("patent") ?? "")?.normalized ?? "";
  const [phase, setPhase] = useState<Phase>(patentNumber ? "resolving" : "invalid");
  const searchUrl = patentNumber ? ntisPatentSearchUrl(patentNumber) : TECH_TRANSFER_URL;

  useEffect(() => {
    if (!patentNumber) return;
    let cancelled = false;
    resolveNtisPatentDetail(patentNumber).then(
      (detailUrl) => {
        if (cancelled) return;
        setPhase("moving");
        window.location.replace(detailUrl ?? ntisPatentSearchUrl(patentNumber));
      },
      () => { if (!cancelled) setPhase("failed"); },
    );
    return () => { cancelled = true; };
  }, [patentNumber]);

  const waiting = phase === "resolving" || phase === "moving";
  const heading = phase === "invalid"
    ? "출원번호를 확인할 수 없습니다"
    : phase === "failed"
      ? "NTIS 상세를 확인하지 못했습니다"
      : "NTIS 특허 상세로 이동하고 있습니다";
  const body = phase === "invalid"
    ? "요약서에서 기술이전 신청을 다시 눌러 주세요. 기술사업화 지원 안내는 아래에서 바로 볼 수 있습니다."
    : phase === "failed"
      ? "아래 출원번호 검색 결과에서 같은 특허를 선택하거나, 기술사업화 지원 안내를 확인해 주세요."
      : "로그인 화면이 나오면 NTIS에 로그인해 주세요. 로그인 없이는 출원번호 검색 결과에서 특허를 확인할 수 있습니다.";

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5">
      <div className="w-full max-w-md text-center">
        {waiting && <Loader2 className="mx-auto mb-5 h-8 w-8 animate-spin text-primary" aria-hidden="true" />}
        <h1 className="text-xl font-bold text-foreground">{heading}</h1>
        {patentNumber && <p className="mt-1 text-sm font-medium text-muted-foreground">출원번호 {patentNumber}</p>}
        <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{body}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {patentNumber && (
            <Button asChild className="gap-1.5 rounded-full">
              <a href={searchUrl} rel="noopener noreferrer">
                <ExternalLink className="h-4 w-4" />
                출원번호 검색 결과 열기
              </a>
            </Button>
          )}
          <Button asChild variant={patentNumber ? "outline" : "default"} className="gap-1.5 rounded-full">
            <a href={TECH_TRANSFER_URL} rel="noopener noreferrer">
              <ExternalLink className="h-4 w-4" />
              기술이전 신청 안내
            </a>
          </Button>
        </div>
      </div>
    </main>
  );
};

export default NtisTransfer;
