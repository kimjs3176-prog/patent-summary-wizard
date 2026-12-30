import { ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ntisPatentSearchUrl, ntisTransferPath } from "@/lib/ntisTransfer";

function openExternal(url: string) {
  window.open(url, "_blank", "noopener,noreferrer");
}

export function NtisTransferButton({ patentNumber }: { patentNumber?: string }) {
  const handleClick = () => {
    if (!patentNumber) return;
    const searchUrl = ntisPatentSearchUrl(patentNumber);
    // The new tab loads our own page, which finds the NTIS detail and moves itself there. Steering a blank tab from
    // here fails when this page runs inside an embedded frame, and the tab stays blank.
    const opened = window.open(ntisTransferPath(patentNumber), "_blank");
    if (opened) {
      try { opened.opener = null; } catch { /* ignore */ }
      toast.info("새 창에서 NTIS 특허 상세를 엽니다", {
        description: "로그인 화면이 나오면 NTIS에 로그인해 주세요. 로그인 없이는 출원번호 검색 결과에서 특허를 확인할 수 있습니다.",
        action: { label: "출원번호 검색", onClick: () => openExternal(searchUrl) },
        duration: 12_000,
      });
      return;
    }
    toast.error("새 창이 차단됐습니다", {
      description: "아래 버튼으로 NTIS 출원번호 검색 결과를 열어 주세요.",
      action: { label: "NTIS 열기", onClick: () => openExternal(searchUrl) },
      duration: 12_000,
    });
  };

  return (
    <Button
      type="button"
      size="sm"
      disabled={!patentNumber}
      onClick={handleClick}
      title="출원번호로 NTIS 특허 상세를 찾아 기술이전 신청을 시작합니다"
      className="gap-1.5 text-[12.5px] h-9 rounded-full bg-[#191F28] text-white hover:bg-[#333D4B] font-semibold shadow-sm"
    >
      <ExternalLink className="w-3.5 h-3.5" />
      기술이전 신청
    </Button>
  );
}
