import { useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TECH_TRANSFER_URL } from "@/lib/services";
import { ntisPatentSearchUrl, resolveNtisPatentDetail } from "@/lib/ntisTransfer";

function openExternal(url: string) {
  window.open(url, "_blank", "noopener,noreferrer");
}

export function NtisTransferButton({ patentNumber }: { patentNumber?: string }) {
  const [resolving, setResolving] = useState(false);

  const handleClick = async () => {
    if (!patentNumber || resolving) return;
    setResolving(true);
    const searchUrl = ntisPatentSearchUrl(patentNumber);
    // Open on the click itself so Safari and mobile browsers do not block the later resolved URL.
    const pendingWindow = window.open("about:blank", "_blank");
    if (pendingWindow) pendingWindow.opener = null;

    try {
      const detailUrl = await resolveNtisPatentDetail(patentNumber);
      const targetUrl = detailUrl ?? searchUrl;
      if (!pendingWindow) {
        toast.error("새 창이 차단됐습니다", {
          description: detailUrl
            ? "아래 버튼으로 NTIS 상세를 열어 주세요. 로그인 화면이 나오면 NTIS에 로그인해 주세요."
            : "아래 버튼으로 NTIS 출원번호 검색 결과를 열어 주세요.",
          action: { label: "NTIS 열기", onClick: () => openExternal(targetUrl) },
          duration: 12_000,
        });
        return;
      }

      pendingWindow.location.href = targetUrl;
      if (detailUrl) {
        toast.info("NTIS 특허 상세를 열었습니다", {
          description: "로그인 화면이 나오면 NTIS에 로그인한 뒤 다시 시도해 주세요. 로그인 없이는 출원번호 검색 결과에서 특허를 확인할 수 있습니다.",
          action: { label: "출원번호 검색", onClick: () => openExternal(searchUrl) },
          duration: 12_000,
        });
      } else {
        toast.info("NTIS 상세를 바로 찾지 못했습니다", {
          description: "출원번호 검색 결과를 열었습니다. 목록에서 같은 특허를 선택하거나 기술사업화 지원 안내를 확인해 주세요.",
          action: { label: "신청 안내", onClick: () => openExternal(TECH_TRANSFER_URL) },
          duration: 12_000,
        });
      }
    } catch {
      if (pendingWindow) pendingWindow.location.href = searchUrl;
      toast.error("NTIS 상세를 확인하지 못했습니다", {
        description: pendingWindow
          ? "출원번호 검색 결과를 열었습니다. 목록에서 같은 특허를 선택해 주세요."
          : "아래 버튼으로 출원번호 검색 결과를 열어 확인해 주세요.",
        action: {
          label: pendingWindow ? "신청 안내" : "검색 결과 열기",
          onClick: () => openExternal(pendingWindow ? TECH_TRANSFER_URL : searchUrl),
        },
        duration: 12_000,
      });
    } finally {
      setResolving(false);
    }
  };

  return (
    <Button
      type="button"
      size="sm"
      disabled={!patentNumber || resolving}
      onClick={handleClick}
      title="출원번호로 NTIS 특허 상세를 찾아 기술이전 신청을 시작합니다"
      className="gap-1.5 text-[12.5px] h-9 rounded-full bg-[#191F28] text-white hover:bg-[#333D4B] font-semibold shadow-sm"
    >
      {resolving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ExternalLink className="w-3.5 h-3.5" />}
      {resolving ? "NTIS 확인 중" : "기술이전 신청"}
    </Button>
  );
}
